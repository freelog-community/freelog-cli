/** Read-only controlled C06 platform. Dispatch does not consume oracle request order. */
import { createServer } from 'node:http';
import { formFixture, formOk, formRouteAllowed, wire } from './collection-form-evidence.mjs';
const copy = (value) => structuredClone(value);
export function createFormModel(name) {
  const state = formFixture(name),
    requests = [],
    errors = [];
  const normalized = (raw) => {
    const url = new URL(raw, 'https://api.devfreelog.com');
    return url.pathname;
  };
  function dispatch(method, rawPath, body = null) {
    const entry = { method, path: rawPath, body, response: null };
    requests.push(entry);
    const reply = (value) => {
      entry.response = copy(value);
      return copy(value);
    };
    if (!formRouteAllowed(method, rawPath) || body !== null) {
      errors.push('Unapproved form route/method/body.');
      return reply({ ret: 1, errCode: 77, data: null });
    }
    const route = normalized(rawPath);
    if (route === '/v2/resources/local_collection') return reply(formOk(state.target));
    if (route === '/v2/resources/types/listSimpleByGroup') return reply(formOk(state.tree));
    if (route === '/v2/resources/types/getInfoByCode') return reply(formOk(state.type));
    if (route === '/v2/storages/files/info') return reply(state.metadata);
    if (route === '/v2/resources/attrs/getInfoByKey') return reply(state.definition);
    if (route === '/v2/resources/local_collection/versions/snapshot_0' && state.version)
      return reply(formOk(state.version));
    errors.push('Unrecognized form read.');
    return reply({ ret: 1, errCode: 77, data: null });
  }
  return { state, requests, errors, dispatch };
}
export async function startFormPlatform(name) {
  const model = createFormModel(name),
    allowed = new Set(Object.values(wire).map((route) => new URL(route, 'https://api.devfreelog.com').pathname));
  const server = createServer((req, res) => {
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1_000_000) req.destroy();
    });
    req.once('error', () => model.errors.push('Form request observation incomplete.'));
    req.on('end', () => {
      if (!allowed.has(new URL(req.url, 'http://127.0.0.1').pathname))
        model.errors.push('Unexpected form server path.');
      const response = model.dispatch(req.method, req.url, size ? '@unexpected-get-body@' : null),
        text = JSON.stringify(response);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) });
      res.end(text);
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    ...model,
    port: server.address().port,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
}

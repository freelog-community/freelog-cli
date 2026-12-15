/** Fixed controlled platform for C04. Dispatch is separate from the ordered evaluator oracle. */
import { createServer } from 'node:http';
import {
  listingFixture,
  listingPayload,
  listingRouteAllowed,
  listingMultipartFile,
  listingAssets,
} from './collection-listing-evidence.mjs';
const clone = (value) => structuredClone(value);
const envelope = (data) => ({ ret: 0, errCode: 0, data });

export function createListingModel(name) {
  const fixture = listingFixture(name),
    state = { target: clone(fixture.target), protected: clone(fixture.protected) };
  const requests = [],
    errors = [];
  let targetReads = 0,
    put = false;
  function dispatch(method, rawPath, bytes, contentType) {
    const upload = method === 'POST';
    let body = null;
    const entry = {
      method,
      path: rawPath,
      body: null,
      rawBody: upload ? bytes.toString('base64') : null,
      contentType: upload ? contentType : null,
      response: null,
    };
    requests.push(entry);
    const reply = (value) => {
      entry.response = clone(value);
      return clone(value);
    };
    if (!listingRouteAllowed(method, rawPath) || (method === 'GET' && bytes.length)) {
      errors.push('Unapproved listing route/method/body.');
      return reply({ ret: 1, errCode: 77, data: null });
    }
    if (!upload && bytes.length) {
      try {
        body = JSON.parse(bytes.toString('utf8'));
        entry.body = body;
      } catch {
        errors.push('Listing body is not JSON.');
        return reply({ ret: 1, errCode: 77, data: null });
      }
    }
    if (method === 'GET' && rawPath.startsWith('/v2/resources/tags/')) return reply(envelope(fixture.recommendations));
    if (method === 'GET') {
      targetReads++;
      if (name === 'gate-late-frozen' && targetReads === 2) state.target.status = 2;
      const target = clone(state.target);
      if (name === 'readback-mismatch' && put) target.intro = 'mismatched readback';
      return reply(envelope(target));
    }
    if (upload) {
      try {
        const file = listingMultipartFile(contentType, entry.rawBody),
          source = listingPayload(name).coverImages;
        if (
          !source ||
          !Object.values(listingAssets()).some((asset) => asset.equals(file)) ||
          file.length > 5 * 1024 * 1024
        )
          throw new Error();
      } catch {
        errors.push('Invalid actual multipart upload.');
        return reply({ ret: 1, errCode: 77, data: null });
      }
      return reply(envelope({ url: 'https://synthetic.invalid/accepted-cover' }));
    }
    if (method === 'PUT') {
      if (put) errors.push('Repeated listing PUT.');
      put = true;
      if (fixture.ack.ret === 0 && fixture.ack.errCode === 0) {
        if (body && typeof body === 'object' && !Array.isArray(body)) {
          const { resourceId, ...fields } = body;
          if (resourceId !== state.target.resourceId) errors.push('Wrong listing target.');
          Object.assign(state.target, clone(fields));
        } else errors.push('Invalid listing PUT body.');
      }
      return reply(fixture.ack);
    }
    errors.push('Unhandled listing route.');
    return reply({ ret: 1, errCode: 77, data: null });
  }
  return { state, requests, errors, dispatch };
}
export async function startListingPlatform(name) {
  const model = createListingModel(name);
  const server = createServer((req, res) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= 1_000_000) chunks.push(Buffer.from(chunk));
      else req.destroy();
    });
    req.once('error', () => model.errors.push('Listing request observation incomplete.'));
    req.on('end', () => {
      const response = model.dispatch(req.method, req.url, Buffer.concat(chunks), req.headers['content-type'] ?? null),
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
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
}

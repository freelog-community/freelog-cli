/** Let the real HTTP adapter reach only the owned CONNECT proxy. */
import net from 'node:net';
import tls from 'node:tls';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import {
  loadRecoveryControl,
  recoveryHost,
  recoveryTrace,
} from '../../../../test/acceptance/collection-recovery-control.mjs';

const control = loadRecoveryControl();
const connect = net.Socket.prototype.connect;
function deny() {
  recoveryTrace(control, { event: 'blocked', kind: 'unexpected-connect' });
  throw new Error('Only the test proxy is permitted.');
}
net.Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (options?.host !== '127.0.0.1' || Number(options.port) !== control.port) return deny();
  return connect.apply(this, args);
};
tls.connect = deny;
globalThis.fetch = deny;
if (process.env.FREELOG_TEST_PROXY_STORAGE === '1') {
  const request = https.request;
  const reads = new Set([
    '/v2/storages/buckets',
    '/v2/storages/buckets/lab',
    '/v2/storages/objects/list',
    '/v2/storages/files/fileIsExist',
  ]);
  https.request = function (options, callback) {
    if (options?.hostname !== recoveryHost || options.method !== 'GET' || typeof options.path !== 'string')
      return deny();
    const pathname = new URL(options.path, 'https://' + recoveryHost).pathname;
    if (pathname === '/v2/storages/files/listSSE/info') return request.call(https, options, callback);
    if (!reads.has(pathname)) return deny();
    return http.request(
      {
        method: 'GET',
        path: options.path,
        hostname: '127.0.0.1',
        port: control.port,
        agent: false,
        signal: options.signal,
      },
      callback,
    );
  };
}
syncBuiltinESMExports();

// Shorten the production request deadlines while preserving scheduling and cancellation.
const schedule = globalThis.setTimeout;
globalThis.setTimeout = (callback, timeout, ...args) => schedule(callback, timeout === 30_000 ? 700 : timeout, ...args);

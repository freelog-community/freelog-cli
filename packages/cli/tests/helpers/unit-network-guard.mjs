import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import dgram from 'node:dgram';
import http2 from 'node:http2';
import { syncBuiltinESMExports } from 'node:module';

const slot = Symbol.for('freelog.vitest.unit-network-guard.v1');
const forbidden = 'UNIT_NETWORK_ATTEMPT_FORBIDDEN';

function failure(message) {
  const error = new Error(message);
  error.code = forbidden;
  return error;
}

function host(value) {
  return typeof value === 'string' ? value.replace(/^\[|\]$/gu, '') : undefined;
}

function endpoint(args, protocol) {
  let values = args;
  if (Array.isArray(values[0])) values = values[0];
  let input = values[0];
  if (protocol) {
    if (typeof input === 'string' || input instanceof URL) {
      try {
        const url = new URL(input);
        input = { hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80) };
        if (values[1] && typeof values[1] === 'object') input = { ...input, ...values[1] };
      } catch {
        return undefined;
      }
    }
  } else if (typeof input === 'number' || (typeof input === 'string' && /^\d+$/u.test(input))) {
    input = { port: input, host: typeof values[1] === 'string' ? values[1] : undefined };
  }
  if (!input || typeof input !== 'object') return undefined;
  const hostname = host(input.hostname ?? input.host);
  const port = Number(input.port ?? (protocol === 'https:' ? 443 : protocol ? 80 : 0));
  if (!['127.0.0.1', '::1'].includes(hostname) || !Number.isSafeInteger(port) || port < 1 || port > 65535)
    return undefined;
  return `${hostname}:${port}`;
}

function makeState() {
  const state = { references: 0, kinds: [], consumed: 0, permissions: new Map(), originals: [] };
  const blocked = (kind) => {
    state.kinds.push(kind);
    throw failure(`${forbidden}:${kind}`);
  };
  function patch(target, key, kind, protocol) {
    const original = target[key];
    state.originals.push({ target, key, original });
    target[key] = function guardedTransport(...args) {
      const targetEndpoint = protocol !== false ? endpoint(args, protocol) : undefined;
      if (targetEndpoint && state.permissions.has(targetEndpoint)) return original.apply(this, args);
      return blocked(kind);
    };
  }
  patch(http, 'request', 'http.request', 'http:');
  patch(http, 'get', 'http.get', 'http:');
  patch(https, 'request', 'https.request', false);
  patch(https, 'get', 'https.get', false);
  patch(net, 'connect', 'net.connect');
  patch(net, 'createConnection', 'net.createConnection');
  patch(net.Socket.prototype, 'connect', 'net.Socket.connect');
  patch(tls, 'connect', 'tls.connect', false);
  patch(dgram, 'createSocket', 'dgram.createSocket', false);
  patch(dgram.Socket.prototype, 'send', 'dgram.send', false);
  patch(dgram.Socket.prototype, 'connect', 'dgram.connect', false);
  patch(http2, 'connect', 'http2.connect', false);
  // fetch is blocked by default; its mocks remain usable because they perform no native transport.
  patch(globalThis, 'fetch', 'fetch', false);
  // Sync existing ESM live bindings only, not cached private references or native extensions.
  syncBuiltinESMExports();
  return state;
}

/** Install before test imports; direct Node wrappers survive ordinary Vitest mock/module restoration. */
export function installUnitNetworkGuard() {
  const state = http[slot] ?? (http[slot] = makeState());
  state.references += 1;
  let disposed = false;
  return {
    assertClean() {
      const kinds = state.kinds.slice(state.consumed);
      state.consumed = state.kinds.length;
      if (kinds.length) throw failure(`${forbidden}:${[...new Set(kinds)].join(',')}`);
      if (state.permissions.size) throw failure('UNIT_NETWORK_ALLOWANCE_LEAK');
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      state.references -= 1;
      if (state.references) return;
      state.permissions.clear();
      for (const { target, key, original } of state.originals) target[key] = original;
      delete http[slot];
      syncBuiltinESMExports();
    },
  };
}

/** Permit only a caller-owned server's exact numeric loopback origin until its finally cleanup. */
export function allowUnitLoopback(origin) {
  let url;
  try {
    url = new URL(origin);
  } catch {
    throw failure('UNIT_NETWORK_ALLOWANCE_INVALID');
  }
  const target = endpoint([url], 'http:');
  if (
    typeof origin !== 'string' ||
    !target ||
    url.protocol !== 'http:' ||
    origin !== url.origin ||
    !url.port ||
    url.username ||
    url.password
  )
    throw failure('UNIT_NETWORK_ALLOWANCE_INVALID');
  const state = http[slot];
  if (!state || state.references === 0) throw failure('UNIT_NETWORK_GUARD_NOT_INSTALLED');
  const token = {};
  const tokens = state.permissions.get(target) ?? new Set();
  tokens.add(token);
  state.permissions.set(target, tokens);
  return () => {
    tokens.delete(token);
    if (tokens.size === 0 && state.permissions.get(target) === tokens) state.permissions.delete(target);
  };
}

/** Probe the fixed installed entry with controlled I/O and synthetic credentials. */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { releaseVersion } from './version.mjs';

const guard = new URL('../../test/acceptance/deny-network.mjs', import.meta.url).href;
const route = '/v2/resources/types/listSimpleByGroup?category=1&status=1&subjectType=1';
const host = 'api.freelog.cn';
const type = { code: 'RT001001', name: 'Synthetic type', isTerminate: true, status: 1, subjectType: 1 };

// A temporary preload imports the existing network guard before loading the installed CLI.
// Return a response in memory for one precise GET. All real transports remain denied.
const preload = `
import ${JSON.stringify(guard)};
import childProcess from 'node:child_process';
import dns from 'node:dns';
import fs from 'node:fs';
import https from 'node:https';
import Module, { register, syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import workerThreads from 'node:worker_threads';
import * as keyring from './keyring.mjs';

const trace = process.env.FREELOG_TEST_NETWORK_LOG;
const selector = path.join(process.cwd(), '.freelog', 'auth');
const responseAllowed = process.env.FREELOG_PRODUCTION_PROBE === 'route';
if (os.homedir() !== process.env.HOME || path.dirname(process.cwd()) !== path.dirname(trace))
  throw new Error('Production boundary test requires an isolated home and working directory');
const record = event => fs.appendFileSync(trace, JSON.stringify({ schemaVersion: 1, ...event }) + '\\n');
function deny(kind) {
  record({ event: 'blocked', kind });
  throw new Error('Unexpected I/O in production boundary test');
}

register(new URL('./loader.mjs', import.meta.url));
const load = Module._load;
Module._load = function (name, ...args) {
  if (name === '@napi-rs/keyring') return keyring;
  if (typeof name === 'string' && (name.includes('keyring') || name.endsWith('.node')))
    return deny('native-module');
  return load.call(this, name, ...args);
};
for (const target of [dns, dns.promises, dns.Resolver.prototype, dns.promises.Resolver.prototype]) {
  for (const name of Object.getOwnPropertyNames(target)) {
    if (/^(lookup|resolve|reverse)/u.test(name) && typeof target[name] === 'function') target[name] = () => deny('dns');
  }
}
for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'])
  childProcess[name] = () => deny('subprocess');
workerThreads.Worker = function () { return deny('worker'); };
const read = fs.readFileSync;
fs.readFileSync = function (file, ...args) {
  if (typeof file === 'string' && ['auth', 'auth-default.json'].includes(path.basename(file))) {
    if (path.resolve(file) !== selector || process.env.FREELOG_PRODUCTION_PROBE === 'blocked')
      return deny('selector-read');
    record({ event: 'selector-read' });
  }
  return read.call(this, file, ...args);
};

const denyRequest = https.request;
https.request = function (options, callback) {
  if (!responseAllowed || options?.hostname !== ${JSON.stringify(host)} || options.protocol !== 'https:' ||
      options.method !== 'GET' || options.path !== ${JSON.stringify(route)} ||
      (options.port && Number(options.port) !== 443) || typeof callback !== 'function')
    return denyRequest(options, callback);
  record({ event: 'request', method: 'GET', host: options.hostname, path: options.path });
  const request = new Writable({
    write(_bytes, _encoding, done) { done(new Error('GET must not send a body')); },
    final(done) {
      const body = ${JSON.stringify(JSON.stringify({ ret: 0, errCode: 0, data: [type] }))};
      const response = Readable.from([Buffer.from(body)]);
      response.statusCode = 200;
      response.statusMessage = 'OK';
      response.headers = { 'content-type': 'application/json' };
      response.req = request;
      callback(response);
      done();
    },
  });
  request.setTimeout = () => request;
  return request;
};
syncBuiltinESMExports();
`;

const loader = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === '@napi-rs/keyring')
    return { url: new URL('./keyring.mjs', import.meta.url).href, shortCircuit: true };
  if (specifier.startsWith('@napi-rs/keyring') || specifier.endsWith('.node'))
    throw new Error('Native credential bindings are forbidden in the production boundary test');
  return nextResolve(specifier, context);
}
`;

const keyring = `
import { appendFileSync } from 'node:fs';
const record = event => appendFileSync(process.env.FREELOG_TEST_NETWORK_LOG,
  JSON.stringify({ schemaVersion: 1, ...event }) + '\\n');
function deny() {
  record({ event: 'blocked', kind: 'credential' });
  throw new Error('Unexpected credential access in production boundary test');
}
export class Entry {
  constructor(service, key) {
    if (process.env.FREELOG_PRODUCTION_PROBE !== 'route' || service !== 'freelog-runtime-cli' || key !== 'v1/prod/7')
      deny();
  }
  getPassword() {
    record({ event: 'credential-read' });
    return JSON.stringify({ schemaVersion: 1, token: 'synthetic-production-probe' });
  }
  setPassword() { deny(); }
  deleteCredential() { deny(); }
}
`;

function requireProbe(condition, detail) {
  if (!condition) throw new Error(`Production boundary check failed: ${detail}`);
}

function verifyBin(candidate) {
  requireProbe(
    releaseVersion(candidate?.version)?.npmTag === 'latest' &&
      typeof candidate.cliBin === 'string' &&
      path.isAbsolute(candidate.cliBin) &&
      realpathSync(candidate.cliBin) === candidate.cliBin &&
      lstatSync(candidate.cliBin).isFile(),
    'expected a stable candidate with a regular installed entry',
  );
  const actual = createHash('sha256').update(readFileSync(candidate.cliBin)).digest('hex');
  requireProbe(actual === candidate.binSha256, 'installed entry digest differs from the fixed candidate');
}

function parseJson(stdout) {
  try {
    return JSON.parse(stdout);
  } catch {
    return undefined;
  }
}

/** Verify stable package identity, rejected environment switches, and an isolated production API read. */
export function verifyProductionBoundary(candidate) {
  verifyBin(candidate);
  const temp = realpathSync(tmpdir());
  const root = mkdtempSync(path.join(temp, 'freelog-production-boundary-'));
  try {
    const home = path.join(root, 'home');
    mkdirSync(home);
    const preloadFile = path.join(root, 'preload.mjs');
    writeFileSync(preloadFile, preload);
    writeFileSync(path.join(root, 'loader.mjs'), loader);
    writeFileSync(path.join(root, 'keyring.mjs'), keyring);
    const checks = [];
    const readCommand = ['type', 'list', '--json'];
    function check(id, args, mode = 'blocked', inheritedEnv) {
      const trace = path.join(root, `${id}.jsonl`);
      writeFileSync(trace, '', { flag: 'wx' });
      const cwd = path.join(root, id);
      mkdirSync(path.join(cwd, '.freelog'), { recursive: true });
      const environment = mode === 'selector' ? 'dev' : 'prod';
      writeFileSync(
        path.join(cwd, '.freelog', 'auth'),
        JSON.stringify({
          schemaVersion: 1,
          credentialKey: `v1/${environment}/7`,
          env: environment,
          userId: 7,
          username: 'synthetic-production-user',
          createdAt: '2026-01-01T00:00:00.000Z',
        }),
      );
      const system = Object.fromEntries(
        Object.entries(process.env).filter(([key]) => /^(?:systemroot|windir|systemdrive|tmp|temp)$/iu.test(key)),
      );
      const child = spawnSync(
        process.execPath,
        ['--import', pathToFileURL(preloadFile).href, candidate.cliBin, ...args],
        {
          cwd,
          env: {
            ...system,
            HOME: home,
            USERPROFILE: home,
            FREELOG_TEST_NETWORK_LOG: trace,
            FREELOG_PRODUCTION_PROBE: mode,
            ...(inheritedEnv === undefined ? {} : { FREELOG_ENV: inheritedEnv }),
          },
          encoding: 'utf8',
          timeout: 12_000,
          maxBuffer: 512_000,
          windowsHide: true,
        },
      );
      const events = readFileSync(trace, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => parseJson(line));
      requireProbe(!child.error && !child.signal && Number.isInteger(child.status), `${id}: process did not finish`);
      requireProbe(
        events.every((event) => event?.schemaVersion === 1) &&
          events.at(0)?.event === 'ready' &&
          events.at(-1)?.event === 'finished' &&
          events.at(-1).attempts === 0 &&
          events.every((event) => event.event !== 'blocked'),
        `${id}: incomplete guard or attempted unexpected I/O`,
      );
      const observed = events.slice(1, -1);
      if (mode === 'route') {
        const requests = observed.filter((event) => event.event === 'request');
        requireProbe(
          child.status === 0 &&
            isDeepStrictEqual(parseJson(child.stdout), [{ code: type.code, name: type.name, nameChain: type.name }]) &&
            observed.every((event) => ['selector-read', 'credential-read', 'request'].includes(event.event)) &&
            observed.some((event) => event.event === 'credential-read') &&
            isDeepStrictEqual(requests, [{ schemaVersion: 1, event: 'request', method: 'GET', host, path: route }]),
          `${id}: expected one production API request and the synthetic response`,
        );
      } else if (mode === 'selector') {
        requireProbe(
          child.status === 3 &&
            parseJson(child.stdout)?.code === 'AUTH_ENV_MISMATCH' &&
            isDeepStrictEqual(observed, [{ schemaVersion: 1, event: 'selector-read' }]),
          `${id}: dev selector was not rejected before reading the credential`,
        );
      } else {
        requireProbe(observed.length === 0, `${id}: expected no selector, keyring or request access`);
        if (id === 'version') requireProbe(child.status === 0 && child.stdout.trim() === candidate.version, id);
        else if (id.startsWith('help'))
          requireProbe(child.status === 0 && /--help\b/u.test(child.stdout) && !/--env\b/u.test(child.stdout), id);
        else requireProbe(child.status === 2 && parseJson(child.stdout)?.code === 'ENV_INVALID', id);
      }
      checks.push(id);
    }
    check('version', ['--cli-version']);
    check('help', ['--help']);
    check('help-type', ['type', 'list', '--help']);
    check('flag-dev', [...readCommand, '--env', 'dev']);
    check('flag-test', [...readCommand, '--env', 'test']);
    check('environment-dev', readCommand, 'blocked', 'dev');
    check('environment-test', readCommand, 'blocked', 'test');
    check('dev-selector', readCommand, 'selector');
    check('default-production-route', readCommand, 'route');
    verifyBin(candidate);
    return { caseCount: checks.length, checks };
  } finally {
    if (path.dirname(realpathSync(root)) === temp && path.basename(root).startsWith('freelog-production-boundary-'))
      rmSync(root, { recursive: true, force: true });
  }
}

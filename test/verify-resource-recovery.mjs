#!/usr/bin/env node
/** S18 real installed CLI/SDK with source-fixed loopback reads and synthetic credential custody. */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireInstalledCli } from './verify-command-parameters.mjs';
import { cleanupWorkspace } from './acceptance/cleanup.mjs';
import { writeSuiteCases } from './acceptance/protocol.mjs';
import {
  evaluateResourceRecovery,
  resourceRecoveryCommand,
  resourceRecoveryExternalChanges,
  resourceRecoveryFixture,
  resourceRecoveryHash,
  resourceRecoveryId,
  resourceRecoveryJson,
  resourceRecoveryRouteAllowed,
  resourceRecoveryScenarios,
  resourceRecoveryTarget,
} from './acceptance/resource-recovery-evidence.mjs';

const producer = 'verify-resource-recovery.mjs';
const loader = new URL('./acceptance/collection-recovery-loader.mjs', import.meta.url).href;
const preload = new URL('./acceptance/resource-recovery-preload.mjs', import.meta.url).href;
const timeout = 20_000,
  maxOutput = 1_000_000;
const copy = (value) => JSON.parse(JSON.stringify(value));

export function resourceRecoverySnapshot(root) {
  const entries = [];
  function walk(dir) {
    for (const name of readdirSync(dir).sort()) {
      const file = path.join(dir, name),
        info = lstatSync(file),
        relative = path.relative(root, file).split(path.sep).join('/');
      if (info.isSymbolicLink()) throw new Error('Unexpected symlink in owned single-resource recovery workspace.');
      if (info.isDirectory()) {
        entries.push({ path: relative, kind: 'directory' });
        walk(file);
      } else if (info.isFile())
        entries.push({ path: relative, kind: 'file', bytes: readFileSync(file).toString('base64') });
      else throw new Error('Unexpected special file in owned single-resource recovery workspace.');
    }
  }
  walk(root);
  return entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
export function resourceRecoveryChildEnvironment(env, home, control) {
  const inherited = Object.fromEntries(
    Object.entries(env).filter(
      ([key, value]) =>
        /^(?:PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|LANG|LC_ALL|TZ)$/iu.test(key) &&
        typeof value === 'string',
    ),
  );
  return {
    ...inherited,
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    XDG_CONFIG_HOME: home,
    TEMP: realpathSync(tmpdir()),
    TMP: realpathSync(tmpdir()),
    TMPDIR: realpathSync(tmpdir()),
    NODE_OPTIONS: '',
    FREELOG_ENV: 'dev',
    NO_COLOR: '1',
    FREELOG_TEST_RECOVERY_CONTROL: control,
  };
}
function execute(installed, argv, cwd, env) {
  return new Promise((resolve) => {
    let child,
      timer,
      fallback,
      settled = false,
      terminated = false,
      error = null,
      timedOut = false,
      outputBytes = 0;
    const stdout = [],
      stderr = [];
    const finish = (status, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(fallback);
      resolve({
        childPid: Number.isSafeInteger(child?.pid) ? child.pid : null,
        result: {
          status,
          signal: signal ?? null,
          error,
          timedOut,
          stdout: Buffer.concat(stdout).toString('utf8'),
          stderr: Buffer.concat(stderr).toString('utf8'),
        },
      });
    };
    const stop = (reason) => {
      error ??= reason;
      if (!terminated) {
        terminated = true;
        child?.kill('SIGKILL');
      }
      fallback ??= setTimeout(() => finish(null, 'SIGKILL'), 2_000);
    };
    try {
      child = spawn(
        process.execPath,
        ['--no-warnings', '--experimental-loader', loader, '--import', preload, installed.cliBin, ...argv],
        { cwd, env, shell: false, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
      );
      const collect = (target) => (chunk) => {
        const bytes = Buffer.from(chunk);
        outputBytes += bytes.length;
        if (outputBytes <= maxOutput) target.push(bytes);
        else stop('Single-resource recovery output exceeded its fixed limit; incomplete output cannot pass.');
      };
      child.stdout.on('data', collect(stdout));
      child.stderr.on('data', collect(stderr));
      child.once('error', (failure) => {
        error = `Single-resource recovery spawn failure: ${failure.code ?? 'UNKNOWN'}`;
      });
      child.once('close', finish);
      timer = setTimeout(() => {
        timedOut = true;
        stop('Single-resource recovery child exceeded its fixed timeout.');
      }, timeout);
    } catch {
      error = 'Single-resource recovery child could not be started.';
      finish(null, null);
    }
  });
}

async function serve(name, cwd) {
  const requests = [],
    errors = [];
  let externalChanges = {};
  const server = createServer((request, response) => {
    let body = '',
      size = 0;
    request.setEncoding('utf8');
    request.on('data', (chunk) => {
      size += Buffer.byteLength(chunk);
      if (size <= maxOutput) body += chunk;
      else request.destroy();
    });
    request.once('error', () => errors.push('Loopback request did not finish.'));
    request.once('end', () => {
      const method = request.method,
        route = request.url;
      let parsed = null;
      if (body) {
        try {
          parsed = JSON.parse(body);
        } catch {
          errors.push('Unexpected non-JSON request body.');
        }
      }
      requests.push({ method, path: route, body: parsed });
      const send = (data, status = 200, businessCode = 0, topFields = {}, returnCode = 0) => {
        const bytes = JSON.stringify({ ...topFields, ret: returnCode, errCode: businessCode, data });
        response.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(bytes) });
        response.end(bytes);
      };
      if (!resourceRecoveryRouteAllowed(method, route) || body !== '') {
        errors.push('Unexpected route, method or request body.');
        send(null, 400);
        return;
      }
      if (route === `/v2/resources/${resourceRecoveryTarget}`) {
        if (name === 'info-failure') {
          send(null, 503);
          return;
        }
        if (name === 'info-container') {
          send([]);
          return;
        }
        const info = {
          resourceId: name === 'wrong-info-id' ? 'other_resource' : resourceRecoveryTarget,
          resourceName: 'alice/recovery',
          resourceTypeCode: 'RT005001',
          subjectType: 1,
          userId: name === 'wrong-owner' ? 8 : 7,
          status: name === 'frozen-success' ? 2 : 0,
        };
        if (name === 'missing-owner') delete info.userId;
        if (name === 'info-null-data-top-identity') {
          send(null, 200, 0, info);
          return;
        }
        // Node SDK rejects nonzero errCode before the domain sees the body. A failed ret with
        // errCode=0 is forwarded unchanged and specifically exercises the domain success gate.
        if (name === 'info-business-failure') {
          send(info, 200, 0, {}, 1);
          return;
        }
        send(info);
        return;
      }
      if (name === 'version-failure') {
        send(null, 503);
        return;
      }
      externalChanges = resourceRecoveryExternalChanges(name);
      for (const [file, value] of Object.entries(externalChanges)) writeFileSync(path.join(cwd, file), value);
      if (['missing-version', 'inspect-missing-version'].includes(name)) {
        send(null);
        return;
      }
      if (name === 'bad-version-container') {
        send([]);
        return;
      }
      const version = {
        resourceId: name === 'wrong-resource' ? 'other_resource' : resourceRecoveryTarget,
        version: ['wrong-version', 'inspect-wrong-version'].includes(name) ? '1.2.0' : '1.1.0',
        fileSha1: (['wrong-sha', 'inspect-wrong-sha'].includes(name) ? 'b' : 'a').repeat(40),
      };
      if (name === 'missing-version-id') delete version.resourceId;
      if (name === 'version-missing-sha') delete version.fileSha1;
      if (name === 'version-null-data-top-identity') {
        send(null, 200, 0, version);
        return;
      }
      if (name === 'version-business-failure') {
        send(version, 200, 0, {}, 1);
        return;
      }
      send(version);
    });
  });
  server.requestTimeout = timeout;
  server.headersTimeout = timeout;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    port: server.address().port,
    requests,
    errors,
    changes: () => copy(externalChanges),
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
}

async function scenario(name, installed, env, evidenceDir) {
  // Reuse the existing isolation controller's proven ownership prefixes, not collection business fixtures.
  const cwd = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-collection-recovery-work-')));
  const controls = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-collection-recovery-controls-')));
  const home = path.join(controls, 'home');
  mkdirSync(home);
  const traceFile = path.join(controls, 'trace.jsonl'),
    control = path.join(controls, 'control.json');
  writeFileSync(traceFile, '');
  const fixture = resourceRecoveryFixture(name, process.pid);
  mkdirSync(path.join(cwd, '.freelog'));
  mkdirSync(path.join(cwd, 'empty-dir'));
  for (const [file, value] of Object.entries(fixture.files)) writeFileSync(path.join(cwd, file), value);
  const argv = resourceRecoveryCommand(name),
    before = resourceRecoverySnapshot(cwd),
    homeBefore = resourceRecoverySnapshot(home);
  const startedAt = new Date().toISOString();
  let remote;
  try {
    remote = await serve(name, cwd);
    writeFileSync(control, resourceRecoveryJson({ cwd, port: remote.port, trace: traceFile, fault: 'none' }));
    const executed = await execute(installed, argv, cwd, resourceRecoveryChildEnvironment(env, home, control));
    const scene = {
      name,
      cwd,
      controls,
      argv,
      startedAt,
      finishedAt: new Date().toISOString(),
      ...executed,
      before,
      after: resourceRecoverySnapshot(cwd),
      homeBefore,
      homeAfter: resourceRecoverySnapshot(home),
      requests: copy(remote.requests),
      errors: [...remote.errors],
      externalChanges: remote.changes(),
      trace: readFileSync(traceFile, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line)),
    };
    const file = path.join(evidenceDir, `resource-recovery.${name}.json`),
      bytes = resourceRecoveryJson(scene);
    writeFileSync(file, bytes, { flag: 'wx' });
    scene.evidenceRef = { path: file, sha256: resourceRecoveryHash(bytes) };
    return scene;
  } finally {
    if (remote) await remote.close();
  }
}

export async function runResourceRecoveryCases({ env = process.env, output = env.FREELOG_TEST_SUITE_REPORT } = {}) {
  const startedAt = new Date().toISOString();
  if (typeof output !== 'string' || !path.isAbsolute(output) || existsSync(output))
    throw new Error('A new absolute FREELOG_TEST_SUITE_REPORT is required.');
  const evidenceDir = path.dirname(output);
  if (
    realpathSync(evidenceDir) !== evidenceDir ||
    !lstatSync(evidenceDir).isDirectory() ||
    lstatSync(evidenceDir).isSymbolicLink()
  )
    throw new Error('Recovery evidence needs a real run directory.');
  if (
    !/^[A-Za-z0-9-]{1,80}$/u.test(env.FREELOG_TEST_RUN_ID ?? '') ||
    env.FREELOG_TEST_RUN_ID !== process.env.FREELOG_TEST_RUN_ID
  )
    throw new Error('Recovery run ID must match the actual writer process.');
  let installed;
  try {
    installed = requireInstalledCli(env);
  } catch (error) {
    const result = { id: resourceRecoveryId, status: 'BLOCKED', assertions: [], reason: error.message };
    writeSuiteCases([result], output);
    return { cases: [result], exitCode: 3 };
  }
  const observations = {
    runId: env.FREELOG_TEST_RUN_ID,
    evidenceDir,
    ...installed,
    candidateMode: env.FREELOG_TEST_CANDIDATE_MODE === '1',
    ownerPid: process.pid,
    platform: process.platform,
    nodeVersion: process.version,
    startedAt,
    finishedAt: null,
    scenarios: [],
    apparatusErrors: [],
  };
  const deadline = Date.now() + 15 * 60_000;
  for (const name of resourceRecoveryScenarios) {
    if (Date.now() >= deadline) {
      observations.apparatusErrors.push('Fixed single-resource recovery execution budget exceeded.');
      break;
    }
    try {
      observations.scenarios.push(await scenario(name, installed, env, evidenceDir));
    } catch {
      observations.apparatusErrors.push(
        `${name}: single-resource recovery apparatus failed; no success evidence was manufactured.`,
      );
    }
  }
  observations.finishedAt = new Date().toISOString();
  const result = evaluateResourceRecovery(observations);
  writeSuiteCases([result], output); // Save original observations before cleanup.
  if (result.status === 'PASS') {
    for (const scene of observations.scenarios) {
      if (scene.after.some((entry) => /pending|\.txn|\.lock/u.test(entry.path))) {
        console.log(`RETAIN unresolved single-resource recovery workspace: ${scene.cwd}`);
        continue;
      }
      try {
        cleanupWorkspace(scene.cwd, { success: true, prefixes: ['freelog-collection-recovery-work-'] });
        cleanupWorkspace(scene.controls, { success: true, prefixes: ['freelog-collection-recovery-controls-'] });
      } catch {
        result.status = 'FAIL';
        result.reason = 'Owned single-resource recovery cleanup failed; evidence retained.';
        writeSuiteCases([result], output);
      }
    }
  }
  return { cases: [result], exitCode: result.status === 'PASS' ? 0 : result.status === 'FAIL' ? 1 : 3 };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2).filter((arg) => arg !== '--skip-build');
    if (args.length && (args.length !== 2 || args[0] !== '--env' || args[1] !== 'dev'))
      throw new Error(
        'Single-resource recovery permits only --env dev; no real network or workspace build option exists.',
      );
    const result = await runResourceRecoveryCases();
    console.log(JSON.stringify({ producer, result: result.cases[0].status }));
    process.exitCode = result.exitCode;
  } catch {
    console.error(
      'Installed single-resource recovery producer failed before a complete result; inspect retained raw evidence.',
    );
    process.exitCode = 1;
  }
}

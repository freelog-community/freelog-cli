#!/usr/bin/env node
/** Actual installed B4 commands, only source-fixed local SDK routes and synthetic credential custody. */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireInstalledCli } from './verify-command-parameters.mjs';
import { resourceRecoverySnapshot, resourceRecoveryChildEnvironment } from './verify-resource-recovery.mjs';
import { cleanupWorkspace } from './acceptance/cleanup.mjs';
import { writeSuiteCases } from './acceptance/protocol.mjs';
import {
  evaluateResourceManagementMatrix,
  managementCommand,
  managementFixture,
  managementHash,
  managementJson,
  managementMatrixId,
  managementMatrixScenarios,
  managementRemote,
  managementRouteAllowed,
  managementTargets,
} from './acceptance/resource-management-matrix-evidence.mjs';

const loader = new URL('./acceptance/collection-recovery-loader.mjs', import.meta.url).href;
const preload = new URL('./acceptance/resource-management-matrix-preload.mjs', import.meta.url).href;
const timeout = 20_000,
  maxOutput = 1_000_000;
const copy = (value) => JSON.parse(JSON.stringify(value));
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
      fallback ??= setTimeout(() => finish(null, 'SIGKILL'), 2000);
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
        else stop('Management child output exceeded the fixed limit.');
      };
      child.stdout.on('data', collect(stdout));
      child.stderr.on('data', collect(stderr));
      child.once('error', (failure) => {
        error = `Management spawn failure: ${failure.code ?? 'UNKNOWN'}`;
      });
      child.once('close', finish);
      timer = setTimeout(() => {
        timedOut = true;
        stop('Management child exceeded the fixed timeout.');
      }, timeout);
    } catch {
      error = 'Management child could not be started.';
      finish(null, null);
    }
  });
}
async function serve(name) {
  const requests = [],
    errors = [],
    state = Object.fromEntries(managementTargets.map((id) => [id, managementRemote(name, id)])),
    before = copy(state);
  const server = createServer((request, response) => {
    let body = '',
      size = 0;
    request.setEncoding('utf8');
    request.on('data', (chunk) => {
      size += Buffer.byteLength(chunk);
      if (size <= maxOutput) body += chunk;
      else request.destroy();
    });
    request.once('error', () => errors.push('Management loopback request did not complete.'));
    request.once('end', () => {
      let parsed = null;
      try {
        if (body) parsed = JSON.parse(body);
      } catch {
        errors.push('Management request body is not JSON.');
      }
      const method = request.method,
        route = request.url;
      requests.push({ method, path: route, body: parsed });
      const send = (data, status = 200, businessCode = 0, ret = 0, top = {}) => {
        const bytes = JSON.stringify({ ...top, ret, errCode: businessCode, data });
        response.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(bytes) });
        response.end(bytes);
      };
      if (!managementRouteAllowed(method, route)) {
        errors.push('Management request is not source-approved.');
        send(null, 400);
        return;
      }
      const resourceId = new URL(route, 'https://api.devfreelog.com').pathname.slice('/v2/resources/'.length),
        remote = state[resourceId];
      if (method === 'PUT') {
        if (
          !parsed ||
          typeof parsed !== 'object' ||
          Array.isArray(parsed) ||
          parsed.resourceId !== resourceId ||
          Object.keys(parsed).some((key) => !['resourceId', 'resourceTitle', 'intro', 'tags', 'status'].includes(key))
        ) {
          errors.push('Management write body violated the model.');
          send(null, 400);
          return;
        }
        if (name === 'listing-write-failure') {
          send(null, 503);
          return;
        }
        for (const [key, value] of Object.entries(parsed)) if (key !== 'resourceId') remote[key] = value;
        if (name === 'listing-wrong-readback') remote.resourceId = 'wrong_resource';
        if (name === 'listing-changed-sibling') remote.resourceName = 'alice/changed';
        if (name === 'online-readback-mismatch') remote.status = 4;
        send({});
        return;
      }
      if (body) {
        errors.push('Management GET unexpectedly has a body.');
        send(null, 400);
        return;
      }
      if (['listing-null-top', 'online-null-top'].includes(name)) {
        send(null, 200, 0, 0, remote);
        return;
      }
      // errCode0 permits delivery through the actual Node SDK. ret1 still makes the envelope invalid;
      // errCode9 would instead test the SDK's thrown-request branch before CLI envelope validation.
      if (
        ['status-bad-envelope', 'listing-bad-envelope', 'online-bad-envelope', 'sync-all-fail'].includes(name) ||
        (name === 'sync-partial' && resourceId === managementTargets[1])
      ) {
        send(remote, 200, 0, 1);
        return;
      }
      send(remote);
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
    before,
    after: () => copy(state),
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
}
async function scenario(name, installed, env, evidenceDir) {
  const cwd = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-collection-recovery-work-'))),
    controls = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-collection-recovery-controls-')));
  const home = path.join(controls, 'home');
  mkdirSync(home);
  mkdirSync(path.join(cwd, '.freelog'));
  const traceFile = path.join(controls, 'trace.jsonl'),
    control = path.join(controls, 'control.json');
  writeFileSync(traceFile, '');
  for (const [file, value] of Object.entries(managementFixture(name))) {
    const target = path.join(cwd, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, value);
  }
  const argv = managementCommand(name),
    before = resourceRecoverySnapshot(cwd),
    homeBefore = resourceRecoverySnapshot(home),
    startedAt = new Date().toISOString();
  let remote;
  try {
    remote = await serve(name);
    writeFileSync(control, managementJson({ cwd, port: remote.port, trace: traceFile, fault: 'none' }));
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
      remoteBefore: remote.before,
      remoteAfter: remote.after(),
      trace: readFileSync(traceFile, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line)),
    };
    const file = path.join(evidenceDir, `resource-management.${name}.json`),
      bytes = managementJson(scene);
    writeFileSync(file, bytes, { flag: 'wx' });
    scene.evidenceRef = { path: file, sha256: managementHash(bytes) };
    return scene;
  } finally {
    if (remote) await remote.close();
  }
}
export async function runResourceManagementMatrix({ env = process.env, output = env.FREELOG_TEST_SUITE_REPORT } = {}) {
  const startedAt = new Date().toISOString();
  if (typeof output !== 'string' || !path.isAbsolute(output) || existsSync(output))
    throw new Error('A new absolute management report path is required.');
  const evidenceDir = path.dirname(output);
  if (
    realpathSync(evidenceDir) !== evidenceDir ||
    !lstatSync(evidenceDir).isDirectory() ||
    lstatSync(evidenceDir).isSymbolicLink()
  )
    throw new Error('Management evidence needs a real run directory.');
  if (
    !/^[A-Za-z0-9-]{1,80}$/u.test(env.FREELOG_TEST_RUN_ID ?? '') ||
    env.FREELOG_TEST_RUN_ID !== process.env.FREELOG_TEST_RUN_ID
  )
    throw new Error('Management run ID must match the writer process.');
  let installed;
  try {
    installed = requireInstalledCli(env);
  } catch (error) {
    const result = { id: managementMatrixId, status: 'BLOCKED', assertions: [], reason: error.message };
    writeSuiteCases([result], output);
    return { cases: [result], exitCode: 3 };
  }
  const observations = {
    runId: env.FREELOG_TEST_RUN_ID,
    evidenceDir,
    ...installed,
    candidateMode: env.FREELOG_TEST_CANDIDATE_MODE === '1',
    platform: process.platform,
    nodeVersion: process.version,
    startedAt,
    finishedAt: null,
    scenarios: [],
    apparatusErrors: [],
  };
  const deadline = Date.now() + 15 * 60_000;
  for (const name of managementMatrixScenarios) {
    if (Date.now() >= deadline) {
      observations.apparatusErrors.push('Management fixed execution budget exceeded.');
      break;
    }
    try {
      observations.scenarios.push(await scenario(name, installed, env, evidenceDir));
    } catch {
      observations.apparatusErrors.push(`${name}: management apparatus failed; no observations manufactured.`);
    }
  }
  observations.finishedAt = new Date().toISOString();
  const result = evaluateResourceManagementMatrix(observations);
  writeSuiteCases([result], output);
  if (result.status === 'PASS')
    for (const scene of observations.scenarios) {
      if (scene.after.some((entry) => /pending|\.txn|\.lock/u.test(entry.path))) {
        console.log(`RETAIN unresolved management workspace: ${scene.cwd}`);
        continue;
      }
      try {
        cleanupWorkspace(scene.cwd, { success: true, prefixes: ['freelog-collection-recovery-work-'] });
        cleanupWorkspace(scene.controls, { success: true, prefixes: ['freelog-collection-recovery-controls-'] });
      } catch {
        result.status = 'FAIL';
        result.reason = 'Owned management cleanup failed; evidence retained.';
        writeSuiteCases([result], output);
      }
    }
  return { cases: [result], exitCode: result.status === 'PASS' ? 0 : result.status === 'FAIL' ? 1 : 3 };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2).filter((arg) => arg !== '--skip-build');
    if (args.length && (args.length !== 2 || args[0] !== '--env' || args[1] !== 'dev'))
      throw new Error('Management permits only --env dev.');
    const result = await runResourceManagementMatrix();
    console.log(JSON.stringify({ producer: 'verify-resource-management-matrix.mjs', result: result.cases[0].status }));
    process.exitCode = result.exitCode;
  } catch {
    console.error('Installed management producer did not produce complete evidence.');
    process.exitCode = 1;
  }
}

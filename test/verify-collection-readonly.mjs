#!/usr/bin/env node
/** Exact installed SDK GETs/real terminal choices against the owned fixed R89 local model. */
import { createServer } from 'node:http';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireInstalledCli } from './verify-command-parameters.mjs';
import { cleanupWorkspace } from './acceptance/cleanup.mjs';
import { writeSuiteCases } from './acceptance/protocol.mjs';
import {
  itemWorkspaceSnapshot as snapshot,
  itemChildEnvironment as environment,
  itemChildExecute as execute,
} from './acceptance/collection-workspace.mjs';
import { runTty } from './tty-driver.mjs';
import {
  collectionReadonlyCases,
  readonlyNames,
  readonlySpec,
  readonlyEntries,
  readonlyTarget,
  readonlyCommand,
  readonlyTtySteps,
  readonlyRouteAllowed,
  readonlyLogPath,
  readonlyPageResponse,
  readonlyDetailResponse,
  readonlyOk,
  readonlyHash,
  evaluateCollectionReadonly,
} from './acceptance/collection-readonly-evidence.mjs';
const producer = 'verify-collection-readonly.mjs',
  id = collectionReadonlyCases[0].id;
const preload = new URL('./acceptance/collection-readonly-preload.mjs', import.meta.url).href;
const loader = new URL('./acceptance/collection-recovery-loader.mjs', import.meta.url).href;
const copy = (value) => structuredClone(value),
  json = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** Real route dispatch uses actual method/path/query; an expected request sequence never drives replies. */
export async function createReadonlyPlatform(name) {
  const state = { target: readonlyTarget(name) },
    requests = [],
    errors = [];
  const server = createServer((req, res) => {
    let text = '',
      count = 0;
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      count += Buffer.byteLength(chunk);
      if (count <= 100_000) text += chunk;
      else {
        errors.push('Readonly request body observation limit exceeded.');
        req.destroy();
      }
    });
    req.once('error', () => errors.push('Readonly request observation incomplete.'));
    req.on('end', () => {
      const entry = { method: req.method, path: req.url, body: text || null, response: null };
      requests.push(entry);
      const send = (value) => {
        entry.response = copy(value);
        const bytes = JSON.stringify(value);
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(bytes) });
        res.end(bytes);
      };
      if (!readonlyRouteAllowed(req.method, req.url) || text) {
        errors.push('Unapproved readonly method/path/query/body.');
        send({ ret: 1, errCode: 77, data: null });
        return;
      }
      const url = new URL(req.url, 'https://api.devfreelog.com');
      if (url.pathname === '/v2/resources/local_collection') {
        send(readonlyOk(state.target));
        return;
      }
      if (url.pathname === readonlyLogPath || url.pathname === '/v2/contracts') {
        send(readonlyPageResponse(name, Number(url.searchParams.get('skip')), Number(url.searchParams.get('limit'))));
        return;
      }
      if (/^\/v2\/contracts\/contract_(?:0|100)$/u.test(url.pathname)) {
        send(readonlyDetailResponse(name));
        return;
      }
      errors.push('Unhandled readonly route.');
      send({ ret: 1, errCode: 77, data: null });
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    state,
    requests,
    errors,
    port: server.address().port,
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
}

export async function readonlyScenario(name, installed, env, evidenceDir) {
  const cwd = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-collection-recovery-work-')));
  const controls = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-collection-recovery-controls-')));
  const o = {
    name,
    cwd,
    controls,
    argv: readonlyCommand(name),
    candidate: { runId: env.FREELOG_TEST_RUN_ID, cliBin: installed.cliBin, binSha256: installed.binSha256 },
    apparatusErrors: [],
  };
  let platform;
  try {
    mkdirSync(path.join(controls, 'home'));
    for (const entry of readonlyEntries()) {
      const file = path.join(cwd, entry.path);
      if (entry.kind === 'directory') mkdirSync(file, { recursive: true });
      else writeFileSync(file, Buffer.from(entry.bytes, 'base64'), { flag: 'wx' });
    }
    platform = await createReadonlyPlatform(name);
    const trace = path.join(controls, 'trace.jsonl'),
      control = path.join(controls, 'control.json');
    writeFileSync(trace, '', { flag: 'wx' });
    writeFileSync(control, json({ cwd, port: platform.port, trace, fault: 'none' }), { flag: 'wx' });
    o.before = snapshot(cwd);
    o.homeBefore = snapshot(path.join(controls, 'home'));
    o.remoteBefore = copy(platform.state);
    o.startedAt = new Date().toISOString();
    const childEnv = environment(env, controls, control);
    if (readonlySpec(name).tty) {
      o.ttySteps = readonlyTtySteps(name);
      o.tty = await runTty({
        cwd,
        program: process.execPath,
        args: ['--no-warnings', '--experimental-loader', loader, '--import', preload, installed.cliBin, ...o.argv],
        steps: o.ttySteps,
        env: childEnv,
        timeoutSeconds: 30,
        maxOutputBytes: 1_000_000,
        onSpawn: (pid) => {
          o.childPid = pid;
        },
      });
      o.result = {
        status: o.tty.status,
        signal: o.tty.signal,
        error: o.tty.stderr || null,
        timedOut: o.tty.stderr.startsWith('TTY 超时'),
        stdout: o.tty.stdout,
        stderr: '',
      };
    } else Object.assign(o, await execute(installed, o.argv, cwd, childEnv, preload));
    o.finishedAt = new Date().toISOString();
    o.after = snapshot(cwd);
    o.homeAfter = snapshot(path.join(controls, 'home'));
    o.remoteAfter = copy(platform.state);
    o.requests = copy(platform.requests);
    o.trace = readFileSync(trace, 'utf8');
    o.apparatusErrors = copy(platform.errors);
  } catch {
    o.apparatusErrors.push('Owned readonly apparatus failed; retained for diagnosis.');
  } finally {
    if (platform) await platform.close();
  }
  const file = path.join(evidenceDir, `collection-readonly.${name}.json`),
    bytes = json(o);
  writeFileSync(file, bytes, { flag: 'wx' });
  o.evidenceRef = { path: file, sha256: readonlyHash(bytes) };
  return o;
}

export async function runCollectionReadonlyCases({ env = process.env, output = env.FREELOG_TEST_SUITE_REPORT } = {}) {
  const startedAt = new Date().toISOString();
  if (typeof output !== 'string' || !path.isAbsolute(output) || existsSync(output))
    throw new Error('A new absolute readonly suite report is required; existing evidence is never overwritten.');
  const evidenceDir = path.dirname(output);
  if (
    realpathSync(evidenceDir) !== evidenceDir ||
    !lstatSync(evidenceDir).isDirectory() ||
    lstatSync(evidenceDir).isSymbolicLink()
  )
    throw new Error('Readonly evidence needs a real candidate run directory.');
  if (
    !/^[A-Za-z0-9-]{1,80}$/u.test(env.FREELOG_TEST_RUN_ID ?? '') ||
    env.FREELOG_TEST_RUN_ID !== process.env.FREELOG_TEST_RUN_ID
  )
    throw new Error('Readonly run ID must match the evidence writer.');
  let installed;
  try {
    installed = requireInstalledCli(env);
  } catch {
    const result = {
      id,
      status: 'BLOCKED',
      assertions: [],
      reason: 'A verified isolated installed candidate is required.',
      observations: {
        runId: env.FREELOG_TEST_RUN_ID,
        startedAt,
        finishedAt: new Date().toISOString(),
        executed: false,
      },
    };
    writeSuiteCases([result], output);
    return { cases: [result], exitCode: 3 };
  }
  const observed = {
    ...installed,
    runId: env.FREELOG_TEST_RUN_ID,
    evidenceDir,
    platform: process.platform,
    nodeVersion: process.version,
    startedAt,
    finishedAt: null,
    scenarios: [],
    apparatusErrors: [],
  };
  const deadline = Date.now() + 10 * 60_000;
  for (const name of readonlyNames) {
    if (Date.now() > deadline) {
      observed.apparatusErrors.push('Readonly fixed matrix deadline exceeded.');
      break;
    }
    const scene = await readonlyScenario(name, installed, env, evidenceDir);
    observed.scenarios.push(scene);
    observed.apparatusErrors.push(...scene.apparatusErrors);
    if (!scene.result || scene.result.error || scene.result.signal || scene.result.timedOut) {
      observed.apparatusErrors.push('Readonly child incomplete; successors were not executed.');
      break;
    }
  }
  observed.finishedAt = new Date().toISOString();
  const result = evaluateCollectionReadonly(observed);
  writeSuiteCases([result], output);
  if (result.status === 'PASS')
    for (const scene of observed.scenarios) {
      try {
        cleanupWorkspace(scene.cwd, { success: true, prefixes: ['freelog-collection-recovery-work-'] });
        cleanupWorkspace(scene.controls, { success: true, prefixes: ['freelog-collection-recovery-controls-'] });
      } catch {
        result.status = 'FAIL';
        result.reason = 'Successful readonly workspace cleanup failed; remaining scenes retained.';
        break;
      }
    }
  if (result.status !== 'PASS') {
    for (const scene of observed.scenarios)
      console.log(`RETAIN readonly workspace: ${scene.cwd}; controls: ${scene.controls}`);
    writeSuiteCases([result], output);
  }
  return { cases: [result], exitCode: result.status === 'PASS' ? 0 : 1 };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2).filter((value) => value !== '--skip-build');
    if (args.length && (args.length !== 2 || args[0] !== '--env' || args[1] !== 'dev'))
      throw new Error('Readonly installed acceptance permits only --env dev; real network is unavailable.');
    const result = await runCollectionReadonlyCases();
    // Only the standalone producer exits; native PTY handles may outlive completed evidence.
    process.stdout.write(JSON.stringify({ producer, result: result.cases[0].status }) + '\n', () =>
      process.exit(result.exitCode),
    );
  } catch {
    process.stderr.write('Installed readonly acceptance failed; existing evidence retained.\n', () => process.exit(1));
  }
}

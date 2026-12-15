#!/usr/bin/env node
/** Installed C04 command/SDK and physical menus against an owned loopback platform. */
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireInstalledCli } from './verify-command-parameters.mjs';
import { cleanupWorkspace } from './acceptance/cleanup.mjs';
import { writeSuiteCases } from './acceptance/protocol.mjs';
import {
  itemChildEnvironment as environment,
  itemChildExecute as execute,
  itemWorkspaceSnapshot,
} from './acceptance/collection-workspace.mjs';
import { listingSnapshot } from './acceptance/collection-listing-workspace.mjs';
import { startListingPlatform } from './acceptance/collection-listing-model.mjs';
import { runTty } from './tty-driver.mjs';
import {
  collectionListingCases,
  listingNames,
  listingSpec,
  listingCommand,
  listingInitialEntries,
  listingAssets,
  listingHash,
  listingTtySteps,
  evaluateCollectionListing,
} from './acceptance/collection-listing-evidence.mjs';
const producer = 'verify-collection-listing.mjs',
  id = collectionListingCases[0].id;
const preload = new URL('./acceptance/collection-listing-preload.mjs', import.meta.url).href;
const loader = new URL('./acceptance/collection-recovery-loader.mjs', import.meta.url).href;
const clone = (value) => structuredClone(value),
  json = (value) => `${JSON.stringify(value, null, 2)}\n`;

async function scenario(name, installed, env, evidenceDir) {
  const cwd = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-collection-recovery-work-')));
  const controls = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-collection-recovery-controls-')));
  const o = {
    name,
    cwd,
    controls,
    argv: listingCommand(name, controls),
    candidate: { runId: env.FREELOG_TEST_RUN_ID, cliBin: installed.cliBin, binSha256: installed.binSha256 },
  };
  let server;
  try {
    const home = path.join(controls, 'home'),
      external = path.join(controls, 'external-cover');
    mkdirSync(home);
    mkdirSync(external);
    const assets = listingAssets();
    for (const row of listingInitialEntries()) {
      const file = path.join(cwd, row.path);
      if (row.kind === 'directory') mkdirSync(file, { recursive: true });
      else
        writeFileSync(file, Object.hasOwn(row, 'bytes') ? Buffer.from(row.bytes, 'base64') : assets[row.path], {
          flag: 'wx',
        });
    }
    writeFileSync(path.join(external, 'cover.png'), assets['cover.png'], { flag: 'wx' });
    server = await startListingPlatform(name);
    const trace = path.join(controls, 'trace.jsonl'),
      control = path.join(controls, 'control.json');
    writeFileSync(trace, '', { flag: 'wx' });
    writeFileSync(
      control,
      json({ cwd, fault: name === 'cache-write-failure' ? 'cleanup' : 'none', port: server.port, trace }),
      { flag: 'wx' },
    );
    o.before = listingSnapshot(cwd);
    o.homeBefore = itemWorkspaceSnapshot(home);
    o.externalBefore = listingSnapshot(external, { external: true });
    o.remoteBefore = clone(server.state);
    o.startedAt = new Date().toISOString();
    const childEnv = environment(env, controls, control);
    if (listingSpec(name).tty) {
      o.tty = await runTty({
        cwd,
        program: process.execPath,
        args: ['--no-warnings', '--experimental-loader', loader, '--import', preload, installed.cliBin, ...o.argv],
        steps: listingTtySteps(name),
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
    o.after = listingSnapshot(cwd);
    o.homeAfter = itemWorkspaceSnapshot(home);
    o.externalAfter = listingSnapshot(external, { external: true });
    o.remoteAfter = clone(server.state);
    o.requests = clone(server.requests);
    o.trace = readFileSync(trace, 'utf8');
    o.apparatusErrors = clone(server.errors);
  } catch {
    o.apparatusErrors = [...(o.apparatusErrors ?? []), 'Owned listing apparatus failed; retained for diagnosis.'];
  } finally {
    if (server) await server.close();
  }
  const file = path.join(evidenceDir, `collection-listing.${name}.json`),
    bytes = json(o);
  writeFileSync(file, bytes, { flag: 'wx' });
  o.evidenceRef = { path: file, sha256: listingHash(bytes) };
  return o;
}
export async function runCollectionListingCases({ env = process.env, output = env.FREELOG_TEST_SUITE_REPORT } = {}) {
  const startedAt = new Date().toISOString();
  if (typeof output !== 'string' || !path.isAbsolute(output) || existsSync(output))
    throw new Error('A new absolute FREELOG_TEST_SUITE_REPORT is required; existing evidence is never overwritten.');
  const evidenceDir = path.dirname(output);
  if (
    realpathSync(evidenceDir) !== evidenceDir ||
    !lstatSync(evidenceDir).isDirectory() ||
    lstatSync(evidenceDir).isSymbolicLink()
  )
    throw new Error('Listing evidence needs a real candidate directory.');
  if (
    !/^[A-Za-z0-9-]{1,80}$/u.test(env.FREELOG_TEST_RUN_ID ?? '') ||
    env.FREELOG_TEST_RUN_ID !== process.env.FREELOG_TEST_RUN_ID
  )
    throw new Error('Listing run ID must match the evidence writer.');
  let installed;
  try {
    installed = requireInstalledCli(env);
  } catch (error) {
    const result = {
      id,
      status: 'BLOCKED',
      assertions: [],
      reason: error.message,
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
    runId: env.FREELOG_TEST_RUN_ID,
    evidenceDir,
    ...installed,
    platform: process.platform,
    nodeVersion: process.version,
    startedAt,
    finishedAt: null,
    scenarios: [],
    apparatusErrors: [],
  };
  const deadline = Date.now() + 10 * 60_000;
  for (const name of listingNames) {
    if (Date.now() > deadline) {
      observed.apparatusErrors.push('Fixed listing matrix deadline exceeded.');
      break;
    }
    const o = await scenario(name, installed, env, evidenceDir);
    observed.scenarios.push(o);
    observed.apparatusErrors.push(...o.apparatusErrors.map((error) => `${name}: ${error}`));
  }
  observed.finishedAt = new Date().toISOString();
  const result = evaluateCollectionListing(observed);
  writeSuiteCases([result], output);
  if (result.status === 'PASS')
    for (const o of observed.scenarios) {
      try {
        cleanupWorkspace(o.cwd, {
          success: false,
          prefixes: ['freelog-collection-recovery-work-'],
          log: () => {},
        });
        cleanupWorkspace(o.controls, {
          success: false,
          prefixes: ['freelog-collection-recovery-controls-'],
          log: () => {},
        });
        // The unrelated intent sentinel is deliberately preserved, never cleared to permit deletion.
        console.log(
          `RETAIN verified listing fixture with intentional intent sentinel: ${o.cwd}; controls: ${o.controls}`,
        );
      } catch {
        result.status = 'FAIL';
        result.reason = 'Successful listing workspace cleanup failed; remaining scenes retained.';
        break;
      }
    }
  if (result.status !== 'PASS') {
    for (const o of observed.scenarios) console.log(`RETAIN listing workspace: ${o.cwd}; controls: ${o.controls}`);
    writeSuiteCases([result], output);
  }
  return { cases: [result], exitCode: result.status === 'PASS' ? 0 : 1 };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2).filter((value) => value !== '--skip-build');
    if (args.length && (args.length !== 2 || args[0] !== '--env' || args[1] !== 'dev'))
      throw new Error('Installed listing permits only --env dev; real network is unavailable.');
    const result = await runCollectionListingCases();
    // Only the standalone producer exits; native PTY handles may outlive completed evidence.
    process.stdout.write(JSON.stringify({ producer, result: result.cases[0].status }) + '\n', () =>
      process.exit(result.exitCode),
    );
  } catch {
    process.stderr.write('Installed listing failed; existing evidence retained.\n', () => process.exit(1));
  }
}

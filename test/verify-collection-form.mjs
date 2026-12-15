#!/usr/bin/env node
/** Installed complete JSON edits and pull/export/show against an owned read-only SDK model. */
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireInstalledCli } from './verify-command-parameters.mjs';
import { itemWorkspaceSnapshot, itemChildEnvironment, itemChildExecute } from './acceptance/collection-workspace.mjs';
import { cleanupWorkspace } from './acceptance/cleanup.mjs';
import { writeSuiteCases } from './acceptance/protocol.mjs';
import {
  formNames,
  formHash,
  formInitialEntries,
  formStageCommands,
  evaluateCollectionForm,
} from './acceptance/collection-form-evidence.mjs';
import { startFormPlatform } from './acceptance/collection-form-model.mjs';
const producer = 'verify-collection-form.mjs',
  id = 'COLLECTION.FORM.INSTALLED_MATRIX';
const preload = new URL('./acceptance/collection-form-preload.mjs', import.meta.url).href;
const copy = (value) => structuredClone(value),
  json = (value) => `${JSON.stringify(value, null, 2)}\n`;
export async function formScenario(name, installed, env, evidenceDir) {
  const cwd = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-collection-recovery-work-')));
  const controls = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-collection-recovery-controls-')));
  const home = path.join(controls, 'home');
  mkdirSync(home);
  const observed = {
    name,
    cwd,
    controls,
    candidate: { runId: env.FREELOG_TEST_RUN_ID, cliBin: installed.cliBin, binSha256: installed.binSha256 },
    stages: [],
    apparatusErrors: [],
  };
  let server;
  try {
    for (const entry of formInitialEntries(name)) {
      const file = path.join(cwd, entry.path);
      if (entry.kind === 'directory') mkdirSync(file, { recursive: true });
      else {
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, Buffer.from(entry.bytes, 'base64'), { flag: 'wx' });
      }
    }
    server = await startFormPlatform(name);
    observed.before = itemWorkspaceSnapshot(cwd);
    observed.homeBefore = itemWorkspaceSnapshot(home);
    observed.remoteBefore = copy(server.state);
    for (const command of formStageCommands(name)) {
      const trace = path.join(controls, `${command.kind}.trace.jsonl`),
        control = path.join(controls, `${command.kind}.control.json`);
      writeFileSync(trace, '', { flag: 'wx' });
      writeFileSync(control, json({ cwd, port: server.port, trace, fault: 'none' }), { flag: 'wx' });
      const stage = { ...command, startedAt: new Date().toISOString() };
      Object.assign(
        stage,
        await itemChildExecute(installed, command.argv, cwd, itemChildEnvironment(env, controls, control), preload),
      );
      stage.finishedAt = new Date().toISOString();
      stage.trace = readFileSync(trace, 'utf8');
      observed.stages.push(stage);
      if (
        !stage.result ||
        stage.result.status !== 0 ||
        stage.result.error ||
        stage.result.signal ||
        stage.result.timedOut
      )
        break;
    }
    observed.after = itemWorkspaceSnapshot(cwd);
    observed.homeAfter = itemWorkspaceSnapshot(home);
    observed.remoteAfter = copy(server.state);
    observed.requests = copy(server.requests);
    observed.apparatusErrors = copy(server.errors);
  } catch {
    observed.apparatusErrors.push('Owned form apparatus failed; retained for diagnosis.');
  } finally {
    if (server) await server.close();
  }
  const file = path.join(evidenceDir, `collection-form.${name}.json`),
    original = json(observed);
  writeFileSync(file, original, { flag: 'wx' });
  observed.evidenceRef = { path: file, sha256: formHash(original) };
  return observed;
}
export async function runCollectionFormCases({ env = process.env, output = env.FREELOG_TEST_SUITE_REPORT } = {}) {
  const startedAt = new Date().toISOString();
  if (typeof output !== 'string' || !path.isAbsolute(output) || existsSync(output))
    throw new Error('A fresh absolute form report is required.');
  const evidenceDir = path.dirname(output);
  if (
    !lstatSync(evidenceDir).isDirectory() ||
    lstatSync(evidenceDir).isSymbolicLink() ||
    realpathSync(evidenceDir) !== evidenceDir
  )
    throw new Error('Form evidence root must be canonical.');
  if (
    !/^[A-Za-z0-9-]{1,80}$/u.test(env.FREELOG_TEST_RUN_ID ?? '') ||
    env.FREELOG_TEST_RUN_ID !== process.env.FREELOG_TEST_RUN_ID
  )
    throw new Error('Form run ID differs from writer.');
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
    },
    deadline = Date.now() + 10 * 60_000;
  for (const name of formNames) {
    if (Date.now() > deadline) {
      observed.apparatusErrors.push('Form fixed matrix deadline exceeded.');
      break;
    }
    const scene = await formScenario(name, installed, env, evidenceDir);
    observed.scenarios.push(scene);
    observed.apparatusErrors.push(...scene.apparatusErrors);
    if (
      !scene.stages.length ||
      scene.stages.some((stage) => !stage.result || stage.result.error || stage.result.signal || stage.result.timedOut)
    ) {
      observed.apparatusErrors.push('Form child incomplete; successors not executed.');
      break;
    }
  }
  observed.finishedAt = new Date().toISOString();
  const result = evaluateCollectionForm(observed);
  writeSuiteCases([result], output);
  if (result.status === 'PASS')
    for (const scene of observed.scenarios) {
      try {
        cleanupWorkspace(scene.cwd, {
          success: false,
          prefixes: ['freelog-collection-recovery-work-'],
          log: () => {},
        });
        cleanupWorkspace(scene.controls, {
          success: false,
          prefixes: ['freelog-collection-recovery-controls-'],
          log: () => {},
        });
        // The unrelated intent sentinel is deliberately preserved, never cleared to permit deletion.
        console.log(
          `RETAIN verified form fixture with intentional intent sentinel: ${scene.cwd}; controls: ${scene.controls}`,
        );
      } catch {
        result.status = 'FAIL';
        result.reason = 'Form owned cleanup failed; remaining scenes retained.';
        break;
      }
    }
  if (result.status !== 'PASS') writeSuiteCases([result], output);
  return { cases: [result], exitCode: result.status === 'PASS' ? 0 : 1 };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2).filter((value) => value !== '--skip-build');
    if (args.length && (args.length !== 2 || args[0] !== '--env' || args[1] !== 'dev'))
      throw new Error('Only --env dev is permitted.');
    const result = await runCollectionFormCases();
    console.log(JSON.stringify({ producer, result: result.cases[0].status }));
    process.exitCode = result.exitCode;
  } catch {
    console.error('Installed form producer failed; existing evidence retained.');
    process.exitCode = 1;
  }
}

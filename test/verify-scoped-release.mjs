#!/usr/bin/env node
/** Fixed-package dev journey followed by four read-only Console observations. */
import { randomBytes } from 'node:crypto';
import { lstat, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { validateScopedConsolePage } from './acceptance/scoped-console-page.mjs';
import { runScopedDev } from './acceptance/scoped-release-dev.mjs';
import { evaluateScopedRelease, scopedConsoleRequest } from './acceptance/scoped-release-evidence.mjs';
import { writeSuiteCases } from './acceptance/protocol.mjs';
import { requireInstalledCli } from './verify-command-parameters.mjs';

const pages = ['image', 'exhibit', 'storage', 'collection'];
const browserBudgetMs = 6 * 60_000;
const captureBytes = 200_000;

async function readCapture(file) {
  let info;
  try {
    info = await lstat(file);
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
  if (!info.isFile() || info.size > captureBytes || (await realpath(file)) !== file)
    throw new Error('Invalid Console observation file.');
  return JSON.parse(await readFile(file, 'utf8'));
}

async function observeConsole(observed, evidenceDir) {
  const requestedAt = new Date().toISOString();
  const deadline = Date.parse(requestedAt) + browserBudgetMs;
  const entries = pages.map((kind) => ({
    request: scopedConsoleRequest({
      kind,
      runId: observed.runId,
      nonce: randomBytes(16).toString('hex'),
      cliBin: observed.cliBin,
      binSha256: observed.binSha256,
      requestedAt,
      expiresAt: new Date(deadline).toISOString(),
      dev: observed.dev,
    }),
    captureFile: path.join(evidenceDir, `console-${kind}.capture.json`),
  }));
  const requestsFile = path.join(evidenceDir, 'scoped-console-requests.json');
  await writeFile(requestsFile, JSON.stringify(entries, null, 2), { flag: 'wx' });
  console.log(`Console observations required: ${requestsFile}`);
  const pending = new Set(entries);
  while (pending.size && Date.now() <= deadline) {
    for (const entry of pending) {
      const capture = await readCapture(entry.captureFile);
      if (capture === undefined) continue;
      validateScopedConsolePage(entry.request, capture);
      entry.capture = capture;
      pending.delete(entry);
    }
    if (pending.size) await delay(300);
  }
  if (pending.size) throw new Error('The scoped Console observations were incomplete.');
  return entries.map(({ request, capture }) => ({ request, capture }));
}

async function main() {
  const env = process.env;
  const runId = env.FREELOG_TEST_RUN_ID;
  const output = env.FREELOG_TEST_SUITE_REPORT;
  const binding = JSON.parse(env.FREELOG_TEST_SCOPED_RELEASE_BINDING ?? 'null');
  if (
    env.FREELOG_TEST_CANDIDATE_MODE !== '1' ||
    process.argv
      .slice(2)
      .filter((arg) => arg !== '--skip-build')
      .join(' ') !== '--env dev' ||
    !/^[A-Za-z0-9-]{1,80}$/u.test(runId ?? '') ||
    typeof output !== 'string' ||
    !path.isAbsolute(output) ||
    path.basename(output) !== 'verify-scoped-release.mjs.json' ||
    !/^[a-f0-9]{64}$/u.test(binding?.sourceFingerprint ?? '') ||
    !/^[a-f0-9]{128}$/u.test(binding?.tarballSha512 ?? '')
  )
    throw new Error('Run the frozen iteration scope with a fixed dev candidate.');
  const installed = requireInstalledCli(env);
  const evidenceDir = path.dirname(output);
  if ((await realpath(evidenceDir)) !== evidenceDir || path.basename(evidenceDir) !== runId)
    throw new Error('Scoped acceptance run directory does not match.');
  const observed = {
    runId,
    evidenceDir,
    cliBin: installed.cliBin,
    binSha256: installed.binSha256,
    sourceFingerprint: binding.sourceFingerprint,
    tarballSha512: binding.tarballSha512,
    startedAt: new Date().toISOString(),
  };
  observed.dev = await runScopedDev({ env, evidenceDir, runId, installed });
  observed.browser = await observeConsole(observed, evidenceDir);
  observed.finishedAt = new Date().toISOString();
  const result = evaluateScopedRelease(observed);
  writeSuiteCases([result], output);
  process.exitCode = result.status === 'PASS' ? 0 : 1;
}

main().catch(() => {
  console.error(
    'Scoped dev or Console evidence was incomplete. Inspect the bounded, retained evidence before retrying.',
  );
  process.exitCode = 1;
});

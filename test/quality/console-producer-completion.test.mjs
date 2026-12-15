/** Synthetic aggregate controls, not product acceptance or actual browser evidence. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { consoleRoundtripCases } from '../acceptance/console-roundtrip-evidence.mjs';
import { validateCompletedConsoleSuite, writeSuiteCases } from '../acceptance/protocol.mjs';
import { collectSuiteOutcome } from '../run-final-acceptance.mjs';
import { runConsoleRoundtripCases } from '../verify-console-roundtrip.mjs';

const producer = 'verify-console-roundtrip.mjs';
const runId = 'synthetic-completion-run';
const completed = (exitCode) => ({ schemaVersion: 1, producer, runId, state: 'COMPLETED', exitCode });
function fixture(t, states = ['PASS', 'FAIL', 'BLOCKED', 'NOT_TESTED']) {
  const directory = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-console-completion-')));
  t.after(() => {
    assert.equal(path.dirname(directory), realpathSync(tmpdir()));
    assert.ok(path.basename(directory).startsWith('freelog-console-completion-'));
    rmSync(directory, { recursive: true, force: true });
  });
  const cases = consoleRoundtripCases.map((leaf, index) => ({
    id: leaf.id,
    status: states[index],
    assertions:
      states[index] === 'PASS'
        ? leaf.assertionIds.map((id) => ({ id, passed: true, expected: 'synthetic value', actual: 'synthetic value' }))
        : [],
    ...(states[index] === 'PASS' ? {} : { reason: 'Synthetic business outcome only.' }),
  }));
  const exitCode = states.includes('FAIL') ? 1 : states.some((state) => state !== 'PASS') ? 3 : 0;
  const file = path.join(directory, `${producer}.json`);
  const report = { schemaVersion: 1, cases, completion: completed(exitCode) };
  const save = () => writeFileSync(file, JSON.stringify(report));
  save();
  return { cases, file, report, save, exitCode };
}

test('normally completed Console producer preserves independent case facts for derived exit 0, 1 and 3', (t) => {
  for (const states of [
    ['PASS', 'FAIL', 'BLOCKED', 'NOT_TESTED'],
    ['PASS', 'BLOCKED', 'NOT_TESTED', 'PASS'],
    ['PASS', 'PASS', 'PASS', 'PASS'],
  ]) {
    const f = fixture(t, states);
    const result = collectSuiteOutcome(producer, { status: f.exitCode }, f.file, undefined, runId);
    assert.deepEqual(
      result.cases.map((item) => item.status),
      states,
    );
    for (const item of result.cases) {
      assert.equal(Object.hasOwn(item, 'process'), false);
      assert.deepEqual(item.producerProcess, {
        producer,
        runId,
        process: { exitCode: f.exitCode, signal: null, error: null, timedOut: false },
        evidenceRef: { path: f.file, runId, sha256: createHash('sha256').update(readFileSync(f.file)).digest('hex') },
      });
    }
  }
});

test('missing or contradictory completion, incomplete cases, and missing parent run cannot preserve any Console PASS', (t) => {
  for (const change of [
    (f) => {
      delete f.report.completion;
    },
    (f) => {
      f.report.completion.state = 'RUNNING';
    },
    (f) => {
      f.report.completion.producer = 'verify-scenarios.mjs';
    },
    (f) => {
      f.report.completion.runId = 'previous-run';
    },
    (f) => {
      f.report.completion.schemaVersion = 2;
    },
    (f) => {
      f.report.completion.exitCode = 0;
    },
    (f) => {
      f.report.cases.pop();
    },
    (f) => {
      f.report.cases[3] = f.report.cases[0];
    },
  ]) {
    const f = fixture(t);
    change(f);
    f.save();
    const result = collectSuiteOutcome(producer, { status: f.exitCode }, f.file, undefined, runId);
    assert.ok(result.cases.every((item) => item.status !== 'PASS'));
    assert.equal(result.outcome.status, 'FAIL');
  }
  const f = fixture(t);
  assert.ok(
    collectSuiteOutcome(producer, { status: f.exitCode }, f.file).cases.every((item) => item.status !== 'PASS'),
  );
});

test('a complete-looking Console report cannot override crash, signal, spawn error, timeout or a contradictory actual exit', (t) => {
  const f = fixture(t);
  for (const child of [
    { status: null },
    { status: 1, signal: 'SIGTERM' },
    { status: 1, error: new Error('synthetic spawn failure') },
    { status: 1, timedOut: true },
    { status: 0 },
    { status: 3 },
    { status: 2 },
  ]) {
    const result = collectSuiteOutcome(producer, child, f.file, undefined, runId);
    assert.ok(result.cases.every((item) => item.status !== 'PASS'));
    assert.equal(result.outcome.status, 'FAIL');
  }
});

test('only an explicit final write adds completion; an intermediate persist removes a previous final envelope', (t) => {
  const f = fixture(t);
  writeSuiteCases(f.cases, f.file, completed(f.exitCode));
  assert.deepEqual(JSON.parse(readFileSync(f.file, 'utf8')).completion, completed(f.exitCode));
  writeSuiteCases(f.cases, f.file);
  assert.equal(Object.hasOwn(JSON.parse(readFileSync(f.file, 'utf8')), 'completion'), false);
});

test('scoped completion requires the parent selection and derives exit only from the selected browser cases', (t) => {
  const f = fixture(t, ['PASS', 'NOT_TESTED', 'NOT_TESTED', 'NOT_TESTED']);
  const [forwardTheme, forwardImage] = consoleRoundtripCases;
  const selected = [forwardTheme.id];
  const child = { exitCode: 0, signal: null, error: null, timedOut: false };
  f.report.completion = { ...completed(0), selectedCaseIds: selected };
  assert.deepEqual(validateCompletedConsoleSuite(f.report, runId, child, undefined, selected), f.cases);
  assert.throws(() => validateCompletedConsoleSuite(f.report, runId, child), /matching normal completion/u);
  f.save();
  const collected = collectSuiteOutcome(producer, { status: 0 }, f.file, undefined, runId, selected);
  assert.equal(collected.outcome.status, 'PASS');
  assert.deepEqual(
    collected.cases.filter((item) => Object.hasOwn(item, 'producerProcess')).map(({ id }) => id),
    selected,
  );

  f.report.completion.selectedCaseIds = [forwardImage.id];
  assert.throws(
    () => validateCompletedConsoleSuite(f.report, runId, child, undefined, selected),
    /matching normal completion/u,
  );
  f.report.completion.selectedCaseIds = selected;
  f.cases[1].observations = { browser: ['unexpected'] };
  assert.throws(
    () => validateCompletedConsoleSuite(f.report, runId, child, undefined, selected),
    /outside the planned/u,
  );
});

test('scoped child emits a bound blocked report before credentials and retains evidence only for the selected case', async (t) => {
  const [forwardTheme, , reverseTheme] = consoleRoundtripCases;
  const f = fixture(t);
  const selected = [forwardTheme.id];
  const child = spawnSync(process.execPath, [fileURLToPath(new URL(`../${producer}`, import.meta.url))], {
    timeout: 10_000,
    env: {
      ...process.env,
      FREELOG_TEST_CLI_BIN: path.join(path.dirname(f.file), 'missing-installed-bin.js'),
      FREELOG_TEST_CONSOLE_CASE_IDS: JSON.stringify(selected),
      FREELOG_TEST_SUITE_REPORT: f.file,
      FREELOG_TEST_RUN_ID: runId,
    },
  });
  assert.equal(child.status, 3);
  assert.equal(child.signal, null);
  assert.equal(child.error, undefined);
  const outcome = JSON.parse(readFileSync(f.file, 'utf8'));
  assert.deepEqual(outcome.completion, { ...completed(3), selectedCaseIds: selected });
  assert.deepEqual(
    outcome.cases.map(({ status }) => status),
    ['BLOCKED', 'NOT_TESTED', 'NOT_TESTED', 'NOT_TESTED'],
  );
  assert.equal(outcome.cases.filter((item) => Object.hasOwn(item, 'evidenceRef')).length, 1);
  assert.equal(readdirSync(path.dirname(f.file)).filter((file) => file.endsWith('.evidence.json')).length, 1);
  for (const invalid of [[], [forwardTheme.id, forwardTheme.id], ['unknown'], [reverseTheme.id]]) {
    await assert.rejects(runConsoleRoundtripCases({ env: { FREELOG_TEST_CONSOLE_CASE_IDS: JSON.stringify(invalid) } }));
  }
});

test('aggregate announces the run-owned evidence directory before synchronous producers start', () => {
  const source = readFileSync(new URL('../run-final-acceptance.mjs', import.meta.url), 'utf8');
  const created = source.indexOf('mkdirSync(evidenceDir, { recursive: true });');
  const announced = source.indexOf('log(`Run evidence directory: ${evidenceDir}`);');
  // The fixed loop is now a helper; main must announce before invoking it, not before its declaration.
  const producers = source.indexOf(
    'runAcceptanceProducers(selection.scope, { evidenceDir, childEnv, runId, report, setCase, log });',
  );
  assert.ok(created >= 0 && announced > created && producers > announced);
});

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { acceptanceCatalog } from '../acceptance/catalog.mjs';
import { fixedTemplateSamples, SampleUnavailableError } from '../acceptance/template-samples.mjs';
import { exerciseProducer } from './helpers/producer-sandbox.mjs';

const template = (id, parameters = [1, 2]) => ({ id, title: id, parameters });
// The expanded command catalog exceeds 2 MB; allow bounded headroom while still checking every emitted case.
const planMaxBuffer = 4 * 1024 * 1024;

function assertCompletePlanProcess(result) {
  assert.deepEqual(
    {
      status: result.status,
      signal: result.signal,
      error: result.error ? String(result.error.code ?? 'UNKNOWN_PROCESS_ERROR') : null,
      timedOut: result.error?.code === 'ETIMEDOUT',
    },
    { status: 0, signal: null, error: null, timedOut: false },
  );
  assert.equal(result.stderr, '');
  assert.ok(
    Buffer.byteLength(result.stdout) > 0 && Buffer.byteLength(result.stdout) <= planMaxBuffer,
    'Complete plan must remain inside the explicitly bounded output budget.',
  );
}

test('collection sample set is fixed before writes and never replaced by another success', () => {
  const selected = fixedTemplateSamples([template('C'), template('A'), template('B')], 1, (value) => value);
  assert.deepEqual(
    selected.map((item) => item.template.id),
    ['A', 'B'],
  );
  assert.equal(selected.length, 2);
});

test('unsupported selected parameter is not silently filtered in favor of another template', () => {
  assert.throws(
    () =>
      fixedTemplateSamples([template('A', ['unsupported', 1, 2]), template('B'), template('C')], 1, (value) => {
        if (value === 'unsupported') throw new Error('Unsupported selected parameter');
        return value;
      }),
    /Unsupported selected parameter/u,
  );
  assert.throws(() => fixedTemplateSamples([template('A')], 1, (value) => value), SampleUnavailableError);
});

test('plan process checks reject buffer errors, signals, timeouts and output beyond the fixed budget', () => {
  const base = { status: 0, signal: null, error: undefined, stdout: '{}\n', stderr: '' };
  assertCompletePlanProcess(base);
  for (const failure of [
    { status: null, error: { code: 'ENOBUFS' } },
    { signal: 'SIGTERM' },
    { error: { code: 'ETIMEDOUT' } },
    { stderr: 'unexpected' },
    { stdout: 'x'.repeat(planMaxBuffer + 1) },
  ]) {
    assert.throws(() => assertCompletePlanProcess({ ...base, ...failure }), { code: 'ERR_ASSERTION' });
  }
});

test('all legacy dev script entries resolve the selected candidate instead of hardcoding workspace dist', () => {
  for (const file of [
    'verify-collection-policy.mjs',
    'verify-scenarios.mjs',
    'scenario-helpers.mjs',
    'verify-multi-resource-tty.mjs',
    'verify-draft-safety.mjs',
  ]) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    // A producer may defer resolution into its reporting try block so a missing bin is
    // reported for every owned case. Declaration style is not the candidate contract.
    assert.match(source, /\b(?:cliBin|cli)\s*=\s*resolveCliBin\(repoRoot\)/u, file);
    assert.doesNotMatch(source, /\b(?:cliBin|cli)\s*=\s*path\.(?:join|resolve)\s*\([^;]{0,240}['"]dist['"]/u, file);
  }
});

test('TTY probe resolves prompts relative to selected CLI and orchestrator does not parse stdout for responsibility', () => {
  const driver = readFileSync(new URL('../tty-driver.mjs', import.meta.url), 'utf8');
  assert.match(driver, /createRequire\(pathToFileURL\(resolveCliBin\(cwd\)\)\)\.resolve\('@inquirer\/prompts'\)/u);
  const orchestrator = readFileSync(new URL('../run-final-acceptance.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(orchestrator, /RelativeTimeEvent|TransactionEvent|已获授权，跳过|!\/跳过\//u);
  assert.match(orchestrator, /processResult\(child\)/u);
});

test('every dev workspace build preserves strict argv through the isolated runner', async () => {
  if (!vm.SourceTextModule) {
    const child = spawnSync(
      process.execPath,
      [
        '--experimental-vm-modules',
        '--test-reporter=tap',
        '--test',
        '--test-name-pattern=every dev workspace build preserves',
        fileURLToPath(import.meta.url),
      ],
      {
        encoding: 'utf8',
        timeout: 30_000,
        env: {
          ...Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'NODE_TEST_CONTEXT')),
          NODE_OPTIONS: '',
        },
      },
    );
    assert.equal(child.status, 0, `Isolated build contract failed:\n${child.stdout}\n${child.stderr}`);
    assert.match(child.stdout, /^# tests 1$/mu, 'The selected inner build contract must actually execute');
    return;
  }
  const entries = [
    'run-final-acceptance.mjs',
    'discover-optional-config.mjs',
    'verify-collection-policy.mjs',
    'verify-draft-safety.mjs',
    'verify-multi-resource-tty.mjs',
    'verify-scenarios.mjs',
  ];
  const expected = ['--fail-if-no-match', '--filter', '@freelog/cli', 'build'];
  const capture = (entry, sourceTransform) =>
    exerciseProducer(entry, 'build', {
      skipBuild: false,
      argv: [],
      sourceTransform,
    });
  for (const file of entries) {
    const state = await capture(file);
    assert.equal(state.error, null, `Fixture must reach the real build call: ${file}: ${state.error?.message}`);
    assert.equal(state.builds.length, 1, `Exactly one build before controlled failure: ${file}`);
    assert.equal(state.builds[0].program, 'pnpm', file);
    assert.deepEqual(state.builds[0].args, expected, file);
    assert.equal(state.calls.length, 0, `No CLI after rejected build: ${file}`);
    assert.equal(state.network, 0, `No network after rejected build: ${file}`);
    assert.equal(state.tty.length, 0, `No terminal after rejected build: ${file}`);
  }
  // A renamed import is harmless; actual captured program/argv remains the contract.
  const alias = await capture('verify-scenarios.mjs', (source) =>
    source
      .replace('import { runCommandSync }', 'import { runCommandSync as portableBuild }')
      .replace(/\brunCommandSync\(/gu, 'portableBuild('),
  );
  assert.equal(alias.error, null);
  assert.deepEqual(alias.builds[0]?.args, expected);
  const missingFlag = await capture('verify-scenarios.mjs', (source) => source.replace("'--fail-if-no-match', ", ''));
  assert.notDeepEqual(missingFlag.builds[0]?.args, expected, 'Captured argv exposes a missing strict filter flag');
  for (const dependency of ['node:net', 'execa', 'node:fs/promises']) {
    const blocked = await capture(
      'verify-scenarios.mjs',
      (source) => `import * as forbidden from '${dependency}';\n${source.replace(/^#![^\n]*\n/u, '')}`,
    );
    assert.ok(blocked.error, `Unknown or unapproved host module must be blocked: ${dependency}`);
    assert.equal(blocked.calls.length, 0);
    assert.equal(blocked.builds.length, 0);
    assert.equal(blocked.network, 0);
  }
  const asynchronous = await capture('verify-scenarios.mjs', (source) =>
    `import { spawn as forbiddenSpawn } from 'node:child_process';\n${source.replace(/^#![^\n]*\n/u, '')}`.replace(
      'async function main() {',
      "async function main() { forbiddenSpawn('node', []);",
    ),
  );
  assert.equal(asynchronous.calls.length, 0);
  assert.equal(asynchronous.builds.length, 0);
  assert.equal(asynchronous.network, 0);
  assert.equal(asynchronous.exitCode, 2);
  assert.ok(asynchronous.logs.some((line) => line.includes('Synthetic VM forbids asynchronous process launch')));
});

test('aggregate plan is read-only and invalid candidate/environment/build combinations fail before any suite', () => {
  const runner = fileURLToPath(new URL('../run-final-acceptance.mjs', import.meta.url));
  const cleanEnv = { ...process.env };
  delete cleanEnv.FREELOG_TEST_CLI_BIN;
  delete cleanEnv.FREELOG_TEST_CANDIDATE_MODE;
  const plan = spawnSync(process.execPath, [runner, '--plan'], {
    env: cleanEnv,
    encoding: 'utf8',
    timeout: 20_000,
    maxBuffer: planMaxBuffer,
  });
  assertCompletePlanProcess(plan);
  assert.equal(JSON.parse(plan.stdout).releaseEvidence, false);
  for (const args of [
    ['--env', 'prod'],
    ['--candidate', 'missing-candidate'],
    ['--candidate', 'missing-candidate', '--skip-build'],
    ['--scope', 'collection-lifecycle'],
    ['--scope', 'unknown', '--plan'],
    ['--scope'],
    ['--scope', 'full', '--scope', 'full', '--plan'],
  ]) {
    const result = spawnSync(process.execPath, [runner, ...args], { env: cleanEnv, encoding: 'utf8', timeout: 20_000 });
    assert.equal(result.status, 1, JSON.stringify(args));
    assert.doesNotMatch(result.stdout, /legacy process evidence only/u);
  }
});

test('aggregate plan drains asynchronous stdout before exiting and emits the complete catalog', (t) => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-plan-flush-')));
  t.after(() => {
    assert.equal(path.dirname(root), realpathSync(tmpdir()));
    assert.ok(path.basename(root).startsWith('freelog-plan-flush-'));
    rmSync(root, { recursive: true, force: true });
  });
  const preload = path.join(root, 'async-stdout.mjs');
  writeFileSync(
    preload,
    `const write = process.stdout.write.bind(process.stdout);\nprocess.stdout.write = (...args) => { setImmediate(() => write(...args)); return true; };\n`,
  );
  const env = { ...process.env };
  delete env.FREELOG_TEST_CLI_BIN;
  delete env.FREELOG_TEST_CANDIDATE_MODE;
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      pathToFileURL(preload).href,
      fileURLToPath(new URL('../run-final-acceptance.mjs', import.meta.url)),
      '--plan',
    ],
    { env, encoding: 'utf8', timeout: 20_000, maxBuffer: planMaxBuffer },
  );
  assertCompletePlanProcess(result);
  assert.equal(result.stderr, '');
  assert.ok(result.stdout.endsWith('\n'), 'the full JSON write must drain');
  const plan = JSON.parse(result.stdout);
  assert.deepEqual(plan.cases, acceptanceCatalog);
  assert.equal(plan.releaseEvidence, false);
});

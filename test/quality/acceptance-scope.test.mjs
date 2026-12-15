/** Orchestration controls only: all candidate/producer results are synthetic, no SDK/keyring/account access. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { acceptanceCatalog, acceptanceScripts } from '../acceptance/catalog.mjs';
import { acceptanceScope } from '../run-final-acceptance.mjs';

const runner = fileURLToPath(new URL('../run-final-acceptance.mjs', import.meta.url));
const testRoot = path.dirname(runner);
test('full scope preserves the original producer order; no caller script/filter is accepted', () => {
  assert.deepEqual(
    acceptanceScope().scripts,
    acceptanceScripts().filter((script) => script !== 'verify-scoped-release.mjs'),
  );
  assert.equal(acceptanceScope().needsTty, true);
  assert.deepEqual(acceptanceScope('type-init'), {
    scope: 'type-init',
    scripts: ['verify-type-init.mjs'],
    needsTty: false,
  });
  assert.throws(() => acceptanceScope('version-lifecycle'), /scope unavailable/u);
  assert.deepEqual(acceptanceScope('resource-recovery'), {
    scope: 'resource-recovery',
    scripts: ['verify-resource-recovery.mjs'],
    needsTty: false,
  });
  assert.deepEqual(acceptanceScope('resource-management'), {
    scope: 'resource-management',
    scripts: ['verify-resource-management-matrix.mjs'],
    needsTty: false,
  });
  assert.throws(() => acceptanceScope('collection-lifecycle'), /scope unavailable/u);
  assert.throws(() => acceptanceScope('release-journey'), /scope unavailable/u);
  for (const bad of [
    '',
    'partial',
    ['verify-collection-lifecycle.mjs'],
    { scripts: ['verify-collection-lifecycle.mjs'] },
  ])
    assert.throws(() => acceptanceScope(bad), /Unknown acceptance scope/u);
});

function fixture(
  t,
  purpose = 'development',
  scope = 'collection-lifecycle',
  privateAvailable = true,
  {
    passThrough = 0,
    firstExit,
    changedCandidate = false,
    version = purpose === 'release' ? '1.0.0-rc.1' : '1.0.0-dev.1',
  } = {},
) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-acceptance-scope-')));
  t.after(() => {
    assert.equal(path.dirname(root), realpathSync(tmpdir()));
    assert.ok(path.basename(root).startsWith('freelog-acceptance-scope-'));
    rmSync(root, { recursive: true, force: true });
  });
  const coreUrl = new URL('../../scripts/release/core.mjs', import.meta.url).href;
  const catalogUrl = new URL('../acceptance/catalog.mjs', import.meta.url).href;
  const candidateFile = path.join(root, 'synthetic-candidate.json'),
    cliBin = path.join(root, 'synthetic-bin.js');
  const candidate = {
    purpose,
    version,
    sourceRevision: { commit: 'a'.repeat(40), tree: 'b'.repeat(40), clean: purpose === 'release' },
    sourceFingerprint: 'c'.repeat(64),
    tarballSha512: 'd'.repeat(128),
    cliBin,
  };
  writeFileSync(candidateFile, 'Synthetic binding, not a real candidate.');
  writeFileSync(cliBin, '// Never executed');
  writeFileSync(path.join(root, 'acceptance.json'), 'Existing full report sentinel');
  writeFileSync(path.join(root, 'summary.txt'), 'Existing full summary sentinel');
  const loader = path.join(root, 'synthetic-candidate-loader.mjs'),
    preload = path.join(root, 'deny-real-producers.mjs');
  const code = `let reads = 0;
export function readCandidate() {
  const result = ${JSON.stringify({ candidate, candidateFile })};
  if (++reads > 1 && ${JSON.stringify(changedCandidate)}) result.candidate.tarballSha512 = 'e'.repeat(128);
  return result;
}`;
  writeFileSync(
    loader,
    `export async function resolve(specifier, context, nextResolve) {
    const resolved = await nextResolve(specifier, context);
    if (resolved.url === ${JSON.stringify(coreUrl)}) return { url: ${JSON.stringify(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)}, shortCircuit: true };
    return resolved;
  }`,
  );
  const callsFile = path.join(root, 'synthetic-calls.json');
  const ttyCallsFile = path.join(root, 'synthetic-tty-probe.json');
  const privateProbesFile = path.join(root, 'private-probe-attempt.txt');
  writeFileSync(
    preload,
    `import fs from 'node:fs'; import childProcess from 'node:child_process'; import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module'; import { acceptanceCatalog } from ${JSON.stringify(catalogUrl)};
const exists = fs.existsSync, read = fs.readFileSync, calls = [];
const write = process.stdout.write.bind(process.stdout); let announced;
process.stdout.write = function(chunk, ...args) { const text = String(chunk); if (text.startsWith('Run evidence directory: ')) announced = text.trim().slice('Run evidence directory: '.length); return write(chunk, ...args); };
fs.existsSync = (file) => {
  if (/\\.freelog-test-(credentials|resource-pool|optional-config)\\.local\\.json$/u.test(String(file))) {
    if (['command-parameters', 'type-init', 'resource-recovery', 'resource-management', 'collection-recovery', 'collection-items', 'collection-selection', 'collection-edit', 'collection-rules', 'collection-listing', 'collection-readonly', 'collection-form', 'collection-publish-preflight', 'collection-publish-preview'].includes(${JSON.stringify(scope)})) { fs.writeFileSync(${JSON.stringify(privateProbesFile)}, 'Unrelated private input probe attempted'); throw new Error('FORBIDDEN_PRIVATE_INPUT_CHECK'); }
    if (${JSON.stringify(scope)} === 'release-journey' && String(file).endsWith('optional-config.local.json')) { fs.writeFileSync(${JSON.stringify(privateProbesFile)}, 'Unrelated optional-config probe attempted'); throw new Error('FORBIDDEN_OPTIONAL_CONFIG_CHECK'); }
    return ${JSON.stringify(privateAvailable)};
  }
  return exists(file);
};
fs.readFileSync = function(file, ...args) { if (/freelog-test-.*local\\.json/u.test(String(file))) throw new Error('FORBIDDEN_PRIVATE_READ'); return read.call(this, file, ...args); };
childProcess.spawnSync = (exe, args, options) => {
  const script = path.basename(args[0]);
  if (script === 'tty-probe.mjs' && ${JSON.stringify(acceptanceScope(scope).needsTty)}) {
    if (exe !== process.execPath || args.length !== 2 || path.resolve(args[0]) !== ${JSON.stringify(path.join(testRoot, 'acceptance', 'tty-probe.mjs'))}) throw new Error('FORBIDDEN_TTY_PROBE');
    if (!announced || !exists(announced)) throw new Error('TTY_BEFORE_EVIDENCE_ANNOUNCEMENT');
    fs.writeFileSync(${JSON.stringify(ttyCallsFile)}, JSON.stringify({ exe, args, announced }));
    return { status: 0, signal: null, error: undefined, stdout: 'Synthetic orchestration capability only; never physical TTY evidence', stderr: '' };
  }
  if (!${JSON.stringify(acceptanceScope(scope).scripts)}.includes(script)) throw new Error('FORBIDDEN_BUILD_TTY_OR_PRODUCER');
  if (announced !== path.dirname(options.env.FREELOG_TEST_SUITE_REPORT) || !exists(announced)) throw new Error('PRODUCER_BEFORE_EVIDENCE_ANNOUNCEMENT');
  calls.push({ exe, args, announced, env: { runId: options.env.FREELOG_TEST_RUN_ID, cliBin: options.env.FREELOG_TEST_CLI_BIN, candidateMode: options.env.FREELOG_TEST_CANDIDATE_MODE }, report: options.env.FREELOG_TEST_SUITE_REPORT });
  fs.writeFileSync(${JSON.stringify(callsFile)}, JSON.stringify(calls));
  const passed = calls.length <= ${JSON.stringify(passThrough)};
  const status = calls.length === 1 && ${JSON.stringify(firstExit !== undefined)} ? ${firstExit ?? 3} : passed ? 0 : 3;
  const cases = acceptanceCatalog.filter((c) => c.script === script && c.kind === 'product-case').map((c) => passed
    ? { id: c.id, status: 'PASS', assertions: c.assertionIds.map((id) => ({ id, passed: true, expected: 'Synthetic', actual: 'Synthetic' })) }
    : { id: c.id, status: 'NOT_TESTED', reason: 'Synthetic orchestration only', assertions: [] });
  const completion = script === 'verify-console-roundtrip.mjs'
    ? { schemaVersion: 1, producer: script, runId: options.env.FREELOG_TEST_RUN_ID, state: 'COMPLETED', exitCode: status }
    : undefined;
  fs.writeFileSync(options.env.FREELOG_TEST_SUITE_REPORT, JSON.stringify({ schemaVersion: 1, cases, completion }));
  return { status, signal: null, error: undefined, stdout: '', stderr: '' };
}; syncBuiltinESMExports();`,
  );
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key, value]) =>
        /^(?:PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|TEMP|TMP|LANG|LC_ALL|TZ)$/iu.test(key) &&
        typeof value === 'string',
    ),
  );
  Object.assign(env, {
    HOME: root,
    USERPROFILE: root,
    APPDATA: root,
    LOCALAPPDATA: root,
    XDG_CONFIG_HOME: root,
    NODE_OPTIONS: '',
  });
  const run = (...extraArgs) =>
    spawnSync(
      process.execPath,
      [
        '--experimental-loader',
        pathToFileURL(loader).href,
        '--import',
        pathToFileURL(preload).href,
        runner,
        '--candidate',
        candidateFile,
        '--scope',
        scope,
        ...extraArgs,
      ],
      { env, encoding: 'utf8', timeout: 20_000, maxBuffer: 4 * 1024 * 1024 },
    );
  return { root, candidate, cliBin, callsFile, ttyCallsFile, privateProbesFile, run };
}

test('the dev runner rejects a stable candidate before private reads or producers', (t) => {
  const f = fixture(t, 'release', 'collection-items', false, { version: '1.0.0' }),
    result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /A production-only package needs separate acceptance/u);
  assert.equal(existsSync(f.privateProbesFile), false);
  assert.equal(existsSync(f.callsFile), false);
  assert.doesNotMatch(result.stderr, /FORBIDDEN_/u);
});

test('a release candidate is rejected before any scoped producer or private read', (t) => {
  const f = fixture(t, 'release', 'collection-items'),
    result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Scoped diagnosis permits development candidates only/u);
  assert.equal(existsSync(f.callsFile), false);
  assert.doesNotMatch(result.stderr, /FORBIDDEN_/u);
});

for (const scope of [
  'command-parameters',
  'type-init',
  'resource-recovery',
  'resource-management',
  'collection-recovery',
  'collection-items',
  'collection-selection',
  'collection-edit',
  'collection-rules',
  'collection-listing',
  'collection-readonly',
  'collection-form',
  'collection-publish-preflight',
  'collection-publish-preview',
])
  test(`fixed local ${scope} diagnosis never probes real dev credentials, resource pool or optional fixtures`, (t) => {
    const f = fixture(t, 'development', scope),
      result = f.run();
    assert.equal(result.status, 3, `${result.stdout}\n${result.stderr}`);
    assert.equal(
      existsSync(f.privateProbesFile),
      false,
      'Even a caught private probe is forbidden for local recovery.',
    );
    assert.equal(
      existsSync(f.ttyCallsFile),
      acceptanceScope(scope).needsTty,
      'Only the exact scoped capability probe is allowed.',
    );
    assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /FORBIDDEN_/u);
    const calls = JSON.parse(readFileSync(f.callsFile, 'utf8'));
    assert.deepEqual(
      calls.map((call) => path.basename(call.args[0])),
      acceptanceScope(scope).scripts,
    );
    const reportName = readdirSync(f.root).find(
      (name) => name.startsWith(`acceptance.${scope}.`) && name.endsWith('.json'),
    );
    const report = JSON.parse(readFileSync(path.join(f.root, reportName), 'utf8'));
    assert.equal(report.releaseApproved, false);
    assert.equal(report.releaseEvidence, false);
    assert.deepEqual(
      report.cases.map((item) => item.id),
      acceptanceCatalog.map((item) => item.id),
    );
    assert.equal(readFileSync(path.join(f.root, 'acceptance.json'), 'utf8'), 'Existing full report sentinel');
    assert.equal(readFileSync(path.join(f.root, 'summary.txt'), 'utf8'), 'Existing full summary sentinel');
  });

for (const scope of ['full'])
  test(`${scope} still blocks missing real dev inputs before producers or TTY`, (t) => {
    const f = fixture(t, 'development', scope, false),
      result = f.run();
    assert.equal(result.status, 3, `${result.stdout}\n${result.stderr}`);
    assert.match(
      result.stdout,
      /BLOCKED setup: Required private dev credentials or optional-config fixture is unavailable/u,
    );
    assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /FORBIDDEN_/u);
    assert.equal(existsSync(f.callsFile), false);
  });

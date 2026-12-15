/** Focused apparatus controls only; synthetic PASS is never dev or publication approval. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { deliveryRules } from '../../scripts/release/delivery-contract.mjs';
import { acceptanceCatalog, acceptanceScripts } from '../acceptance/catalog.mjs';
import { expectedCliExit } from '../acceptance/cli-failure-expectations.mjs';
import { commandMatches, lifecycleBinding } from '../acceptance/dev-lifecycle-evidence.mjs';
import { assertLifecycleRead, lifecycleEnvironment } from '../acceptance/dev-lifecycle-runtime.mjs';
import {
  evaluateExhibitLifecycle,
  exhibitLifecycleCases,
  pureFreePolicy,
} from '../acceptance/exhibit-lifecycle-evidence.mjs';
import { evaluateStorageLifecycle, storageLifecycleCases } from '../acceptance/storage-lifecycle-evidence.mjs';
import { acceptanceScope } from '../run-final-acceptance.mjs';
import { runExhibitLifecycle } from '../verify-exhibit-lifecycle.mjs';
import { runStorageLifecycle } from '../verify-storage-lifecycle.mjs';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
function fixture(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-dev-lifecycle-control-')));
  t.after(() => {
    assert.equal(path.dirname(root), realpathSync(tmpdir()));
    assert(path.basename(root).startsWith('freelog-dev-lifecycle-control-'));
    rmSync(root, { recursive: true, force: true });
  });
  const o = {
    schemaVersion: 1,
    runId: 'synthetic-only',
    root,
    manager: path.join(root, 'manager'),
    evidenceDir: root,
    cliBin: path.join(root, 'fake-bin.js'),
    sourceFingerprint: 'f'.repeat(64),
    tarballSha512: 'a'.repeat(128),
    startedAt: '2026-10-30T01:00:00.000Z',
    finishedAt: '2026-10-30T01:01:00.000Z',
    deadlineAt: '2026-10-30T01:20:00.000Z',
    owner: { userId: 7, username: 'freelog-fixture' },
    actions: [],
    reads: [],
    facts: {
      storage: { bucket: 'qa-st-synthetic-only' },
      native: {},
    },
  };
  writeFileSync(o.cliBin, '// Synthetic, never executed');
  o.binSha256 = hash(readFileSync(o.cliBin));
  const work = path.join(root, 'native-ordinary'),
    resourceId = 'b'.repeat(24),
    object = { objectId: 'c'.repeat(24), sha1: 'e'.repeat(40) };
  const version = {
    resourceId,
    version: '1.0.0',
    fileSha1: object.sha1,
    systemPropertyDescriptors: [],
    customPropertyDescriptors: [{ key: 'native_note', defaultValue: 'ordinary' }],
    dependencies: [],
    description: '',
  };
  const s = (o.facts.native.ordinary = {
    work,
    resourceId,
    object,
    identity: {
      subject: 'resource',
      resourceId,
      typeCode: 'RT006003',
      storageSource: { objectId: object.objectId, sha1: object.sha1 },
    },
    first: version,
    second: { ...version, version: '1.1.0' },
    finalSource: { resourceId, status: 4 },
  });
  s.last = s.second;
  s.afterDelete = structuredClone(s.second);
  const add = (label, args, cwd = work, output = {}, errorCode = null) =>
    o.actions.push({
      label,
      argv: [...args, '--env', 'dev', '--json', '--cwd', cwd],
      cwd,
      state: 'COMPLETED',
      startedAt: '2026-10-30T01:00:01.000Z',
      finishedAt: '2026-10-30T01:00:02.000Z',
      expectedError: errorCode,
      result: {
        status: errorCode ? expectedCliExit(errorCode) : 0,
        signal: null,
        error: null,
        timedOut: false,
        stdout: typeof output === 'string' ? output : JSON.stringify(output),
        stderr: '',
      },
    });
  add(
    'ordinary-upload',
    ['storage', 'upload', path.join(o.manager, 'ordinary.png'), '--bucket', o.facts.storage.bucket, '--yes'],
    o.manager,
    object,
  );
  add('ordinary-login', ['login']);
  add('ordinary-init', ['init', '.', '--storage-object', object.objectId, '--type', 'RT006003', '--yes']);
  add(
    'ordinary-create',
    ['create', '--name', 'qa-native-ordinary-synthetic-on', '--title', 'Native ordinary', '--yes'],
    work,
    resourceId,
  );
  add('ordinary-prepare', ['create-version', '--prepare', '--yes']);
  add('ordinary-attribute', ['version', 'attr', 'add', '名称=原生存储验证 键=native_note 值=ordinary', '--yes']);
  add('ordinary-first', ['create-version', '--yes']);
  add('ordinary-update', ['update-version', '--version', '1.1.0', '--yes']);
  const read = (label, url, data, params = {}) =>
    o.reads.push({
      label,
      request: { method: 'GET', url, params },
      envelope: { ret: 0, errCode: 0 },
      data,
      startedAt: '2026-10-30T01:00:03.000Z',
      finishedAt: '2026-10-30T01:00:04.000Z',
    });
  read('primary-owner', '/v2/users/current', o.owner);
  read('ordinary-first-read', `/v2/resources/${resourceId}/versions/1.0.0`, s.first);
  read('ordinary-second-read', `/v2/resources/${resourceId}/versions/1.1.0`, s.second);
  read('ordinary-retained-read', `/v2/resources/${resourceId}/versions/1.1.0`, s.afterDelete);
  read('ordinary-retained-source', `/v2/resources/${resourceId}`, s.finalSource);
  return { o, root };
}
test('six new leaf obligations are registered without closing seven parent gaps or duplicating prerequisites', () => {
  for (const leaf of [...storageLifecycleCases, ...exhibitLifecycleCases]) {
    assert(acceptanceCatalog.includes(leaf));
    assert(deliveryRules.find((r) => r.id === leaf.parentRule).caseIds.includes(leaf.id));
  }
  assert.equal(acceptanceCatalog.filter((c) => c.gap && !c.retired).length, 7);
  assert.deepEqual(acceptanceScope('storage-lifecycle').scripts, ['verify-storage-lifecycle.mjs']);
  assert.throws(() => acceptanceScope('exhibit-lifecycle'), /scope unavailable/u);
  assert.equal(acceptanceScripts().filter((s) => s === 'verify-exhibit-lifecycle.mjs').length, 1);
});
test('SDK transport after authentication is GET-only and child environment excludes host secrets', () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'])
    assert.throws(() => assertLifecycleRead({ method }), /read-only/u);
  assert.equal(assertLifecycleRead({ method: 'get' }).method, 'get');
  const env = lifecycleEnvironment(
    { PATH: 'synthetic', NODE_OPTIONS: 'unsafe', SYNTHETIC_AUTH_TOKEN: 'never-forward' },
    path.resolve('synthetic-home'),
  );
  assert.equal(env.NODE_OPTIONS, '');
  assert.equal(env.SYNTHETIC_AUTH_TOKEN, undefined);
  assert.equal(env.FREELOG_ENV, 'dev');
});
test('policy meaning must be an unconditional permitted terminal state, not a free-looking title or trial', () => {
  for (const text of ['FOR SELF\nInitial Permit:\n terminate', 'FOR PUBLIC\nInitial Full:\n terminate'])
    assert.equal(pureFreePolicy(text), true);
  for (const text of [
    '免费试用',
    'FOR PUBLIC\nInitial Permit:\n Event.Time.Relative(1,"day") -> Next',
    'FOR PUBLIC\nInitial:\n Event.Transaction.Pay(1,1) -> Auth',
    'FOR PUBLIC\nInitial Permit:\n Event.Identity.Changed() -> Next',
  ])
    assert.equal(pureFreePolicy(text), false);
});
test('preflight refuses existing suite/progress evidence without overwriting any byte', async (t) => {
  const { root } = fixture(t);
  for (const run of [runStorageLifecycle, runExhibitLifecycle])
    for (const existing of ['suite', 'progress']) {
      const file = path.join(root, `${run.name}-${existing}.json`),
        target = existing === 'suite' ? file : `${file}.progress.json`;
      writeFileSync(target, 'unknown-write-sentinel');
      const result = await run({
        env: { FREELOG_TEST_RUN_ID: 'synthetic-only', FREELOG_TEST_SUITE_REPORT: file },
        args: ['--env', 'dev'],
      });
      assert.equal(result.exitCode, 3);
      assert.equal(readFileSync(target, 'utf8'), 'unknown-write-sentinel');
    }
});
test('ordinary native fixture proves the semantic branch and wrong command/data/subject/time cannot retain PASS', (t) => {
  const { o } = fixture(t),
    id = 'STORAGE.LIFECYCLE.NATIVE_ORDINARY';
  assert.equal(evaluateStorageLifecycle(id, o).status, 'PASS');
  for (const mutate of [
    (v) => {
      v.actions.find((a) => a.label === 'ordinary-first').argv = [
        'storage',
        'usage',
        '--env',
        'dev',
        '--json',
        '--cwd',
        v.facts.native.ordinary.work,
      ];
    },
    (v) => {
      v.reads.find((r) => r.label === 'ordinary-first-read').request.url = '/v2/resources/another/versions/1.0.0';
    },
    (v) => {
      v.facts.native.ordinary.second.dependencies = [{ resourceId: 'unexpected-resource', versionRange: '^1' }];
    },
    (v) => {
      v.actions[0].finishedAt = '2027-01-01T00:00:00.000Z';
    },
    (v) => {
      v.actions[0].cwd = path.dirname(v.root);
    },
  ]) {
    const changed = structuredClone(o);
    mutate(changed);
    assert.equal(evaluateStorageLifecycle(id, changed).status, 'FAIL');
  }
});
test('retained published source requires exact offline status 4 and rejects unpublished shell status 0', (t) => {
  const { o } = fixture(t),
    id = 'STORAGE.LIFECYCLE.NATIVE_ORDINARY';
  assert.equal(evaluateStorageLifecycle(id, o).status, 'PASS');
  for (const status of [0, 1, 2, undefined]) {
    const changed = structuredClone(o);
    changed.facts.native.ordinary.finalSource.status = status;
    changed.reads.find((r) => r.label === 'ordinary-retained-source').data.status = status;
    const result = evaluateStorageLifecycle(id, changed);
    assert.equal(result.status, 'FAIL');
    assert.equal(result.assertions.find((a) => a.id === 'retained-version').passed, false);
  }
});

test('missing observations can never synthesize a business PASS', () => {
  for (const leaf of storageLifecycleCases) assert.equal(evaluateStorageLifecycle(leaf.id, {}).status, 'FAIL');
  for (const leaf of exhibitLifecycleCases) assert.equal(evaluateExhibitLifecycle(leaf.id, {}).status, 'FAIL');
});
test('fixed rejection contracts cannot be rewritten as successful commands', (t) => {
  const { o } = fixture(t),
    action = structuredClone(o.actions[0]),
    args = ['storage', 'usage', '--resource', 'file:1.json'];
  Object.assign(action, {
    label: 'negative-probe',
    argv: [...args, '--env', 'dev', '--json', '--cwd', action.cwd],
    expectedError: 'STORAGE_RESOURCE_UNSUPPORTED',
  });
  action.result.status = 1;
  action.result.stdout = JSON.stringify({
    code: 'STORAGE_RESOURCE_UNSUPPORTED',
    message: '存储操作不接受资源选择器',
    category: 'other',
    outcome: 'error',
  });
  o.actions.push(action);
  assert.equal(commandMatches(o, 'negative-probe', args, action.cwd, undefined, 'STORAGE_RESOURCE_UNSUPPORTED'), true);
  assert.equal(lifecycleBinding(o).commands, true);
  action.expectedError = 'AUTH_REQUIRED';
  action.result.status = 3;
  action.result.stdout = JSON.stringify({
    code: 'AUTH_REQUIRED',
    message: '请先 login',
    category: 'auth',
    outcome: 'error',
  });
  assert.equal(lifecycleBinding(o).commands, true);
  action.result.status = 1;
  assert.equal(lifecycleBinding(o).commands, false, 'registered auth failure cannot use the legacy generic exit');
  action.result.status = 3;
  action.result.stdout = JSON.stringify({ code: 'AUTH_REQUIRED', message: '请先 login', outcome: 'error' });
  assert.equal(lifecycleBinding(o).commands, false, 'missing category cannot pass the public failure contract');
  action.expectedError = null;
  action.result.status = 0;
  action.result.stdout = '{}';
  assert.equal(lifecycleBinding(o).commands, true);
  assert.equal(commandMatches(o, 'negative-probe', args, action.cwd, undefined, 'STORAGE_RESOURCE_UNSUPPORTED'), false);
});
test('real protocol branch rechecks semantic evidence after a malicious summary/hash rewrite', async (t) => {
  const { o, root } = fixture(t),
    id = 'STORAGE.LIFECYCLE.NATIVE_ORDINARY',
    result = evaluateStorageLifecycle(id, o),
    file = path.join(root, 'ordinary.evidence.json');
  const location = new URL('../acceptance/protocol.mjs', import.meta.url),
    source = readFileSync(location, 'utf8').replace(
      /from '(\.[^']+)'/gu,
      (_, relative) => `from '${new URL(relative, location).href}'`,
    );
  const validate = (
    await import(
      `data:text/javascript;base64,${Buffer.from(`${source}\nexport { validateProductTrace };`).toString('base64')}`
    )
  ).validateProductTrace;
  const report = {
    runId: o.runId,
    evidenceDir: o.evidenceDir,
    cliBin: o.cliBin,
    tarballSha512: o.tarballSha512,
    sourceFingerprint: o.sourceFingerprint,
    startedAt: o.startedAt,
    finishedAt: o.finishedAt,
  };
  const save = () => {
    const bytes = JSON.stringify({
      schemaVersion: 1,
      runId: o.runId,
      caseId: id,
      assertions: result.assertions,
      observations: o,
    });
    writeFileSync(file, bytes);
    result.evidenceRef = { runId: o.runId, path: file, sha256: hash(bytes) };
  };
  save();
  assert.doesNotThrow(() => validate(result, report));
  const original = structuredClone(o.actions.find((a) => a.label === 'ordinary-first'));
  o.actions.find((a) => a.label === 'ordinary-first').argv = [
    'storage',
    'usage',
    '--env',
    'dev',
    '--json',
    '--cwd',
    original.cwd,
  ];
  save();
  assert.throws(() => validate(result, report), /SOURCE_CASE_EVIDENCE/u);
  Object.assign(
    o.actions.find((a) => a.label === 'ordinary-first'),
    original,
  );
  save();
  writeFileSync(file, 'tampered raw');
  assert.throws(() => validate(result, report), /Product evidence changed/u);
  save();
  o.runId = 'another-run';
  save();
  assert.throws(
    () => validate(result, report),
    /Missing run-bound product evidence|Product evidence binding differs|SOURCE_CASE_EVIDENCE/u,
  );
});

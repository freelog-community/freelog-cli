/** Source and hostile-control tests, not installed execution evidence. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  rulesNames,
  rulesCommand,
  rulesExpectedRequests,
  rulesInput,
  rulesPayload,
  rulesModel,
  rulesExpectedResult,
  rulesTtySteps,
} from '../acceptance/collection-rules-evidence.mjs';
const additions = [
  'tty-cancel-serialize-completed',
  'tty-cancel-serialize-serial',
  'tty-cancel-auto-off',
  'tty-cancel-auto-all',
  'tty-cancel-auto-any',
  'boundary-title-100',
  'boundary-title-101',
  'boundary-auth-60',
  'boundary-auth-61',
  'operator-title-not-includes',
  'operator-title-starts',
  'operator-title-ends',
  'operator-auth-not-includes',
  'operator-auth-ends',
  'type-disabled',
  'type-missing',
  'auth-blank',
];
test('original 34 stimuli are retained and exactly the seventeen approved independent obligations are appended', () => {
  assert.equal(rulesNames.length, 51);
  assert.deepEqual(rulesNames.slice(34), additions);
  assert.equal(new Set(rulesNames).size, 51);
});
test('five native terminal cancellations are explicit no, never non-TTY no-yes or a yes-skipped prompt', () => {
  for (const name of additions.slice(0, 5)) {
    const argv = rulesCommand(name);
    assert.equal(argv.includes('--yes'), false, name);
    assert.equal(argv.includes('--json'), false, name);
    assert.equal(rulesExpectedRequests(name).filter((row) => row.method === 'POST').length, 0, name);
    assert.deepEqual(rulesModel(name, true), rulesModel(name), name);
    assert.deepEqual(rulesTtySteps(name), [{ expect: '确认写入？', send: 'n\r' }]);
  }
});
test('completion stimuli stop collection without deleting rules, and serial never implicitly restores it', () => {
  for (const name of ['serialize-completed', 'serialize-serial']) {
    const before = rulesModel(name);
    const payload = rulesPayload(name);
    assert.equal(before.rules.status, 1, name);
    assert.equal(before.target.serializeStatus, name === 'serialize-completed' ? 0 : 1, name);
    assert.equal(payload.serializeStatus, name === 'serialize-completed' ? 1 : 0, name);
    assert.equal(payload.status, 0, name);
    assert.deepEqual(payload.filterConditions, before.rules.filterConditions, name);
    assert.equal(payload.conditionType, before.rules.conditionType, name);
  }
  // A read must expose this inconsistent remote state, never invent a successful repair.
  assert.equal(rulesModel('get-auto').target.serializeStatus, 1);
  assert.equal(JSON.parse(rulesExpectedResult('get-auto').stdout).status, 1);
});
test('automatic-entry fixtures are serial so completion does not mask their original obligations', () => {
  for (const name of [
    'auto-all',
    'auto-any',
    'auto-existing',
    'empty-rules',
    'invalid-field',
    'invalid-operator',
    'invalid-value',
    'invalid-type',
    'dirty-101',
    'bad-catalogue',
    ...additions.filter((name) =>
      rulesCommand(name).some((arg, index, args) => arg === '--auto' && ['all', 'any'].includes(args[index + 1])),
    ),
  ])
    assert.equal(rulesModel(name).target.serializeStatus, 0, name);
});
test('write oracle includes all three pre-write identity reads, fresh rules and repeated catalogues only off to on', () => {
  for (const name of [
    'serialize-completed',
    'serialize-serial',
    'off-preserve',
    'auto-all',
    'auto-any',
    'auto-existing',
    'boundary-title-100',
  ]) {
    const requests = rulesExpectedRequests(name),
      post = requests.findIndex((row) => row.method === 'POST');
    assert.ok(post > 0, name);
    assert.equal(
      requests.slice(0, post).filter((row) => row.path.startsWith('/v2/resources/local_collection?')).length,
      3,
      name,
    );
    assert.equal(requests.slice(0, post).filter((row) => row.path.endsWith('/items/collectRules')).length, 2, name);
    assert.ok(requests[post - 1].path.startsWith('/v2/resources/local_collection?'), name);
    assert.equal(
      requests
        .slice(0, post)
        .filter((row) => /\/(?:local_collection\/items|drafts\/local_collection\/items)\?/u.test(row.path)).length,
      ['auto-all', 'auto-any', 'boundary-title-100'].includes(name) ? 4 : 0,
      name,
    );
  }
});
test('value limits are measured before auth prefix; five additional operators are legal successful exact mappings', () => {
  assert.equal(rulesInput('boundary-title-100')[0].value.length, 100);
  assert.equal(rulesInput('boundary-title-101')[0].value.length, 101);
  assert.equal(rulesInput('boundary-auth-60')[0].value.length, 60);
  assert.equal(rulesInput('boundary-auth-61')[0].value.length, 61);
  assert.equal(rulesPayload('boundary-auth-60').filterConditions[0].value, `alice/${'a'.repeat(60)}`);
  for (const name of additions.slice(9, 14)) {
    const input = rulesInput(name)[0],
      output = rulesPayload(name).filterConditions;
    assert.deepEqual(output, [
      {
        key: input.field === 'title' ? 'resourceTitle' : 'authIdentity',
        limitOperatorType: input.operator,
        value: input.value,
      },
    ]);
    assert.equal(rulesExpectedResult(name).status, 0);
  }
});
test('disabled and absent types use distinct successful read shapes and never write', () => {
  for (const [name, code] of [
    ['type-disabled', 'TYPE_NOT_LEAF'],
    ['type-missing', 'TYPE_NOT_FOUND'],
  ]) {
    const requests = rulesExpectedRequests(name),
      type = requests.find((row) => row.path.includes('getInfoByCode'));
    assert.ok(type, name);
    assert.equal(type.response.ret, 0);
    assert.equal(type.response.errCode, 0);
    assert.equal(
      requests.some((row) => row.method === 'POST'),
      false,
    );
    assert.equal(JSON.parse(rulesExpectedResult(name).stdout).code, code);
  }
  assert.equal(rulesExpectedRequests('type-missing').at(-1).response.data, null);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expectedCliError, expectedCliExit } from '../acceptance/cli-failure-expectations.mjs';
import {
  managementExpected,
  evaluateResourceManagementMatrix,
} from '../acceptance/resource-management-matrix-evidence.mjs';
import { commandParameterCases } from '../acceptance/command-parameter-cases.mjs';
import { resourceManagementMatrixObservationFixture } from './fixtures/resource-management-matrix.mjs';
import { fixture as versionFixture } from './fixtures/version-lifecycle.mjs';
import { evaluateVersionLifecycle } from '../acceptance/version-lifecycle-evidence.mjs';

test('independent failure expectations distinguish input, auth, rejected and unknown without suffix inference', () => {
  assert.equal(expectedCliExit('FORM_NEED_YES'), 2);
  assert.equal(expectedCliExit('AUTH_REQUIRED'), 3);
  assert.equal(expectedCliExit('RESOURCE_NOT_FOUND'), 4);
  assert.equal(expectedCliExit('SUBMIT_FAILED'), 5);
  assert.equal(expectedCliExit('SUBMIT_RESULT_UNKNOWN'), 6);
  assert.equal(expectedCliExit('REMOTE_OPERATION_LOCAL_SYNC_PENDING'), 7);
  assert.equal(expectedCliExit('FORM_CANCELLED'), 8);
  assert.deepEqual(expectedCliError('SUBMIT_RESULT_UNKNOWN', '先核原提交'), {
    code: 'SUBMIT_RESULT_UNKNOWN',
    message: '先核原提交',
    category: 'result_unknown',
    outcome: 'unknown',
  });
  for (const code of ['ATTR_SYSTEM_UNKNOWN', 'UNREGISTERED_RESULT_UNKNOWN']) {
    assert.equal(expectedCliExit(code), 1);
    assert.deepEqual(expectedCliError(code, '保留说明'), {
      code,
      message: '保留说明',
      category: 'other',
      outcome: 'error',
    });
  }
  assert.equal(expectedCliExit('PLATFORM_HTTP_NOT_FOUND'), 1);
  assert.deepEqual(expectedCliError('PLATFORM_HTTP_NOT_FOUND', '接口不存在'), {
    code: 'PLATFORM_HTTP_NOT_FOUND',
    message: '接口不存在',
    category: 'other',
    outcome: 'error',
  });
});

test('resource evidence model keeps exact input classification instead of the obsolete exit1/two-field error', () => {
  const expected = managementExpected('online-no-yes');
  assert.equal(expected.result.status, 2);
  assert.deepEqual(JSON.parse(expected.result.stdout), {
    code: 'FORM_NEED_YES',
    message: '请加 --yes 确认预览',
    category: 'input',
    outcome: 'error',
  });
  assert.equal(
    expected.requests.some((request) => request.method === 'PUT'),
    false,
  );
  assert.deepEqual(expected.after, expected.before);
});

test('parameter auth-binding evidence expects auth3 and the four-field public error', () => {
  const leaf = commandParameterCases.find((item) => item.id === 'COMMAND.PARAMETER.AUTH_KEY_ENV_MISMATCH');
  assert.equal(leaf.expected.exitCode, 3);
  assert.deepEqual(leaf.expected.errorJson, {
    code: 'AUTH_INVALID',
    message: '凭据选择器损坏：{selector}',
    category: 'auth',
    outcome: 'error',
  });
});

test('resource checker rejects altered message, code, category or exit independently', (t) => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-failure-contract-')));
  t.after(() => {
    assert.equal(path.dirname(root), realpathSync(tmpdir()));
    assert.ok(path.basename(root).startsWith('freelog-failure-contract-'));
    rmSync(root, { recursive: true });
  });
  const original = resourceManagementMatrixObservationFixture(root);
  assert.equal(evaluateResourceManagementMatrix(original).status, 'PASS');
  for (const field of ['message', 'code', 'category', 'exit']) {
    const changed = structuredClone(original);
    const scene = changed.scenarios.find((value) => value.name === 'online-no-yes');
    if (field === 'exit') scene.result.status = 1;
    else {
      const value = JSON.parse(scene.result.stdout);
      value[field] = field === 'category' ? 'other' : 'synthetic-altered-value';
      scene.result.stdout = `${JSON.stringify(value)}\n`;
    }
    assert.equal(evaluateResourceManagementMatrix(changed).status, 'FAIL', `Altered ${field} must be rejected.`);
  }
});

test('version absence permits only the fixed not-found action and never arbitrary exit4', () => {
  const original = versionFixture('theme');
  original.actions.push({
    label: '手改稿：自定义属性名称重复 核验线上无版本',
    argv: ['version', 'show', '--env', 'dev'],
    expectedExit: 4,
    process: { exitCode: 4, signal: null, error: null, timedOut: false },
    stdout: '',
    stderr: '线上还没有版本，请先 create-version\n',
  });
  assert.equal(evaluateVersionLifecycle('theme', original).status, 'PASS');
  for (const field of ['label', 'argv', 'message', 'exit']) {
    const changed = structuredClone(original);
    const action = changed.actions.at(-1);
    if (field === 'label') action.label = 'unapproved action';
    if (field === 'argv') action.argv[0] = 'create-version';
    if (field === 'message') action.stderr = 'different failure\n';
    if (field === 'exit') action.expectedExit = action.process.exitCode = 1;
    assert.equal(evaluateVersionLifecycle('theme', changed).status, 'FAIL', `Altered ${field} must be rejected.`);
  }
});

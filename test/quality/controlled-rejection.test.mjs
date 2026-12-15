import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesControlledRejection } from '../acceptance/controlled-rejection.mjs';
const result = () => ({
  status: 1,
  signal: null,
  error: undefined,
  stdout: '{"code":"DEP_RANGE","message":"可变化的用户提示"}\n',
  stderr: '',
});
test('accepts only the exact machine code with a complete controlled error envelope', () => {
  assert.equal(matchesControlledRejection(result(), 'DEP_RANGE'), true);
  const changed = result();
  changed.stdout = '{"code":"DEP_RANGE","message":"Another explanation"}\n';
  assert.equal(matchesControlledRejection(changed, 'DEP_RANGE'), true);
});
test('success, wrong code, signal, timeout, raw stderr and malformed/extra JSON cannot masquerade as rejection', () => {
  for (const change of [
    (r) => (r.status = 0),
    (r) => (r.status = null),
    (r) => (r.signal = 'SIGTERM'),
    (r) => (r.error = { code: 'ETIMEDOUT' }),
    (r) => (r.timedOut = true),
    (r) => (r.stderr = 'raw error'),
    (r) => (r.stdout = 'human text'),
    (r) => (r.stdout = 'null'),
    (r) => (r.stdout = '[]'),
    (r) => (r.stdout = '{"code":"OTHER","message":"x"}'),
    (r) => (r.stdout = '{"code":"DEP_RANGE","message":""}'),
    (r) => (r.stdout = '{"code":"DEP_RANGE","message":"x","stack":"x"}'),
    (r) => (r.stdout += '{}'),
  ]) {
    const r = result();
    change(r);
    assert.equal(matchesControlledRejection(r, 'DEP_RANGE'), false);
  }
});

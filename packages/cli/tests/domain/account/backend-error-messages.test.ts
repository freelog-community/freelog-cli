/** UE05：后端明确拒绝不能被固定登录提示吞掉；无真实登录、短信或宿主凭据。 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loginAccount } from '../../../src/domain/account/login';
import { verifyCodeLoginName } from '../../../src/domain/account/codeLoginName';
import { codeLoginRejectionMessage } from '../../../src/domain/account/codeLoginMessages';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { workspaceAuthPath } from '../../../src/local/auth';

let cwd: string;
const invalidSuccessMarkers = [
  ['缺两个成功标记', {}],
  ['缺errCode', { ret: 0 }],
  ['缺ret', { errCode: 0 }],
  ['别名冲突', { ret: 0, errCode: 0, errcode: 2 }],
] as const;
beforeEach(() => {
  cwd = mkdtempSync(path.join(os.tmpdir(), 'freelog-login-backend-error-'));
  applyCliEnv({ flag: 'test' });
});
afterEach(() => {
  vi.restoreAllMocks();
  resetEnvForTests();
  rmSync(cwd, { recursive: true, force: true });
});

it('密码登录失败信封显示后端原因，失败不保存凭据', async () => {
  const loginApi = vi.fn(async () => ({ ret: 0, errCode: 2, msg: '账号已被冻结，请联系平台', data: null }));
  await expect(
    loginAccount({ cwd, loginName: 'synthetic-user', password: 'secret-test-only', loginApi }),
  ).rejects.toMatchObject({
    code: 'LOGIN_FAILED',
    message: '账号已被冻结，请联系平台',
  });
  expect(loginApi).toHaveBeenCalledOnce();
  expect(existsSync(workspaceAuthPath(cwd))).toBe(false);
});

it('密码登录HTTP403也展示安全的后端原因，不消费伪成功凭据', async () => {
  const request = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(
      JSON.stringify({
        ret: 0,
        errCode: 2,
        msg: '账号登录已被暂时限制',
        data: { userId: 42, username: 'wrong', token: 'not-to-store' },
      }),
      { status: 403, headers: { 'content-type': 'application/json' } },
    ),
  );
  await expect(loginAccount({ cwd, loginName: 'synthetic-user', password: 'secret-test-only' })).rejects.toMatchObject({
    code: 'LOGIN_FAILED',
    message: '账号登录已被暂时限制',
  });
  expect(request).toHaveBeenCalledOnce();
  expect(existsSync(workspaceAuthPath(cwd))).toBe(false);
});

it('验证码账号前查的业务拒绝保留msg，不误报未注册', async () => {
  const lookup = vi.fn(async () => ({ ret: 0, errCode: 2, msg: '账号查询暂时不可用，请联系平台', data: null }));
  await expect(verifyCodeLoginName('synthetic-user', lookup)).rejects.toMatchObject({
    code: 'LOGIN_ACCOUNT_LOOKUP_FAILED',
    message: '账号查询暂时不可用，请联系平台',
  });
  expect(lookup).toHaveBeenCalledOnce();
});

it('安全英文业务原因保留，不因缺中文翻译而掩盖后端原因', () => {
  expect(
    codeLoginRejectionMessage(
      { ret: 0, errCode: 2, msg: 'Account access is temporarily restricted', data: null },
      'synthetic-user',
      ['123456'],
    ),
  ).toBe('Account access is temporarily restricted');
});

it('密码登录失败不得回显本次提交的密码', async () => {
  const secret = 'secret-test-only';
  let message = '';
  try {
    await loginAccount({
      cwd,
      loginName: 'synthetic-user',
      password: secret,
      loginApi: async () => ({ ret: 0, errCode: 2, msg: `登录失败：${secret}`, data: null }),
    });
  } catch (error) {
    message = error instanceof Error ? error.message : '';
  }
  expect(message).not.toContain(secret);
  expect(existsSync(workspaceAuthPath(cwd))).toBe(false);
});

it.each(invalidSuccessMarkers)('UE01：实际密码fetch响应%s，即使带完整凭据也不得登录', async (_label, markers) => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(
      JSON.stringify({ ...markers, data: { userId: 42, username: 'synthetic-user', token: 'synthetic-test-only' } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ),
  );
  const result = await loginAccount({ cwd, loginName: 'synthetic-user', password: 'secret-test-only' }).then(
    () => ({ accepted: true, code: undefined }),
    (error: { code?: string }) => ({ accepted: false, code: error.code }),
  );
  expect(result).toEqual({ accepted: false, code: 'LOGIN_FAILED' });
  expect(existsSync(workspaceAuthPath(cwd))).toBe(false);
});

it('UE01：实际密码fetch的SDK既有小写errcode成功信封仍可登录', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(
      JSON.stringify({
        ret: 0,
        errcode: 0,
        data: { userId: 42, username: 'synthetic-user', token: 'synthetic-test-only' },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ),
  );
  const result = await loginAccount({ cwd, loginName: 'synthetic-user', password: 'secret-test-only' });
  expect(result.userId).toBe(42);
  expect(existsSync(workspaceAuthPath(cwd))).toBe(true);
});

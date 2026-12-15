import {
  AUTH_MODULE_PROTOCOL,
  AuthCommandError,
  registerAuthCommands,
  type AuthCommandHost,
  type AuthFailureCategory,
} from '@freelog-cli/auth-cli';
import { Command } from 'commander';
import { expect, it, vi } from 'vitest';

it('v5拒绝v4宿主，在任何注册或运行时调用之前失败', () => {
  const register = vi.fn();
  const runtime = vi.fn();
  const host: AuthCommandHost = {
    protocolVersion: AUTH_MODULE_PROTOCOL,
    register,
    runtime,
    options: () => ({}),
    output: vi.fn(),
  };
  expect(() => registerAuthCommands({ ...host, protocolVersion: 4 } as unknown as AuthCommandHost)).toThrowError(
    expect.objectContaining({ code: 'AUTH_HOST_PROTOCOL_UNSUPPORTED', category: 'other' }),
  );
  expect(register).not.toHaveBeenCalled();
  expect(runtime).not.toHaveBeenCalled();
  registerAuthCommands(host);
  expect(register).toHaveBeenCalledExactlyOnceWith(['exhibit'], expect.any(Command));
  expect(runtime).not.toHaveBeenCalled();
});

it('公开错误显式保存封闭类别，类型检查拒绝旧双参数和任意类别', () => {
  const category: AuthFailureCategory = 'input';
  expect(new AuthCommandError('安全消息', 'FUTURE_CODE', { category })).toMatchObject({
    code: 'FUTURE_CODE',
    message: '安全消息',
    category: 'input',
  });
  // 只由typecheck验证公开接口，不在运行时调用非法签名。
  const invalidSignatures = () => {
    // @ts-expect-error v4要求显式类别，不能回退旧双参数。
    new AuthCommandError('安全消息', 'LEGACY_CODE');
    // @ts-expect-error 分类只能取封闭协议值。
    new AuthCommandError('安全消息', 'BAD_CATEGORY', { category: 'custom' });
  };
  void invalidSignatures;
});

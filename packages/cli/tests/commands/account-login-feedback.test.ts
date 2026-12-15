import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { input, password } from '@inquirer/prompts';
import { createLoginCommand } from '../../src/commands/account/login';
import { loginAccount } from '../../src/domain/account/login';
import { assertLoginTargetAvailable } from '../../src/domain/account/loginCredentials';
import { applyCliEnv, resetEnvForTests } from '../../src/domain/env';

vi.mock('@inquirer/prompts', () => ({ input: vi.fn(), password: vi.fn() }));
vi.mock('../../src/platform/os/interactive-terminal.mjs', () => ({
  withTerminalInput: (question: (input: undefined) => unknown) => question(undefined),
}));
vi.mock('../../src/domain/account/login', () => ({ loginAccount: vi.fn() }));
vi.mock('../../src/domain/account/loginByCode', () => ({ loginByCodeAccount: vi.fn() }));
vi.mock('../../src/adapters/accountLogin', () => ({ createCodeLoginInteraction: vi.fn() }));
vi.mock('../../src/domain/account/loginCredentials', () => ({ assertLoginTargetAvailable: vi.fn() }));

describe('登录输入反馈：星号及中文等待，脚本不混进度', () => {
  const originalTty = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');

  beforeEach(() => {
    applyCliEnv({ flag: 'dev' });
    Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });
    vi.mocked(input).mockResolvedValue('synthetic-user');
    vi.mocked(password).mockResolvedValue('synthetic-password');
    vi.mocked(loginAccount).mockResolvedValue({
      env: 'dev',
      userId: 7,
      loginName: 'synthetic-user',
      token: 'synthetic-token',
    });
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    if (originalTty) Object.defineProperty(process.stdin, 'isTTY', originalTty);
    else Reflect.deleteProperty(process.stdin, 'isTTY');
    vi.restoreAllMocks();
    vi.clearAllMocks();
    resetEnvForTests();
  });

  it('密码采用组件星号，中文说明回车，成功前有环境等待且不显示明文', async () => {
    await createLoginCommand().parseAsync(['--env', 'dev'], { from: 'user' });
    expect(password).toHaveBeenCalledWith(
      expect.objectContaining({ mask: '*', message: expect.stringContaining('Enter') }),
    );
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('正在登录 dev'));
    expect(console.log).toHaveBeenCalledWith('登录成功：synthetic-user');
    expect(JSON.stringify(vi.mocked(console.log).mock.calls)).not.toContain('synthetic-password');
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('synthetic-password');
  });

  it('JSON不输出等待进度', async () => {
    await createLoginCommand().parseAsync(['--json', '--env', 'dev'], { from: 'user' });
    expect(console.error).not.toHaveBeenCalled();
  });

  it('stdin脚本不进入密码问句或输出等待进度', async () => {
    await createLoginCommand().parseAsync(
      ['--login-name', 'synthetic-user', '--password-stdin', '--yes', '--env', 'dev'],
      { from: 'user' },
    );
    expect(password).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
    expect(loginAccount).toHaveBeenCalledWith(expect.objectContaining({ passwordStdin: true, yes: true }));
  });

  it('认证失败不输出成功', async () => {
    vi.mocked(loginAccount).mockRejectedValueOnce(new Error('synthetic-failure'));
    await expect(createLoginCommand().parseAsync(['--env', 'dev'], { from: 'user' })).rejects.toThrow(
      'synthetic-failure',
    );
    expect(console.log).not.toHaveBeenCalled();
  });

  it.each([input, password])('取消问句时使用统一取消结果且不认证', async (prompt) => {
    vi.mocked(prompt).mockRejectedValueOnce(Object.assign(new Error('synthetic-ctrl-c'), { name: 'ExitPromptError' }));

    await expect(createLoginCommand().parseAsync(['--env', 'dev'], { from: 'user' })).rejects.toMatchObject({
      code: 'CANCELLED',
    });
    expect(loginAccount).not.toHaveBeenCalled();
    expect(console.log).not.toHaveBeenCalled();
  });

  it('已有目标在密码问答前拒绝，不提示输入也不调用认证', async () => {
    vi.mocked(assertLoginTargetAvailable).mockImplementationOnce(() => {
      throw new Error('synthetic-existing-target');
    });
    await expect(createLoginCommand().parseAsync(['--env', 'dev'], { from: 'user' })).rejects.toThrow(
      'synthetic-existing-target',
    );
    expect(input).not.toHaveBeenCalled();
    expect(password).not.toHaveBeenCalled();
    expect(loginAccount).not.toHaveBeenCalled();
  });
});

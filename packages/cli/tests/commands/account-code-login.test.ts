/** LOGIN-C01/C05: 参数门禁、问答前身份检查及失败清理必须在命令入口真实生效。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { input, password } from '@inquirer/prompts';
import { createLoginCommand } from '../../src/commands/account/login';
import { createCodeLoginInteraction } from '../../src/adapters/accountLogin';
import { loginAccount } from '../../src/domain/account/login';
import { loginByCodeAccount } from '../../src/domain/account/loginByCode';
import { assertLoginTargetAvailable } from '../../src/domain/account/loginCredentials';
import { applyCliEnv, resetEnvForTests } from '../../src/domain/env';

vi.mock('@inquirer/prompts', () => ({ input: vi.fn(), password: vi.fn() }));
vi.mock('../../src/platform/os/interactive-terminal.mjs', () => ({
  withTerminalInput: (question: (input: undefined) => unknown) => question(undefined),
}));
vi.mock('../../src/adapters/accountLogin', () => ({ createCodeLoginInteraction: vi.fn() }));
vi.mock('../../src/domain/account/login', () => ({ loginAccount: vi.fn() }));
vi.mock('../../src/domain/account/loginByCode', () => ({ loginByCodeAccount: vi.fn() }));
vi.mock('../../src/domain/account/loginCredentials', () => ({ assertLoginTargetAvailable: vi.fn() }));

describe('手机验证码登录命令', () => {
  const originalTty = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
  const originalOutputTty = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
  const interaction = { showCaptcha: vi.fn(), readCaptcha: vi.fn(), readCode: vi.fn() };
  const dispose = vi.fn(async () => undefined);
  beforeEach(() => {
    applyCliEnv({ flag: 'dev' });
    Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });
    Object.defineProperty(process.stdout, 'isTTY', { value: true, configurable: true });
    vi.mocked(input).mockResolvedValue('synthetic-account');
    vi.mocked(createCodeLoginInteraction).mockReturnValue({ interaction, dispose });
    vi.mocked(loginByCodeAccount).mockResolvedValue({
      env: 'dev',
      userId: 7,
      loginName: 'synthetic-user',
      token: 'synthetic-secret',
    });
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    if (originalTty) Object.defineProperty(process.stdin, 'isTTY', originalTty);
    else Reflect.deleteProperty(process.stdin, 'isTTY');
    if (originalOutputTty) Object.defineProperty(process.stdout, 'isTTY', originalOutputTty);
    else Reflect.deleteProperty(process.stdout, 'isTTY');
    vi.restoreAllMocks();
    vi.clearAllMocks();
    resetEnvForTests();
  });

  it('显式code使用验证码域及独立交互，成功只回显账号且清理临时展示', async () => {
    await createLoginCommand().parseAsync(['--method', 'code', '--login-name', 'synthetic-account', '--env', 'dev'], {
      from: 'user',
    });
    expect(loginByCodeAccount).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        loginName: 'synthetic-account',
        interaction,
      }),
    );
    expect(assertLoginTargetAvailable).toHaveBeenCalledTimes(1);
    expect(vi.mocked(loginByCodeAccount).mock.calls[0]?.[0].readLoginNameAgain).toBeUndefined();
    expect(input).not.toHaveBeenCalled();
    expect(password).not.toHaveBeenCalled();
    expect(loginAccount).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(createCodeLoginInteraction).toHaveBeenCalledExactlyOnceWith({ openCaptcha: false });
    expect(console.log).toHaveBeenCalledExactlyOnceWith('登录成功：synthetic-user');
    expect(JSON.stringify(vi.mocked(console.log).mock.calls)).not.toContain('synthetic-secret');
  });

  it('显式open-captcha只把打开选择交给验证码适配器', async () => {
    await createLoginCommand().parseAsync(['--method', 'code', '--open-captcha', '--env', 'dev'], { from: 'user' });
    expect(createCodeLoginInteraction).toHaveBeenCalledExactlyOnceWith({ openCaptcha: true });
    expect(loginByCodeAccount).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('密码模式拒绝open-captcha，不问密码、不打开图、不请求认证', async () => {
    await expect(
      createLoginCommand().parseAsync(['--open-captcha', '--env', 'dev'], { from: 'user' }),
    ).rejects.toMatchObject({
      code: 'LOGIN_CAPTCHA_METHOD_REQUIRED',
    });
    expect(input).not.toHaveBeenCalled();
    expect(password).not.toHaveBeenCalled();
    expect(createCodeLoginInteraction).not.toHaveBeenCalled();
    expect(loginAccount).not.toHaveBeenCalled();
    expect(loginByCodeAccount).not.toHaveBeenCalled();
  });

  it.each(['--yes', '--json', '--password-stdin'])('%s与code冲突且无任何问答、认证或图片副作用', async (flag) => {
    await expect(
      createLoginCommand().parseAsync(['--method', 'code', flag, '--env', 'dev'], { from: 'user' }),
    ).rejects.toMatchObject({ code: 'LOGIN_CODE_INTERACTIVE_REQUIRED' });
    expect(input).not.toHaveBeenCalled();
    expect(password).not.toHaveBeenCalled();
    expect(createCodeLoginInteraction).not.toHaveBeenCalled();
    expect(loginByCodeAccount).not.toHaveBeenCalled();
    expect(loginAccount).not.toHaveBeenCalled();
  });

  it('非TTY在取图/发码前拒绝', async () => {
    Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
    await expect(
      createLoginCommand().parseAsync(['--method', 'code', '--env', 'dev'], { from: 'user' }),
    ).rejects.toMatchObject({ code: 'LOGIN_CODE_INTERACTIVE_REQUIRED' });
    expect(createCodeLoginInteraction).not.toHaveBeenCalled();
    expect(loginByCodeAccount).not.toHaveBeenCalled();
  });

  it('stdout被重定向时同样在问答/图片/认证前拒绝，不触及目标', async () => {
    Object.defineProperty(process.stdout, 'isTTY', { value: false, configurable: true });
    await expect(
      createLoginCommand().parseAsync(['--method', 'code', '--env', 'dev'], { from: 'user' }),
    ).rejects.toMatchObject({ code: 'LOGIN_CODE_INTERACTIVE_REQUIRED' });
    expect(input).not.toHaveBeenCalled();
    expect(password).not.toHaveBeenCalled();
    expect(createCodeLoginInteraction).not.toHaveBeenCalled();
    expect(loginByCodeAccount).not.toHaveBeenCalled();
    expect(loginAccount).not.toHaveBeenCalled();
    expect(assertLoginTargetAvailable).not.toHaveBeenCalled();
  });

  it('未知method由Commander拒绝，不创建问答适配器', async () => {
    const command = createLoginCommand()
      .exitOverride()
      .configureOutput({ writeErr: () => undefined });
    await expect(command.parseAsync(['--method', 'wechat', '--env', 'dev'], { from: 'user' })).rejects.toMatchObject({
      code: 'commander.invalidArgument',
    });
    expect(createCodeLoginInteraction).not.toHaveBeenCalled();
    expect(loginByCodeAccount).not.toHaveBeenCalled();
  });

  it('已有目标拒绝在任何问答及图片之前', async () => {
    vi.mocked(assertLoginTargetAvailable).mockImplementationOnce(() => {
      throw new Error('existing-target');
    });
    await expect(
      createLoginCommand().parseAsync(['--method', 'code', '--env', 'dev'], { from: 'user' }),
    ).rejects.toThrow('existing-target');
    expect(input).not.toHaveBeenCalled();
    expect(createCodeLoginInteraction).not.toHaveBeenCalled();
    expect(loginByCodeAccount).not.toHaveBeenCalled();
  });

  it('省略账号时在target核验之后询问，失败仍清理且不显示成功', async () => {
    vi.mocked(loginByCodeAccount).mockRejectedValueOnce(new Error('synthetic-failure'));
    await expect(
      createLoginCommand().parseAsync(['--method', 'code', '--global', '--env', 'dev'], { from: 'user' }),
    ).rejects.toThrow('synthetic-failure');
    expect(assertLoginTargetAvailable).toHaveBeenCalledWith(expect.objectContaining({ global: true }));
    expect(input).toHaveBeenCalledTimes(1);
    expect(vi.mocked(assertLoginTargetAvailable).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(input).mock.invocationCallOrder[0],
    );
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(console.log).not.toHaveBeenCalled();
  });

  it('省略账号时，领域要求重输会在当前命令再次显示登录名问句', async () => {
    vi.mocked(input).mockResolvedValueOnce('13046546').mockResolvedValueOnce('synthetic-correct');
    vi.mocked(loginByCodeAccount).mockImplementationOnce(async (target) => {
      expect(target.loginName).toBe('13046546');
      expect(await target.readLoginNameAgain?.()).toBe('synthetic-correct');
      return { env: 'dev', userId: 7, loginName: 'synthetic-correct', token: 'synthetic-secret' };
    });
    await createLoginCommand().parseAsync(['--method', 'code', '--open-captcha', '--env', 'dev'], { from: 'user' });
    expect(input).toHaveBeenCalledTimes(2);
    expect(createCodeLoginInteraction).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
  });
});

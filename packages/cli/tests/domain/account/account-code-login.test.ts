import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loginByCodeAccount } from '../../../src/domain/account/loginByCode';
import { reportCliError } from '../../../src/core/errors';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { globalAuthPath, setCredentialStoreForTests, workspaceAuthPath } from '../../../src/local/auth';
import type { CodeLoginSession } from '../../../src/platform/api';

// Console b55b9521 proves strict captcha success and true/object send envelopes.
// Login credentials use the existing password contract; real SMS remains separate acceptance.
describe('验证码登录编排与持久化边界', () => {
  let root: string;
  let cwd: string;
  let homeDir: string;
  let values: Map<string, string>;
  let set: ReturnType<typeof vi.fn>;
  const calls: string[] = [];
  const interaction = {
    showCaptcha: vi.fn(async (_svg: string) => {
      calls.push('show');
    }),
    readCaptcha: vi.fn(async () => {
      calls.push('captcha');
      return ' Ａb３d ';
    }),
    readCode: vi.fn(async (_address?: string) => {
      calls.push('code');
      return '123456';
    }),
  };
  const session = {
    lookupUser: vi.fn(async (_params: { username?: string; mobile?: string; email?: string }): Promise<unknown> => {
      calls.push('lookup');
      return { ret: 0, errCode: 0, data: { userId: 42, username: 'synthetic-user' } };
    }),
    getImageCaptcha: vi.fn(async () => {
      calls.push('get');
      return '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
    }),
    verifyImageCaptcha: vi.fn(async (_captcha: string): Promise<unknown> => {
      calls.push('verify');
      return { ret: 0, errCode: 0, data: true };
    }),
    sendCode: vi.fn(async (_name: string, _captcha: string): Promise<unknown> => {
      calls.push('send');
      return { ret: 0, errCode: 0, data: { result: true, address: '138****0000' } };
    }),
    // Real transport exposes unknown envelopes: both success and rejection must be representable by this stub.
    login: vi.fn(async (_name: string, _code: string): ReturnType<CodeLoginSession['login']> => {
      calls.push('login');
      return {
        envelope: { ret: 0, errCode: 0, data: { userId: 42, username: 'synthetic-user', token: 'synthetic-token' } },
        cookie: 'authInfo=synthetic-cookie; uid=42',
      };
    }),
    close: vi.fn(() => {
      calls.push('close');
    }),
  };
  const sessionFactory = vi.fn(() => session);
  const input = () => ({ cwd, homeDir, loginName: ' synthetic-account ', interaction, sessionFactory });
  function noWrites() {
    expect(set).not.toHaveBeenCalled();
    expect(values.size).toBe(0);
    expect(existsSync(workspaceAuthPath(cwd))).toBe(false);
    expect(existsSync(globalAuthPath(homeDir))).toBe(false);
  }
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'freelog-code-login-'));
    cwd = path.join(root, 'work');
    homeDir = path.join(root, 'home');
    mkdirSync(cwd);
    mkdirSync(homeDir);
    values = new Map();
    set = vi.fn((key: string, value: string) => {
      values.set(key, value);
    });
    setCredentialStoreForTests({ get: (key) => values.get(key), set, delete: () => false });
    applyCliEnv({ flag: 'dev' });
    vi.clearAllMocks();
    session.lookupUser.mockReset().mockImplementation(async () => {
      calls.push('lookup');
      return { ret: 0, errCode: 0, data: { userId: 42, username: 'synthetic-user' } };
    });
    calls.length = 0;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    setCredentialStoreForTests();
    resetEnvForTests();
    rmSync(root, { recursive: true, force: true });
  });

  it('SMS06：不存在的十位数字账号按手机号格式错误拒绝，取图/发码前停止', async () => {
    session.lookupUser.mockResolvedValueOnce({ ret: 0, errCode: 0, data: null });
    await expect(loginByCodeAccount({ ...input(), loginName: '1551234567' })).rejects.toMatchObject({
      code: 'LOGIN_PHONE_INVALID',
      message: '手机号格式不正确',
    });
    expect(session.lookupUser).toHaveBeenCalledExactlyOnceWith({ username: '1551234567' });
    expect(session.getImageCaptcha).not.toHaveBeenCalled();
    expect(session.sendCode).not.toHaveBeenCalled();
    expect(session.login).not.toHaveBeenCalled();
    expect(interaction.showCaptcha).not.toHaveBeenCalled();
    expect(session.close).toHaveBeenCalledOnce();
    noWrites();
  });

  it('SMS07：合法但未注册的手机号在取图/发码前明确提示账号不存在', async () => {
    session.lookupUser.mockResolvedValueOnce({ ret: 0, errCode: 0, data: null });
    await expect(loginByCodeAccount({ ...input(), loginName: '13800000000' })).rejects.toMatchObject({
      code: 'LOGIN_ACCOUNT_NOT_FOUND',
      message: expect.stringContaining('账号'),
    });
    expect(session.lookupUser).toHaveBeenCalledExactlyOnceWith({ mobile: '13800000000' });
    expect(session.getImageCaptcha).not.toHaveBeenCalled();
    expect(session.sendCode).not.toHaveBeenCalled();
    expect(session.login).not.toHaveBeenCalled();
    expect(session.close).toHaveBeenCalledOnce();
    noWrites();
  });

  it('交互手机号格式错后只用修正的登录名取图和发码', async () => {
    session.lookupUser.mockResolvedValueOnce({ ret: 0, errCode: 0, data: null });
    const reportRetry = vi.fn();
    const readLoginNameAgain = vi.fn(async () => {
      expect(session.getImageCaptcha).not.toHaveBeenCalled();
      expect(session.sendCode).not.toHaveBeenCalled();
      noWrites();
      return ' synthetic-account ';
    });
    await expect(
      loginByCodeAccount({
        ...input(),
        loginName: '13046546',
        readLoginNameAgain,
        interaction: { ...interaction, reportRetry },
      }),
    ).resolves.toMatchObject({ userId: 42 });
    expect(reportRetry).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('手机号格式不正确'));
    expect(session.lookupUser.mock.calls).toEqual([[{ username: '13046546' }], [{ username: 'synthetic-account' }]]);
    expect(sessionFactory).toHaveBeenCalledOnce();
    expect(session.getImageCaptcha).toHaveBeenCalledOnce();
    expect(session.sendCode).toHaveBeenCalledExactlyOnceWith('synthetic-account', 'Ab3d');
    expect(session.login).toHaveBeenCalledExactlyOnceWith('synthetic-account', '123456');
    expect(set).toHaveBeenCalledOnce();
  });

  it('同条交互登录命令第三次名字仍无效则退出，三种可更正错误共用次数', async () => {
    session.lookupUser.mockResolvedValue({ ret: 0, errCode: 0, data: null });
    const readLoginNameAgain = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce('bad@@mail.invalid')
      .mockResolvedValueOnce('13046546');
    const reportRetry = vi.fn();
    await expect(
      loginByCodeAccount({
        ...input(),
        loginName: 'missing-user',
        readLoginNameAgain,
        interaction: { ...interaction, reportRetry },
      }),
    ).rejects.toMatchObject({ code: 'LOGIN_PHONE_INVALID' });
    expect(readLoginNameAgain).toHaveBeenCalledTimes(2);
    expect(reportRetry).toHaveBeenCalledTimes(2);
    expect(session.lookupUser.mock.calls).toEqual([[{ username: 'missing-user' }], [{ username: '13046546' }]]);
    expect(session.getImageCaptcha).not.toHaveBeenCalled();
    expect(session.sendCode).not.toHaveBeenCalled();
    expect(session.close).toHaveBeenCalledOnce();
    noWrites();
  });

  it('登录名查询异常直接结束，保留原因和会话清理', async () => {
    session.lookupUser.mockRejectedValueOnce(new Error('synthetic-network-error'));
    const readLoginNameAgain = vi.fn(async () => 'new-account');
    await expect(loginByCodeAccount({ ...input(), readLoginNameAgain })).rejects.toMatchObject({
      code: 'LOGIN_ACCOUNT_LOOKUP_FAILED',
    });
    expect(readLoginNameAgain).not.toHaveBeenCalled();
    expect(session.getImageCaptcha).not.toHaveBeenCalled();
    expect(session.sendCode).not.toHaveBeenCalled();
    expect(session.close).toHaveBeenCalledOnce();
    noWrites();
  });

  it('重新输入登录名时取消直接结束并释放匿名会话', async () => {
    session.lookupUser.mockResolvedValueOnce({ ret: 0, errCode: 0, data: null });
    const cancellation = new Error('synthetic-cancel');
    const readLoginNameAgain = vi.fn<() => Promise<string>>().mockRejectedValueOnce(cancellation);
    await expect(loginByCodeAccount({ ...input(), loginName: '13046546', readLoginNameAgain })).rejects.toBe(
      cancellation,
    );
    expect(session.lookupUser).toHaveBeenCalledOnce();
    expect(session.getImageCaptcha).not.toHaveBeenCalled();
    expect(session.sendCode).not.toHaveBeenCalled();
    expect(session.close).toHaveBeenCalledOnce();
    noWrites();
  });

  it('重新输入期间环境变更时，在查询新账号之前停止', async () => {
    session.lookupUser.mockResolvedValueOnce({ ret: 0, errCode: 0, data: null });
    const readLoginNameAgain = vi.fn(async () => {
      applyCliEnv({ flag: 'test' });
      return 'new-account';
    });
    await expect(loginByCodeAccount({ ...input(), loginName: '13046546', readLoginNameAgain })).rejects.toMatchObject({
      code: 'LOGIN_ENV_CHANGED',
    });
    expect(session.lookupUser).toHaveBeenCalledOnce();
    expect(session.getImageCaptcha).not.toHaveBeenCalled();
    expect(session.sendCode).not.toHaveBeenCalled();
    expect(session.close).toHaveBeenCalledOnce();
    noWrites();
  });

  it('真实存在的纯数字用户名仍可完成验证码登录，不被手机号正则误挡', async () => {
    await expect(loginByCodeAccount({ ...input(), loginName: '1234567890' })).resolves.toMatchObject({ userId: 42 });
    expect(session.lookupUser).toHaveBeenCalledExactlyOnceWith({ username: '1234567890' });
    expect(session.sendCode).toHaveBeenCalledExactlyOnceWith('1234567890', 'Ab3d');
  });

  it.each([
    { name: '13800000000', query: { mobile: '13800000000' } },
    { name: 'reader@example.invalid', query: { email: 'reader@example.invalid' } },
  ])('已注册的手机号/邮箱按正确字段查询后继续原链路：$name', async ({ name, query }) => {
    await expect(loginByCodeAccount({ ...input(), loginName: name })).resolves.toMatchObject({ userId: 42 });
    expect(session.lookupUser).toHaveBeenCalledExactlyOnceWith(query);
    expect(session.sendCode).toHaveBeenCalledExactlyOnceWith(name, 'Ab3d');
  });

  it('错误邮箱格式直接拒绝，不查询账号、不取图、不发码', async () => {
    await expect(loginByCodeAccount({ ...input(), loginName: 'bad@@example.invalid' })).rejects.toMatchObject({
      code: 'LOGIN_EMAIL_INVALID',
      message: '无效的邮箱地址',
    });
    expect(session.lookupUser).not.toHaveBeenCalled();
    expect(session.getImageCaptcha).not.toHaveBeenCalled();
    expect(session.sendCode).not.toHaveBeenCalled();
    expect(session.close).toHaveBeenCalledOnce();
    noWrites();
  });

  it.each(['reader@example.invalid', 'nonexistent-account'])('未注册邮箱/用户名明确拒绝：%s', async (loginName) => {
    session.lookupUser.mockResolvedValueOnce({ ret: 0, errCode: 0, data: null });
    await expect(loginByCodeAccount({ ...input(), loginName })).rejects.toMatchObject({
      code: 'LOGIN_ACCOUNT_NOT_FOUND',
    });
    expect(session.getImageCaptcha).not.toHaveBeenCalled();
    expect(session.sendCode).not.toHaveBeenCalled();
    noWrites();
  });

  it.each([
    undefined,
    {},
    { ret: 0, errCode: 0 },
    { ret: 0, errCode: 0, data: {} },
    { ret: 0, errCode: 0, data: false },
    { ret: 0, errCode: 0, data: { userId: 0, username: 'example' } },
    { ret: 0, errCode: 0, data: { userId: '42', username: 'example' } },
    { ret: 0, errCode: 0, data: { userId: 42, username: '' } },
    { ret: 1, errCode: 1, data: null },
  ])('无法核实的账号查询不当作未注册，不继续验证码流程：%j', async (response) => {
    session.lookupUser.mockResolvedValueOnce(response);
    await expect(loginByCodeAccount(input())).rejects.toMatchObject({ code: 'LOGIN_ACCOUNT_LOOKUP_FAILED' });
    expect(session.getImageCaptcha).not.toHaveBeenCalled();
    expect(session.sendCode).not.toHaveBeenCalled();
    expect(session.login).not.toHaveBeenCalled();
    noWrites();
  });

  it('查询异常不暴露原始错误或误报未注册，且关闭会话', async () => {
    session.lookupUser.mockRejectedValueOnce(new Error('synthetic-token-cookie-diagnostic'));
    await expect(loginByCodeAccount(input())).rejects.toMatchObject({
      code: 'LOGIN_ACCOUNT_LOOKUP_FAILED',
      message: expect.not.stringContaining('synthetic-token'),
    });
    expect(session.getImageCaptcha).not.toHaveBeenCalled();
    expect(session.close).toHaveBeenCalledOnce();
    noWrites();
  });

  it('一次同会话顺序完成，验证码全角归一，秘密仅进系统库且默认不改全局', async () => {
    const auth = await loginByCodeAccount(input());
    expect(calls).toEqual(['lookup', 'get', 'show', 'captcha', 'verify', 'send', 'code', 'login', 'close']);
    expect(sessionFactory).toHaveBeenCalledTimes(1);
    expect(session.verifyImageCaptcha).toHaveBeenCalledExactlyOnceWith('Ab3d');
    expect(session.sendCode).toHaveBeenCalledExactlyOnceWith('synthetic-account', 'Ab3d');
    expect(session.login).toHaveBeenCalledExactlyOnceWith('synthetic-account', '123456');
    expect(interaction.readCode).toHaveBeenCalledExactlyOnceWith('138****0000');
    expect(auth).toEqual({
      env: 'dev',
      userId: 42,
      loginName: 'synthetic-user',
      token: 'synthetic-token',
      cookie: 'authInfo=synthetic-cookie; uid=42',
    });
    expect(JSON.parse(values.get('v1/dev/42')!)).toEqual({
      schemaVersion: 1,
      token: 'synthetic-token',
      cookie: 'authInfo=synthetic-cookie; uid=42',
    });
    const selector = readFileSync(workspaceAuthPath(cwd), 'utf8');
    for (const secret of ['synthetic-token', 'synthetic-cookie', '123456', 'Ab3d'])
      expect(selector).not.toContain(secret);
    expect(existsSync(globalAuthPath(homeDir))).toBe(false);
  });

  it('全局登录只写全局选择器', async () => {
    await loginByCodeAccount({ ...input(), global: true });
    expect(existsSync(globalAuthPath(homeDir))).toBe(true);
    expect(existsSync(workspaceAuthPath(cwd))).toBe(false);
  });

  it('已有目标在会话创建和问答前停止，原字节保留', async () => {
    mkdirSync(path.dirname(workspaceAuthPath(cwd)), { recursive: true });
    writeFileSync(workspaceAuthPath(cwd), 'original-selector');
    await expect(loginByCodeAccount(input())).rejects.toMatchObject({ code: 'LOGIN_AUTH_EXISTS' });
    expect(sessionFactory).not.toHaveBeenCalled();
    expect(interaction.showCaptcha).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
    expect(readFileSync(workspaceAuthPath(cwd), 'utf8')).toBe('original-selector');
  });

  it('手机号为空时不创建会话或读取验证码', async () => {
    await expect(loginByCodeAccount({ ...input(), loginName: '  ' })).rejects.toMatchObject({
      code: 'LOGIN_NAME_REQUIRED',
    });
    expect(sessionFactory).not.toHaveBeenCalled();
    noWrites();
  });

  it.each([
    null,
    { data: true },
    { ret: 0, errCode: 0, data: false },
    { ret: 0, errCode: 1, data: true },
    { ret: '0', errCode: 0, data: true },
  ])('图形校验不明确成功不发码：%j', async (envelope) => {
    session.verifyImageCaptcha.mockResolvedValueOnce(envelope);
    await expect(loginByCodeAccount(input())).rejects.toMatchObject({ code: 'LOGIN_CAPTCHA_INVALID' });
    expect(session.sendCode).not.toHaveBeenCalled();
    expect(interaction.readCode).not.toHaveBeenCalled();
    expect(session.close).toHaveBeenCalledTimes(1);
    noWrites();
  });

  it.each([
    null,
    { ret: 0, errCode: 0 },
    { ret: 0, errCode: 0, data: null },
    { ret: 0, errCode: 0, data: false },
    { ret: 0, errCode: 0, data: [] },
    { ret: 0, errCode: 1, data: true },
    { ret: 0, errCode: 0, data: { result: false } },
  ])('发码不明确成功时不收集/提交手机验证码：%j', async (envelope) => {
    session.sendCode.mockResolvedValueOnce(envelope);
    await expect(loginByCodeAccount(input())).rejects.toMatchObject({ code: 'LOGIN_CODE_SEND_FAILED' });
    expect(session.sendCode).toHaveBeenCalledTimes(1);
    expect(interaction.readCode).not.toHaveBeenCalled();
    expect(session.login).not.toHaveBeenCalled();
    expect(session.close).toHaveBeenCalledTimes(1);
    noWrites();
  });

  it('平台true发码成功但没脱敏地址时不以完整手机号兜底', async () => {
    session.sendCode.mockResolvedValueOnce({ ret: 0, errCode: 0, data: true });
    await loginByCodeAccount(input());
    expect(interaction.readCode).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  // 用户提供的真实失败信封：普通“密码登录”指引不是秘密值，必须保留原文与处理方法。
  it('账号未绑定联系方式时保留后端密码登录指引，不误导重试或继续问短信码', async () => {
    const message = '当前账号未绑定手机号或邮箱，请使用账号密码登录';
    session.sendCode.mockResolvedValueOnce({ ret: 0, errCode: 2, msg: message, data: null });
    const writeErr = vi.fn();
    const writeOut = vi.fn();
    let exitCode: number | undefined;
    const operation = loginByCodeAccount({ ...input(), loginName: 'zuoshisan' }).catch((error: unknown) => {
      exitCode = reportCliError(error, [], { writeErr, writeOut });
      throw error;
    });
    await expect(operation).rejects.toMatchObject({
      code: 'LOGIN_CODE_SEND_FAILED',
      message,
    });
    expect(exitCode).toBe(1);
    expect(writeErr).toHaveBeenCalledExactlyOnceWith(`${message}\n`);
    expect(writeOut).not.toHaveBeenCalled();
    expect(session.sendCode).toHaveBeenCalledTimes(1);
    expect(interaction.readCode).not.toHaveBeenCalled();
    expect(session.login).not.toHaveBeenCalled();
    expect(session.close).toHaveBeenCalledTimes(1);
    noWrites();
  });

  it.each(['请使用账号密码登录', '密码错误，请检查后重新登录', 'Token已过期，请重新登录', 'Cookie已过期，请重新登录'])(
    '普通业务词语不是凭据携值，保留完整说明：%s',
    async (message) => {
      session.sendCode.mockResolvedValueOnce({ ret: 0, errCode: 2, msg: message, data: null });
      await expect(loginByCodeAccount(input())).rejects.toMatchObject({ code: 'LOGIN_CODE_SEND_FAILED', message });
      expect(interaction.readCode).not.toHaveBeenCalled();
      noWrites();
    },
  );

  // 依据：Console sendLoginCode使用失败信封msg；样例是契约反例，不冒充真实SMS回执或errCode映射。
  it.each([
    ['手机号格式不正确', '手机号格式不正确'],
    ['该账号尚未注册', '该账号尚未注册'],
    ['找不到您的 freelog 账号', '找不到您的 freelog 账号'],
    ['flw_signup_alert_phonenumber_invalid', '手机号格式不正确'],
    ['console.ui.sms_send_fail_msg', '验证码发送失败'],
  ])('保留明确发码拒绝原因且停止后续链：%s', async (msg, expected) => {
    session.sendCode.mockResolvedValueOnce({ ret: 1, errCode: 1, msg });
    await expect(loginByCodeAccount(input())).rejects.toMatchObject({
      code: 'LOGIN_CODE_SEND_FAILED',
      message: expect.stringContaining(expected),
    });
    expect(session.sendCode).toHaveBeenCalledTimes(1);
    expect(interaction.readCode).not.toHaveBeenCalled();
    expect(session.login).not.toHaveBeenCalled();
    expect(session.close).toHaveBeenCalledTimes(1);
    noWrites();
  });

  it('业务提示不回显完整登录名', async () => {
    session.sendCode.mockResolvedValueOnce({ ret: 1, errCode: 1, msg: '找不到账号 synthetic-account' });
    await expect(loginByCodeAccount(input())).rejects.toMatchObject({
      message: expect.stringContaining('找不到账号 [登录名]'),
    });
    noWrites();
  });

  it('邮箱/账号大小写不同也隐藏完整标识，含正则字符按字面匹配', async () => {
    session.sendCode.mockResolvedValueOnce({ ret: 1, errCode: 1, msg: '找不到账号 user+test@example.com' });
    await expect(loginByCodeAccount({ ...input(), loginName: 'User+Test@Example.COM' })).rejects.toMatchObject({
      message: expect.stringContaining('找不到账号 [登录名]'),
    });
    noWrites();
  });

  it.each([
    { ret: 1, errCode: 1, msg: 'unknown.translation.key' },
    { ret: 1, errCode: 1, msg: 'info_upcast' }, // 查词后的HTML同样拒绝。
    { ret: 1, errCode: 1, msg: 'msg_reflect_rules_import_timestamp' }, // 不填模板参数。
    { ret: 1, errCode: 1, msg: 'uploadobject_err_file_size' }, // 实表含printf占位符%s%s。
    { ret: 1, errCode: 1, msg: '文件不能大于%s字节' },
    { ret: 1, errCode: 1, msg: '账号错误\u001b[31m' },
    { ret: 1, errCode: 1, msg: '<b>账号错误</b>' },
    { ret: 1, errCode: 1, msg: '账号错误 {account}' },
    { ret: 1, errCode: 1, msg: '密码 password=synthetic-secret' },
    { ret: 0, errCode: 2, msg: '密码：合成秘密' },
    { ret: 0, errCode: 2, msg: '密码是合成秘密' },
    { ret: 0, errCode: 2, msg: '请求失败 token synthetic-secret' },
    { ret: 0, errCode: 2, msg: '请求失败 token ab' },
    { ret: 0, errCode: 2, msg: '请求失败 Bearer x' },
    { ret: 0, errCode: 2, msg: '密码 a' },
    { ret: 0, errCode: 2, msg: '密码 合成秘密' },
    { ret: 0, errCode: 2, msg: '请求失败 password 合成秘密' },
    { ret: 0, errCode: 2, msg: '请求失败 Authorization: Bearer synthetic-secret' },
    { ret: 0, errCode: 2, msg: '请求失败 token=synthetic-secret' },
    { ret: 0, errCode: 2, msg: '请求失败 Cookie authInfo=synthetic-secret' },
    { ret: 0, errCode: 2, msg: '请求失败 Bearer synthetic-secret' },
    { ret: 0, errCode: 2, msg: '验证码为Ab3d' },
    { ret: 1, errCode: 1, msg: '请求验证码 Ab3d 失败' },
    { ret: 1, errCode: 1, msg: '请求失败 https://example.invalid/?cookie=secret' },
    { ret: 1, errCode: 1, msg: '请求失败 ftp://example.invalid/' },
    { ret: 1, errCode: 1, msg: '访问 www.example.invalid 查看错误' },
    { ret: 1, errCode: 1, msg: { text: '账号错误' } },
    { ret: '1', errCode: 1, msg: '账号错误' },
    { ret: 1, msg: '账号错误' },
    { ret: 0, errCode: 0, data: false, msg: '错误原因不能来自成功信封' },
  ])('不安全/未知/坏信封只输出阶段兜底：%j', async (envelope) => {
    session.sendCode.mockResolvedValueOnce(envelope);
    await expect(loginByCodeAccount(input())).rejects.toMatchObject({
      code: 'LOGIN_CODE_SEND_FAILED',
      message: '验证码发送失败：未能确认发送，请稍后重新执行登录；不会自动重发',
    });
    expect(session.close).toHaveBeenCalledTimes(1);
    expect(interaction.readCode).not.toHaveBeenCalled();
    noWrites();
  });

  it('长但正常的业务说明安全限长，不能因超过旧300字符阈值就吞掉原因', async () => {
    session.sendCode.mockResolvedValueOnce({ ret: 1, errCode: 1, msg: '错误'.repeat(200) });
    await expect(loginByCodeAccount(input())).rejects.toMatchObject({
      code: 'LOGIN_CODE_SEND_FAILED',
      message: '错误'.repeat(149) + '错…',
    });
    expect(session.sendCode).toHaveBeenCalledOnce();
    expect(interaction.readCode).not.toHaveBeenCalled();
    noWrites();
  });

  it('图形拒绝与最终验证码拒绝保留业务提示但不能写凭据', async () => {
    session.verifyImageCaptcha.mockResolvedValueOnce({ ret: 1, errCode: 1, msg: '图形验证码已过期' });
    await expect(loginByCodeAccount(input())).rejects.toMatchObject({
      code: 'LOGIN_CAPTCHA_INVALID',
      message: expect.stringContaining('图形验证码已过期'),
    });
    expect(session.sendCode).not.toHaveBeenCalled();
    session.login.mockResolvedValueOnce({
      envelope: { ret: 1, errCode: 1, msg: 'flw_signup_alert_code_invalid' },
      cookie: '',
    });
    await expect(loginByCodeAccount(input())).rejects.toMatchObject({ code: 'LOGIN_FAILED', message: '验证码错误' });
    expect(session.close).toHaveBeenCalledTimes(2);
    noWrites();
  });

  it.each(['auth-code-error-or-expired', '验证码错误或已过期'])(
    '同一会话收到 %s 时可换图并重输短信码，只有最后一次完整登录保存凭据',
    async (message) => {
      const reportRetry = vi.fn(() => noWrites());
      session.verifyImageCaptcha.mockResolvedValueOnce({ ret: 0, errCode: 0, msg: 'success', data: false });
      interaction.readCaptcha.mockResolvedValueOnce('wrong').mockResolvedValueOnce('fresh');
      interaction.readCode.mockResolvedValueOnce('111111').mockResolvedValueOnce('123456');
      session.login.mockResolvedValueOnce({
        envelope: { ret: 0, errCode: 2, msg: message, data: null },
      });

      await expect(
        loginByCodeAccount({ ...input(), interaction: { ...interaction, reportRetry } }),
      ).resolves.toMatchObject({
        userId: 42,
      });
      expect(sessionFactory).toHaveBeenCalledTimes(1);
      expect(session.getImageCaptcha).toHaveBeenCalledTimes(2);
      expect(interaction.showCaptcha).toHaveBeenCalledTimes(2);
      expect(session.verifyImageCaptcha.mock.calls).toEqual([['wrong'], ['fresh']]);
      expect(session.sendCode).toHaveBeenCalledExactlyOnceWith('synthetic-account', 'fresh');
      expect(session.login.mock.calls).toEqual([
        ['synthetic-account', '111111'],
        ['synthetic-account', '123456'],
      ]);
      expect(reportRetry.mock.calls).toEqual([
        [expect.stringContaining('图形验证码')],
        [expect.stringContaining('验证码错误或已过期')],
      ]);
      expect(set).toHaveBeenCalledTimes(1);
      expect(session.close).toHaveBeenCalledTimes(1);
    },
  );

  it('第三次图形验证码明确错误后结束，不发码或保存凭据', async () => {
    const reportRetry = vi.fn();
    for (let i = 0; i < 3; i++) {
      session.verifyImageCaptcha.mockResolvedValueOnce({ ret: 0, errCode: 0, data: false });
    }

    await expect(
      loginByCodeAccount({ ...input(), interaction: { ...interaction, reportRetry } }),
    ).rejects.toMatchObject({ code: 'LOGIN_CAPTCHA_INVALID' });
    expect(reportRetry).toHaveBeenCalledTimes(2);
    expect(session.getImageCaptcha).toHaveBeenCalledTimes(3);
    expect(session.verifyImageCaptcha).toHaveBeenCalledTimes(3);
    expect(session.sendCode).not.toHaveBeenCalled();
    expect(session.close).toHaveBeenCalledTimes(1);
    noWrites();
  });

  it('第三次短信码明确错误后结束，未再次发码或保存凭据', async () => {
    const reportRetry = vi.fn();
    for (let i = 0; i < 3; i++) {
      session.login.mockResolvedValueOnce({
        envelope: { ret: 0, errCode: 2, msg: 'auth-code-error-or-expired', data: null },
      });
    }

    await expect(
      loginByCodeAccount({ ...input(), interaction: { ...interaction, reportRetry } }),
    ).rejects.toMatchObject({ code: 'LOGIN_FAILED' });
    expect(reportRetry).toHaveBeenCalledTimes(2);
    expect(session.sendCode).toHaveBeenCalledTimes(1);
    expect(session.login).toHaveBeenCalledTimes(3);
    expect(session.close).toHaveBeenCalledTimes(1);
    noWrites();
  });

  it.each([
    { ret: 0, errCode: 2, msg: '请求过于频繁', data: null },
    { ret: 0, errCode: 2, msg: '验证码错误或已过期，发送请求过于频繁', data: null },
    { ret: 0, errCode: 2, msg: 'auth-code-error-or-expired' },
    { ret: 0, errCode: 2, msg: '验证码错误或已过期' },
    { ret: 0, errCode: 2, errcode: 3, msg: 'auth-code-error-or-expired', data: null },
  ])('业务码相同但原因不同或信封字段错误时不重输', async (envelope) => {
    const reportRetry = vi.fn();
    session.login.mockResolvedValueOnce({ envelope });
    await expect(
      loginByCodeAccount({ ...input(), interaction: { ...interaction, reportRetry } }),
    ).rejects.toMatchObject({ code: 'LOGIN_FAILED' });
    expect(reportRetry).not.toHaveBeenCalled();
    expect(session.login).toHaveBeenCalledTimes(1);
    expect(session.sendCode).toHaveBeenCalledTimes(1);
    noWrites();
  });

  it('明确拒绝后用户取消短信重输，不发起后续请求', async () => {
    const reportRetry = vi.fn();
    const interrupted = new Error('synthetic-cancel');
    session.login.mockResolvedValueOnce({
      envelope: { ret: 0, errCode: 2, msg: 'auth-code-error-or-expired', data: null },
    });
    interaction.readCode.mockResolvedValueOnce('123456').mockRejectedValueOnce(interrupted);
    await expect(loginByCodeAccount({ ...input(), interaction: { ...interaction, reportRetry } })).rejects.toBe(
      interrupted,
    );
    expect(reportRetry).toHaveBeenCalledTimes(1);
    expect(session.login).toHaveBeenCalledTimes(1);
    expect(session.sendCode).toHaveBeenCalledTimes(1);
    expect(session.close).toHaveBeenCalledTimes(1);
    noWrites();
  });

  it('最终登录拒绝不回显无字段名的短信码', async () => {
    session.login.mockResolvedValueOnce({ envelope: { ret: 1, errCode: 1, msg: '您输入的123456不正确' }, cookie: '' });
    await expect(loginByCodeAccount(input())).rejects.toMatchObject({
      code: 'LOGIN_FAILED',
      message: '登录失败：平台拒绝登录或未返回有效凭据',
    });
    expect(session.login).toHaveBeenCalledTimes(1);
    expect(session.close).toHaveBeenCalledTimes(1);
    noWrites();
  });

  it('图形输入为空不verify不发码', async () => {
    interaction.readCaptcha.mockResolvedValueOnce(' \u3000');
    await expect(loginByCodeAccount(input())).rejects.toMatchObject({ code: 'LOGIN_CAPTCHA_REQUIRED' });
    expect(session.verifyImageCaptcha).not.toHaveBeenCalled();
    expect(session.sendCode).not.toHaveBeenCalled();
    noWrites();
  });

  it.each(['', '12345', '1234567', '12a456', ' 123456', '１２３４５６'])('六位数字以外不提交登录：%j', async (code) => {
    interaction.readCode.mockResolvedValueOnce(code);
    await expect(loginByCodeAccount(input())).rejects.toMatchObject({ code: 'LOGIN_CODE_INVALID' });
    expect(session.login).not.toHaveBeenCalled();
    expect(session.close).toHaveBeenCalledTimes(1);
    noWrites();
  });

  it('用户取消图形问答不发码，关闭临时会话', async () => {
    interaction.readCaptcha.mockRejectedValueOnce(new Error('synthetic-cancel-secret'));
    await expect(loginByCodeAccount(input())).rejects.toThrow();
    expect(session.sendCode).not.toHaveBeenCalled();
    expect(session.close).toHaveBeenCalledTimes(1);
    noWrites();
  });

  it('网络原始错误内容不转成受控业务文案，无重试', async () => {
    session.sendCode.mockRejectedValueOnce(new Error('synthetic-token synthetic-cookie'));
    await expect(loginByCodeAccount(input())).rejects.toMatchObject({
      code: 'LOGIN_CODE_REQUEST_FAILED',
      message: '验证码登录请求失败，请稍后重新执行登录；不会自动重发验证码',
    });
    expect(session.sendCode).toHaveBeenCalledTimes(1);
    expect(session.login).not.toHaveBeenCalled();
    noWrites();
  });

  it('网络超时用安全说明且不保存，晚续链不能发生', async () => {
    session.login.mockRejectedValueOnce(Object.assign(new Error('synthetic-cookie'), { code: 'LOGIN_TIMEOUT' }));
    await expect(loginByCodeAccount(input())).rejects.toMatchObject({ code: 'LOGIN_TIMEOUT' });
    expect(session.login).toHaveBeenCalledTimes(1);
    expect(session.close).toHaveBeenCalledTimes(1);
    noWrites();
  });

  it('最终错误凭据拒绝保存，不把发码成功误当登录成功', async () => {
    session.login.mockResolvedValueOnce({
      envelope: { ret: 0, errCode: 0, data: { userId: 42, username: 'synthetic-user', token: '' } },
      cookie: 'synthetic-cookie',
    });
    await expect(loginByCodeAccount(input())).rejects.toMatchObject({ code: 'LOGIN_FAILED' });
    expect(session.close).toHaveBeenCalledTimes(1);
    noWrites();
  });

  it.each([
    ['缺两个标记', {}],
    ['缺errCode', { ret: 0 }],
    ['缺ret', { errCode: 0 }],
    ['别名冲突', { ret: 0, errCode: 0, errcode: 2 }],
  ] as const)('UE01：验证码最终响应%s，不把完整token当成功证明', async (_label, markers) => {
    session.login.mockResolvedValueOnce({
      envelope: { ...markers, data: { userId: 42, username: 'synthetic-user', token: 'synthetic-test-only' } },
      cookie: 'synthetic-test-only',
    });
    const result = await loginByCodeAccount(input()).then(
      () => ({ accepted: true, code: undefined }),
      (error: { code?: string }) => ({ accepted: false, code: error.code }),
    );
    expect(result).toEqual({ accepted: false, code: 'LOGIN_FAILED' });
    expect(session.login).toHaveBeenCalledTimes(1);
    expect(session.close).toHaveBeenCalledTimes(1);
    noWrites();
  });

  it('用户输入期间出现的目标选择器不能被覆盖，也不刷新系统凭据', async () => {
    interaction.readCode.mockImplementationOnce(async () => {
      mkdirSync(path.dirname(workspaceAuthPath(cwd)), { recursive: true });
      writeFileSync(workspaceAuthPath(cwd), 'other-new-selector');
      return '123456';
    });
    await expect(loginByCodeAccount(input())).rejects.toMatchObject({ code: 'LOGIN_AUTH_EXISTS' });
    expect(readFileSync(workspaceAuthPath(cwd), 'utf8')).toBe('other-new-selector');
    expect(set).not.toHaveBeenCalled();
    expect(session.close).toHaveBeenCalledTimes(1);
  });

  it('交互期间环境变更不把原环境凭据写到另一环境', async () => {
    interaction.readCode.mockImplementationOnce(async () => {
      applyCliEnv({ flag: 'test' });
      return '123456';
    });
    await expect(loginByCodeAccount(input())).rejects.toMatchObject({ code: 'LOGIN_ENV_CHANGED' });
    expect(session.close).toHaveBeenCalledTimes(1);
    noWrites();
  });

  it('系统凭据库失败时无selector，不删除任何凭据', async () => {
    set.mockImplementationOnce(() => {
      throw new Error('synthetic-keyring-secret');
    });
    await expect(loginByCodeAccount(input())).rejects.toMatchObject({ code: 'CREDENTIAL_STORE_UNAVAILABLE' });
    expect(existsSync(workspaceAuthPath(cwd))).toBe(false);
    expect(session.close).toHaveBeenCalledTimes(1);
  });
});

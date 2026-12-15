import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const entry = vi.hoisted(() => ({ bootstrapPlatform: vi.fn(), runCli: vi.fn() }));
vi.mock('../../src/platform/bootstrap', () => ({ bootstrapPlatform: entry.bootstrapPlatform }));
vi.mock('../../src/bin/program', () => ({ runCli: entry.runCli }));

const safeFailure = {
  code: 'CLI_UNEXPECTED_ERROR',
  message: '命令执行失败；如涉及写入，请先核对实际结果，勿重复执行。',
  category: 'other',
  outcome: 'error',
};

describe('CLI 进程启动安全出口', () => {
  let originalArgv: string[];
  let originalExitCode: typeof process.exitCode;
  let originalNodeVersion: PropertyDescriptor;
  const out: string[] = [];
  const err: string[] = [];

  beforeEach(() => {
    vi.resetModules();
    entry.bootstrapPlatform.mockReset();
    entry.runCli.mockReset().mockResolvedValue(0);
    originalArgv = process.argv;
    originalExitCode = process.exitCode;
    originalNodeVersion = Object.getOwnPropertyDescriptor(process.versions, 'node')!;
    process.argv = ['node', 'freelog-cli', '--json'];
    out.length = 0;
    err.length = 0;
    vi.spyOn(process.stdout, 'write').mockImplementation((text) => {
      out.push(String(text));
      return true;
    });
    vi.spyOn(process.stderr, 'write').mockImplementation((text) => {
      err.push(String(text));
      return true;
    });
  });

  afterEach(() => {
    process.argv = originalArgv;
    process.exitCode = originalExitCode;
    Object.defineProperty(process.versions, 'node', originalNodeVersion);
    vi.restoreAllMocks();
  });

  it.each([
    new Error('FAKE_BOOTSTRAP_PRIVATE', { cause: new Error('FAKE_COOKIE') }),
    { config: { headers: { Authorization: 'FAKE_AUTHORIZATION', Cookie: 'FAKE_COOKIE' } } },
  ])('bootstrap 失败不交给 Node 打印原对象 %#', async (failure) => {
    entry.bootstrapPlatform.mockImplementation(() => {
      throw failure;
    });
    await expect(import('../../src/bin/index')).resolves.toBeDefined();
    expect(process.exitCode).toBe(1);
    expect(out).toEqual([`${JSON.stringify(safeFailure)}\n`]);
    expect(err).toEqual([]);
    expect(entry.runCli).not.toHaveBeenCalled();
    expect(entry.bootstrapPlatform).toHaveBeenCalledTimes(1);
  });

  it('bootstrap 的受控 CliError 也保留原码和恢复说明', async () => {
    const { CliError } = await import('../../src/core/errors');
    entry.bootstrapPlatform.mockImplementation(() => {
      throw new CliError('先核对旧请求结果', 'RESULT_UNKNOWN');
    });
    await expect(import('../../src/bin/index')).resolves.toBeDefined();
    expect(process.exitCode).toBe(1);
    expect(out).toEqual([
      `${JSON.stringify({ code: 'RESULT_UNKNOWN', message: '先核对旧请求结果', category: 'other', outcome: 'error' })}\n`,
    ]);
    expect(err).toEqual([]);
    expect(entry.runCli).not.toHaveBeenCalled();
  });

  it('启动后未转换的 promise 拒绝也只报告安全说明', async () => {
    entry.runCli.mockRejectedValue(new Error('FAKE_HTTP_CONFIG'));
    await expect(import('../../src/bin/index')).resolves.toBeDefined();
    expect(process.exitCode).toBe(1);
    expect(out).toEqual([`${JSON.stringify(safeFailure)}\n`]);
    expect(err).toEqual([]);
    expect(entry.runCli).toHaveBeenCalledTimes(1);
  });

  it('正常入口标记为安装包入口并保留退出码，不产生额外输出', async () => {
    entry.runCli.mockResolvedValue(7);
    await import('../../src/bin/index');
    expect(process.exitCode).toBe(7);
    expect(out).toEqual([]);
    expect(err).toEqual([]);
    expect(entry.runCli).toHaveBeenCalledExactlyOnceWith(process.argv, { from: 'node', installed: true });
  });

  it.each(['18.20.8', '20.19.0', '22.13.1'])('Node %s 在平台装配和命令加载前明确拒绝', async (version) => {
    Object.defineProperty(process.versions, 'node', { configurable: true, value: version });
    await import('../../src/bin/index');
    expect(process.exitCode).toBe(2);
    expect(out).toEqual([
      `${JSON.stringify({
        code: 'NODE_VERSION_UNSUPPORTED',
        message: '需要 Node.js 22.14.0 或更高版本，请升级到受支持的 LTS 版本。',
        category: 'input',
        outcome: 'error',
      })}\n`,
    ]);
    expect(err).toEqual([]);
    expect(entry.bootstrapPlatform).not.toHaveBeenCalled();
    expect(entry.runCli).not.toHaveBeenCalled();
  });

  it('旧Node的普通help调用也在启动前给出升级提示', async () => {
    Object.defineProperty(process.versions, 'node', { configurable: true, value: '20.19.0' });
    process.argv = ['node', 'freelog-cli', '--help'];
    await import('../../src/bin/index');
    expect(process.exitCode).toBe(2);
    expect(out).toEqual([]);
    expect(err).toEqual(['需要 Node.js 22.14.0 或更高版本，请升级到受支持的 LTS 版本。\n']);
    expect(entry.bootstrapPlatform).not.toHaveBeenCalled();
    expect(entry.runCli).not.toHaveBeenCalled();
  });

  it.each(['22.14.0', '24.0.0'])('Node %s 允许进入正常命令流程', async (version) => {
    Object.defineProperty(process.versions, 'node', { configurable: true, value: version });
    await import('../../src/bin/index');
    expect(process.exitCode).toBe(0);
    expect(out).toEqual([]);
    expect(err).toEqual([]);
    expect(entry.bootstrapPlatform).toHaveBeenCalledTimes(1);
    expect(entry.runCli).toHaveBeenCalledTimes(1);
  });
});

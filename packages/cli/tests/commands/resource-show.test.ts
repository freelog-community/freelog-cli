import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../../src/bin/program';
import { loginAccount } from '../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../src/domain/env';
import { setCredentialStoreForTests } from '../../src/local/auth';
import { createIdentity } from '../../src/local/identity';
import { writeDraft } from '../../src/local/draft';
import { pendingOperationFilePath } from '../../src/local/pendingOperation';
import { transactionFilePath } from '../../src/local/transaction';
import { FServiceAPI } from '../../src/platform/api';
import * as tty from '../../src/core/tty';

vi.mock('../../src/platform/api', async (original) => {
  const actual = await original<typeof import('../../src/platform/api')>();
  return {
    ...actual,
    FServiceAPI: { ...actual.FServiceAPI, Resource: { ...actual.FServiceAPI.Resource, info: vi.fn() } },
  };
});

const resourceId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const otherId = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const details = {
  resourceId,
  resourceName: 'alice/picture',
  resourceTitle: '线上新标题',
  resourceTypeCode: 'RT004001',
  subjectType: 1,
  userId: 7,
  intro: '资源简介',
  tags: ['图片'],
  coverImages: [],
  status: 4,
  latestVersion: '1.0.0',
};

function snapshot(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  function walk(directory: string) {
    for (const name of readdirSync(directory).sort()) {
      const file = path.join(directory, name);
      if (statSync(file).isDirectory()) walk(file);
      else files[path.relative(root, file)] = readFileSync(file).toString('base64');
    }
  }
  walk(root);
  return files;
}

describe('resource show真实命令路由与纯读输出（管理02）', () => {
  let root: string, cwd: string, homeDir: string;
  let stdout: string[], stderr: string[];
  beforeEach(async () => {
    root = mkdtempSync(path.join(tmpdir(), 'freelog-resource-show-'));
    cwd = path.join(root, 'work');
    homeDir = path.join(root, 'home');
    mkdirSync(cwd);
    mkdirSync(homeDir);
    const credentials = new Map<string, string>();
    setCredentialStoreForTests({
      get: (key) => credentials.get(key),
      set: (key, value) => credentials.set(key, value),
      delete: (key) => credentials.delete(key),
    });
    applyCliEnv({ flag: 'dev' });
    await loginAccount({
      cwd,
      homeDir,
      loginName: 'alice',
      password: 'SYNTHETIC_PASSWORD',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 'SYNTHETIC_TOKEN' } }),
    });
    stdout = [];
    stderr = [];
    vi.spyOn(console, 'log').mockImplementation((value) => stdout.push(String(value)));
    vi.spyOn(console, 'error').mockImplementation((value) => stderr.push(String(value)));
    vi.spyOn(tty, 'isInteractive').mockReturnValue(false);
    vi.mocked(FServiceAPI.Resource.info).mockResolvedValue({ ret: 0, errCode: 0, data: details } as never);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    resetEnvForTests();
    setCredentialStoreForTests();
    if (path.dirname(root) !== path.resolve(tmpdir()) || !path.basename(root).startsWith('freelog-resource-show-'))
      throw new Error('Unexpected resource-show fixture root');
    rmSync(root, { recursive: true, force: true });
  });
  const run = (args: string[]) =>
    runCli(['resource', 'show', ...args, '--cwd', cwd, '--env', 'dev'], {
      writeOut: (text) => stdout.push(text),
      writeErr: (text) => stderr.push(text),
    });
  function expectInfoTarget(target: string) {
    expect(FServiceAPI.Resource.info).toHaveBeenCalledTimes(1);
    expect(vi.mocked(FServiceAPI.Resource.info).mock.calls[0]![0]).toEqual({ resourceIdOrName: target });
  }
  function local(id = resourceId, name = 'picture') {
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: id,
      resourceName: `alice/${name}`,
      name,
      title: '旧缓存标题',
      typeCode: 'RT004001',
      filePath: `${name}.png`,
      env: 'dev',
    });
  }

  it('未bind的本人下架资源直接输出单个白名单JSON，不创建身份或改凭据', async () => {
    const before = snapshot(root);
    vi.mocked(FServiceAPI.Resource.info).mockResolvedValue({
      ret: 0,
      errCode: 0,
      data: { ...details, internalCredential: 'SYNTHETIC_PRIVATE', policies: [{ hidden: true }] },
    } as never);
    expect(await run([resourceId, '--json'])).toBe(0);
    expect(stdout).toHaveLength(1);
    expect(JSON.parse(stdout[0]!)).toEqual(details);
    expect(stderr).toEqual([]);
    expectInfoTarget(resourceId);
    expect(snapshot(root)).toEqual(before);
  });

  it('完整授权名定位未发行壳，文本明确显示状态和无版本', async () => {
    vi.mocked(FServiceAPI.Resource.info).mockResolvedValue({
      ret: 0,
      errCode: 0,
      data: { ...details, status: 0, latestVersion: '' },
    } as never);
    expect(await run(['alice/picture'])).toBe(0);
    expect(stdout.join('\n')).toContain('尚未发行版本');
    expect(stdout.join('\n')).toContain('未发行');
    expect(stdout.join('\n')).toContain('资源简介');
    expectInfoTarget('alice/picture');
  });

  it('显式线上目标绕过坏稿/孤儿稿/多身份和未决/事务文件，所有文件保持原样', async () => {
    local();
    local(otherId, 'other');
    writeFileSync(path.join(cwd, '.freelog', '1.version.json'), '{bad');
    writeFileSync(path.join(cwd, '.freelog', '9.version.json'), '{orphan');
    writeFileSync(pendingOperationFilePath(cwd), '{unknown remote operation');
    writeFileSync(transactionFilePath(cwd), '{must not roll forward');
    const before = snapshot(root);
    expect(await run([resourceId, '--json'])).toBe(0);
    expect(JSON.parse(stdout[0]!)).toEqual(details);
    expect(snapshot(root)).toEqual(before);
  });

  it.each(['file:1.json', `id:${resourceId}`, 'name:alice/picture', 'artifact:picture.png'])(
    '本地选择器%s读取同一线上资料且不刷新标题/工作稿',
    async (selector) => {
      local();
      writeDraft(cwd, 1, { description: '尚未提交的版本说明' });
      const before = snapshot(root);
      expect(await run(['--resource', selector, '--json'])).toBe(0);
      expect(JSON.parse(stdout[0]!)).toEqual(details);
      expect(snapshot(root)).toEqual(before);
    },
  );

  it.each(['file:1.json', ''])('位置参数与--resource %s冲突，在坏稿解析及平台请求前拒绝', async (selector) => {
    local();
    writeFileSync(path.join(cwd, '.freelog', '1.version.json'), '{bad');
    const before = snapshot(root);
    expect(await run([resourceId, '--resource', selector, '--json'])).toBe(2);
    expect(JSON.parse(stdout[0]!)).toEqual({
      code: 'RESOURCE_INFO_TARGET_CONFLICT',
      message: '位置目标与 --resource 不能同时提供',
      category: 'input',
      outcome: 'error',
    });
    expect(FServiceAPI.Resource.info).not.toHaveBeenCalled();
    expect(snapshot(root)).toEqual(before);
  });

  it('本地模式保持坏稿一致性门禁，不因纯查询自动修复', async () => {
    local();
    writeFileSync(path.join(cwd, '.freelog', '1.version.json'), '{bad');
    const before = snapshot(root);
    expect(await run(['--json'])).toBe(1);
    expect(FServiceAPI.Resource.info).not.toHaveBeenCalled();
    expect(snapshot(root)).toEqual(before);
  });

  it('JSON多身份必须显式选择，TTY也不得进入菜单', async () => {
    local();
    local(otherId, 'other');
    vi.mocked(tty.isInteractive).mockReturnValue(true);
    const select = vi.spyOn(tty, 'selectQuestion');
    expect(await run(['--json'])).toBe(2);
    expect(JSON.parse(stdout[0]!)).toEqual({
      code: 'IDENTITY_RESOURCE_REQUIRED',
      message: `当前工程有多份资源状态；非交互调用请使用 --resource 指定资源。例如：id:${resourceId} | name:alice/picture | artifact:picture.png | file:1.json；id:${otherId} | name:alice/other | artifact:other.png | file:2.json`,
      category: 'input',
      outcome: 'error',
    });
    expect(select).not.toHaveBeenCalled();
    expect(FServiceAPI.Resource.info).not.toHaveBeenCalled();
  });

  it('普通TTY允许按现有菜单选择本地身份', async () => {
    local();
    local(otherId, 'other');
    vi.mocked(tty.isInteractive).mockReturnValue(true);
    const select = vi.spyOn(tty, 'selectQuestion').mockResolvedValue('file:1.json');
    expect(await run([])).toBe(0);
    expect(select).toHaveBeenCalledTimes(1);
    expect(stdout.join('\n')).toContain('线上新标题');
    expectInfoTarget(resourceId);
  });

  it('未知读取异常仅输出受控错误JSON，不输出半份资料或原始secret', async () => {
    vi.mocked(FServiceAPI.Resource.info).mockRejectedValue(new Error('SYNTHETIC_AUTHORIZATION_SECRET'));
    expect(await run([resourceId, '--json'])).toBe(1);
    expect(stdout).toHaveLength(1);
    expect(JSON.parse(stdout[0]!)).toEqual({
      code: 'RESOURCE_INFO_REQUEST_FAILED',
      message: '暂无法读取资源资料，请稍后重试',
      category: 'other',
      outcome: 'error',
    });
    expect(stdout.join('') + stderr.join('')).not.toContain('SYNTHETIC_AUTHORIZATION_SECRET');
  });
});

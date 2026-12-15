import { headlessPrompts } from '../../../../src/core/headlessInteraction';
import { terminalPrompts } from '../../../../src/adapters/terminalInteraction';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../../../../src/bin/program';
import * as tty from '../../../../src/core/tty';
import { loginAccount } from '../../../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../../../src/domain/env';
import { updateOnlineDescription } from '../../../../src/domain/resource/version/description';
import { createIdentity } from '../../../../src/local/identity';
import { writeDraft } from '../../../../src/local/draft';
import { FServiceAPI } from '../../../../src/platform/api';

vi.mock('../../../../src/platform/api', async (original) => {
  const actual = await original<typeof import('../../../../src/platform/api')>();
  return {
    ...actual,
    FServiceAPI: {
      ...actual.FServiceAPI,
      Resource: {
        ...actual.FServiceAPI.Resource,
        info: vi.fn(),
        getVersionListByResourceID: vi.fn(),
        resourceVersionInfo1: vi.fn(),
        updateResourceVersionInfo: vi.fn(),
      },
    },
  };
});

function snapshot(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const file = path.join(dir, name);
      if (statSync(file).isDirectory()) walk(file);
      else files[path.relative(root, file)] = readFileSync(file).toString('base64');
    }
  };
  walk(root);
  return files;
}

describe('S07已发版本说明：选择/确认/精确读回，不改本地工作稿', () => {
  let root: string, cwd: string, homeDir: string;
  let remote: Record<string, unknown>, versions: Map<string, Record<string, unknown>>;
  const info = vi.fn(async (_params: Record<string, unknown>) => ({
    ret: 0,
    errCode: 0,
    data: structuredClone(remote),
  }));
  const list = vi.fn(async (_params: Record<string, unknown>) => ({
    ret: 0,
    errCode: 0,
    data: [...versions.keys()].map((version) => ({ version })),
  }));
  const detail = vi.fn(async (params: Record<string, unknown>) => ({
    ret: 0,
    errCode: 0,
    data: structuredClone(versions.get(String(params.version)) ?? null),
  }));
  const update = vi.fn(async (params: Record<string, unknown>) => {
    const version = versions.get(String(params.version));
    if (version) version.description = params.description;
    return { ret: 0, errCode: 0, data: {} };
  });
  const call = (extra: Record<string, unknown> = {}) =>
    updateOnlineDescription({
      cwd,
      homeDir,
      prompts: terminalPrompts,
      version: '1.0.0',
      description: '新说明',
      apis: { info, getVersionListByResourceID: list, resourceVersionInfo1: detail, updateResourceVersionInfo: update },
      ...extra,
    } as Parameters<typeof updateOnlineDescription>[0]);
  beforeEach(async () => {
    root = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-version-description-')));
    cwd = path.join(root, 'work');
    homeDir = path.join(root, 'home');
    mkdirSync(cwd);
    mkdirSync(homeDir);
    applyCliEnv({ flag: 'test' });
    await loginAccount({
      cwd,
      homeDir,
      loginName: 'synthetic',
      password: 'synthetic-password',
      loginApi: async () => ({
        ret: 0,
        errCode: 0,
        data: { userId: 7, username: 'synthetic', token: 'synthetic-token' },
      }),
    });
    writeFileSync(path.join(cwd, 'video.mp4'), 'keep artifact');
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'description_resource',
      resourceName: 'synthetic/description',
      name: 'description',
      typeCode: 'VIDEO',
      filePath: 'video.mp4',
      env: 'test',
    });
    writeDraft(cwd, 1, {
      fromVersion: '1.0.0',
      description: 'Keep local draft',
      fileSha1: 'a'.repeat(40),
      customPropertyDescriptors: [{ key: 'author', name: '作者', type: 'readonlyText', defaultValue: '原作者' }],
      dependencies: [{ resourceId: 'dependency', versionRange: '^1.0.0' }],
    });
    remote = { resourceId: 'description_resource', userId: 7, status: 4, subjectType: 1, latestVersion: '2.0.0' };
    versions = new Map(
      ['1.0.0', '2.0.0'].map((version) => [
        version,
        {
          resourceId: 'description_resource',
          version,
          description: `原说明${version}`,
          fileSha1: 'a'.repeat(40),
          filename: 'video.mp4',
          resourceTypeCode: 'VIDEO',
          customPropertyDescriptors: [{ key: 'author', type: 'readonlyText', defaultValue: 'original' }],
          systemPropertyDescriptors: [],
          dependencies: [{ resourceId: 'dependency', versionRange: '^1.0.0' }],
          versionProperty: { author: 'original' },
        },
      ]),
    );
    info.mockClear();
    list.mockClear();
    detail.mockClear();
    update.mockClear();
    vi.spyOn(tty, 'isInteractive').mockReturnValue(false);
    vi.spyOn(tty, 'selectQuestion').mockResolvedValue('1.0.0');
    vi.spyOn(tty, 'askInput').mockResolvedValue('交互新说明');
    vi.spyOn(tty, 'confirmQuestion').mockResolvedValue(true);
    vi.spyOn(FServiceAPI.Resource, 'info').mockImplementation(info as never);
    vi.spyOn(FServiceAPI.Resource, 'getVersionListByResourceID').mockImplementation(list as never);
    vi.spyOn(FServiceAPI.Resource, 'resourceVersionInfo1').mockImplementation(detail as never);
    vi.spyOn(FServiceAPI.Resource, 'updateResourceVersionInfo').mockImplementation(update as never);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    resetEnvForTests();
    expect(path.dirname(root)).toBe(realpathSync(tmpdir()));
    expect(path.basename(root)).toMatch(/^freelog-version-description-/u);
    rmSync(root, { recursive: true });
  });
  it('显式文本只PUT目标版说明，读回后才成功；其它已发字段/号及整个本地工程保留', async () => {
    const before = snapshot(root),
      previous = structuredClone(versions.get('2.0.0'));
    await expect(call()).resolves.toEqual({ version: '1.0.0', description: '新说明', changed: true });
    expect(update).toHaveBeenCalledExactlyOnceWith({
      resourceId: 'description_resource',
      version: '1.0.0',
      description: '新说明',
    });
    expect(detail).toHaveBeenLastCalledWith({ resourceId: 'description_resource', version: '1.0.0' });
    expect(versions.get('2.0.0')).toEqual(previous);
    expect(snapshot(root)).toEqual(before);
  });
  it('TC-SMOKE-003按正常命令查资料→改已发说明→再查，intro与版本数量不变', async () => {
    remote = {
      ...remote,
      resourceName: 'synthetic/description',
      resourceTitle: '作品资料',
      resourceTypeCode: 'VIDEO',
      intro: '资源简介保持原样',
      tags: ['原标签'],
      coverImages: [],
    };
    const before = snapshot(root);
    const outputs: Record<string, unknown>[] = [];
    for (const argv of [
      ['resource', 'show', '--resource', 'file:1.json'],
      ['version', 'description', '--version', '1.0.0', '--description', '仅改版本说明', '--yes'],
      ['resource', 'show', '--resource', 'file:1.json'],
    ]) {
      const stdout: string[] = [],
        stderr: string[] = [];
      vi.spyOn(console, 'log').mockImplementation((value) => {
        stdout.push(String(value));
      });
      expect(
        await runCli([...argv, '--cwd', cwd, '--env', 'test', '--json'], {
          writeOut: (value) => stdout.push(value),
          writeErr: (value) => stderr.push(value),
        }),
      ).toBe(0);
      expect(stderr).toEqual([]);
      outputs.push(JSON.parse(stdout.join('')) as Record<string, unknown>);
    }
    expect(outputs[0]?.intro).toBe('资源简介保持原样');
    expect(outputs[1]).toEqual({ version: '1.0.0', description: '仅改版本说明', changed: true });
    expect(outputs[2]).toEqual(outputs[0]);
    expect([...versions.keys()]).toEqual(['1.0.0', '2.0.0']);
    expect(update).toHaveBeenCalledExactlyOnceWith({
      resourceId: 'description_resource',
      version: '1.0.0',
      description: '仅改版本说明',
    });
    expect(snapshot(root)).toEqual(before);
  });
  it('显式空串可清空，不裁剪或限制长文本', async () => {
    await expect(call({ description: '' })).resolves.toEqual({ version: '1.0.0', description: '', changed: true });
    const text = `  ${'长'.repeat(500)}  `;
    await expect(call({ description: text })).resolves.toEqual({ version: '1.0.0', description: text, changed: true });
    expect(versions.get('1.0.0')?.description).toBe(text);
  });
  it('同值不PUT，changed=false', async () => {
    await expect(call({ description: '原说明1.0.0' })).resolves.toEqual({
      version: '1.0.0',
      description: '原说明1.0.0',
      changed: false,
    });
    expect(update).not.toHaveBeenCalled();
  });
  it.each([false, true])('非交互或yes缺文本不清空（yes=%s）', async (yes) => {
    vi.mocked(tty.isInteractive).mockReturnValue(yes);
    const before = snapshot(root);
    await expect(call({ description: undefined, yes })).rejects.toMatchObject({ code: 'DESCRIPTION_REQUIRED' });
    expect(update).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
    expect(snapshot(root)).toEqual(before);
  });
  it('TTY未给版本选latest为默认，选旧版后输入并确认再写', async () => {
    vi.mocked(tty.isInteractive).mockReturnValue(true);
    await expect(call({ version: undefined, description: undefined })).resolves.toEqual({
      version: '1.0.0',
      description: '交互新说明',
      changed: true,
    });
    expect(vi.mocked(tty.selectQuestion).mock.calls[0]?.[1][0]?.value).toBe('2.0.0');
    expect(tty.askInput).toHaveBeenCalledOnce();
    expect(tty.confirmQuestion).toHaveBeenCalledOnce();
  });
  it('TTY回车保留当前描述，不进入写确认', async () => {
    vi.mocked(tty.isInteractive).mockReturnValue(true);
    vi.mocked(tty.askInput).mockResolvedValue('');
    await expect(call({ description: undefined })).resolves.toEqual({
      version: '1.0.0',
      description: '原说明1.0.0',
      changed: false,
    });
    expect(update).not.toHaveBeenCalled();
    expect(tty.confirmQuestion).not.toHaveBeenCalled();
  });
  it.each(['select', 'confirm', 'input'] as const)('TTY%s取消为受控错误且零PUT', async (step) => {
    vi.mocked(tty.isInteractive).mockReturnValue(true);
    if (step === 'select') vi.mocked(tty.selectQuestion).mockResolvedValue('__cancel__');
    if (step === 'confirm') vi.mocked(tty.confirmQuestion).mockResolvedValue(false);
    if (step === 'input') {
      const error = new Error('synthetic interrupt');
      error.name = 'ExitPromptError';
      vi.mocked(tty.askInput).mockRejectedValue(error);
    }
    const before = snapshot(root);
    await expect(
      call({ version: step === 'select' ? undefined : '1.0.0', description: step === 'input' ? undefined : '新说明' }),
    ).rejects.toMatchObject({ code: 'DESCRIPTION_CANCELLED' });
    expect(update).not.toHaveBeenCalled();
    expect(snapshot(root)).toEqual(before);
  });
  it('JSON交互问句仅走stderr，实际CLI成功只输出三字段JSON', async () => {
    vi.mocked(tty.isInteractive).mockReturnValue(true);
    const output: string[] = [],
      errors: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((value) => {
      output.push(String(value));
    });
    expect(
      await runCli(['version', 'description', '--cwd', cwd, '--env', 'test', '--json'], {
        writeOut: (value) => output.push(value),
        writeErr: (value) => errors.push(value),
      }),
    ).toBe(0);
    expect(JSON.parse(output.join(''))).toEqual({ version: '1.0.0', description: '交互新说明', changed: true });
    expect(errors).toEqual([]);
    expect(vi.mocked(tty.selectQuestion).mock.calls[0]?.[2]).toBe(process.stderr);
    expect(vi.mocked(tty.askInput).mock.calls[0]?.[1]).toBe(process.stderr);
    expect(vi.mocked(tty.confirmQuestion).mock.calls[0]?.[2]).toBe(process.stderr);
  });
  it('非TTY未指定版本默认latest，显式文本不隐式弹问句', async () => {
    await expect(call({ version: undefined })).resolves.toEqual({
      version: '2.0.0',
      description: '新说明',
      changed: true,
    });
    expect(tty.selectQuestion).not.toHaveBeenCalled();
    expect(tty.askInput).not.toHaveBeenCalled();
    expect(tty.confirmQuestion).not.toHaveBeenCalled();
  });
  it('不存在的已发号在PUT前拒绝', async () => {
    await expect(call({ version: '9.0.0' })).rejects.toMatchObject({ code: 'DESCRIPTION_VERSION_MISSING' });
    expect(update).not.toHaveBeenCalled();
  });
  it.each(['', 'bad', '1.0'])('无效版本%s不降级成latest', async (version) => {
    await expect(call({ version })).rejects.toMatchObject({ code: 'DESCRIPTION_VERSION_INVALID' });
    expect(update).not.toHaveBeenCalled();
  });
  it.each(['owner', 'frozen', 'subject', 'identity'] as const)('写前%s门禁拒绝，零PUT', async (kind) => {
    if (kind === 'owner') remote.userId = 8;
    if (kind === 'frozen') remote.status = 2;
    if (kind === 'subject') remote.subjectType = 4;
    if (kind === 'identity') remote.resourceId = 'other';
    await expect(call()).rejects.toBeInstanceOf(Error);
    expect(update).not.toHaveBeenCalled();
  });
  it('无线上版本拒绝，不查询目标或PUT', async () => {
    remote.latestVersion = '';
    await expect(call()).rejects.toMatchObject({ code: 'DESCRIPTION_NO_VERSION' });
    expect(detail).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
  it.each([
    { response: undefined, code: 'DESCRIPTION_RESULT_UNKNOWN' },
    { response: { ret: 0, errCode: 0 }, code: 'DESCRIPTION_RESULT_UNKNOWN' },
    { response: { ret: 1, errCode: 0, data: {} }, code: 'PLATFORM_REQUEST_REJECTED' },
    { response: { ret: 0, errCode: 9, data: {} }, code: 'PLATFORM_REQUEST_REJECTED' },
  ])('写响应$response独立预期$code，均不能作为成功', async ({ response, code }) => {
    update.mockResolvedValueOnce(response as never);
    const before = snapshot(root);
    await expect(call()).rejects.toMatchObject({ code });
    expect(update).toHaveBeenCalledOnce();
    expect(snapshot(root)).toEqual(before);
  });
  it('写入抛未知错误不回显、不重发', async () => {
    update.mockRejectedValueOnce(new Error('FAKE_PRIVATE_HTTP_CONFIG'));
    await expect(call()).rejects.toMatchObject({
      code: 'DESCRIPTION_RESULT_UNKNOWN',
      message: expect.not.stringContaining('FAKE_PRIVATE'),
    });
    expect(update).toHaveBeenCalledOnce();
  });
  it.each(['description', 'identity', 'immutable'] as const)('写后%s读回不同不得报成功', async (kind) => {
    update.mockImplementationOnce(async (params) => {
      const item = versions.get(String(params.version))!;
      item.description = params.description;
      if (kind === 'description') item.description = 'unexpected';
      if (kind === 'identity') item.resourceId = 'another';
      if (kind === 'immutable') item.fileSha1 = 'b'.repeat(40);
      return { ret: 0, errCode: 0, data: {} };
    });
    const before = snapshot(root);
    await expect(call()).rejects.toMatchObject({ code: 'DESCRIPTION_VERIFY_FAILED' });
    expect(update).toHaveBeenCalledOnce();
    expect(snapshot(root)).toEqual(before);
  });
  it('写后读取失败报未知，不对原请求重试', async () => {
    const original = detail.getMockImplementation()!;
    let calls = 0;
    detail
      .mockImplementationOnce(original)
      .mockImplementationOnce(original)
      .mockImplementationOnce(async () => {
        calls += 1;
        throw new Error('synthetic read failure');
      });
    await expect(call()).rejects.toMatchObject({ code: 'DESCRIPTION_RESULT_UNKNOWN' });
    expect(update).toHaveBeenCalledOnce();
    expect(calls).toBe(1);
  });
  it('确认期间冻结或目标被换，最终写前复核拦截', async () => {
    vi.mocked(tty.isInteractive).mockReturnValue(true);
    vi.mocked(tty.confirmQuestion).mockImplementationOnce(async () => {
      remote.status = 2;
      return true;
    });
    await expect(call()).rejects.toMatchObject({ code: 'RESOURCE_FROZEN' });
    expect(update).not.toHaveBeenCalled();
  });
  it('同一纯交互端口传播版本选择、说明输入及确认，取消不写且保持stderr', async () => {
    const before = snapshot(root);
    const select = vi.fn(
      async (_message: string, _choices: readonly { name: string; value: string }[], _channel?: 'stdout' | 'stderr') =>
        '1.0.0',
    );
    const ask = vi.fn(async (_message: string, _channel?: 'stdout' | 'stderr') => '端口新说明');
    const confirm = vi.fn(async (_message: string, _defaultYes?: boolean, _channel?: 'stdout' | 'stderr') => false);
    vi.mocked(tty.isInteractive).mockImplementation(() => {
      throw new Error('HOST_TTY_MUST_NOT_BE_READ');
    });
    await expect(
      call({
        version: undefined,
        description: undefined,
        json: true,
        prompts: {
          ...headlessPrompts,
          isInteractive: () => true,
          selectQuestion: select,
          askInput: ask,
          confirmQuestion: confirm,
        },
      }),
    ).rejects.toMatchObject({ code: 'DESCRIPTION_CANCELLED' });
    expect(select).toHaveBeenCalledOnce();
    expect(select.mock.calls[0]?.[2]).toBe('stderr');
    expect(ask).toHaveBeenCalledOnce();
    expect(ask.mock.calls[0]?.[1]).toBe('stderr');
    expect(confirm).toHaveBeenCalledOnce();
    expect(confirm.mock.calls[0]?.[2]).toBe('stderr');
    expect(update).not.toHaveBeenCalled();
    expect(snapshot(root)).toEqual(before);
  });
});

import { headlessPrompts } from '../../../../src/core/headlessInteraction';
import { terminalPrompts } from '../../../../src/adapters/terminalInteraction';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../../../../src/bin/program';
import * as tty from '../../../../src/core/tty';
import { loginAccount } from '../../../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../../../src/domain/env';
import { showOnline } from '../../../../src/domain/resource/version/show';
import { writeDraft } from '../../../../src/local/draft';
import { createIdentity } from '../../../../src/local/identity';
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
        getResourceTypeInfoByCode: vi.fn(async (params: { code: string }) => ({
          ret: 0,
          errCode: 0,
          data: {
            code: params.code,
            name: '文本',
            status: 1,
            subjectType: 1,
            isTerminate: true,
            resourceConfig: { supportOptionalConfig: 1 },
          },
        })),
      },
    },
  };
});

describe('S07 show selects only a published version; every path is read-only', () => {
  let cwd: string, homeDir: string;
  let latest: string, listResponse: unknown;
  const resourceId = 'resource-show-selection';
  const requests: string[] = [];
  const info = vi.fn(async () => {
    requests.push('info');
    return { ret: 0, errCode: 0, data: { resourceId, userId: 7, status: 4, subjectType: 1, latestVersion: latest } };
  });
  const list = vi.fn(async () => {
    requests.push('list');
    return listResponse;
  });
  const detail = vi.fn(async (params: Record<string, unknown>) => {
    requests.push(`detail:${params.version}`);
    return { ret: 0, errCode: 0, data: { resourceId, version: params.version, filename: `${params.version}.txt` } };
  });
  const snapshot = (root: string): Record<string, string> => {
    const files: Record<string, string> = {};
    const walk = (dir: string) => {
      for (const name of readdirSync(dir).sort()) {
        const file = path.join(dir, name);
        if (statSync(file).isDirectory()) walk(file);
        else files[path.relative(root, file)] = readFileSync(file).toString('hex');
      }
    };
    walk(root);
    return files;
  };
  let before: Record<string, string>, homeBefore: Record<string, string>;
  const call = (extra: Record<string, unknown> = {}) =>
    showOnline({
      cwd,
      homeDir,
      prompts: terminalPrompts,
      apis: { info, getVersionListByResourceID: list, resourceVersionInfo1: detail },
      ...extra,
    } as Parameters<typeof showOnline>[0]);
  beforeEach(async () => {
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-show-selection-'));
    homeDir = mkdtempSync(path.join(tmpdir(), 'freelog-show-selection-home-'));
    applyCliEnv({ flag: 'test' });
    await loginAccount({
      cwd,
      homeDir,
      loginName: 'alice',
      password: 'synthetic',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 'synthetic' } }),
    });
    writeFileSync(path.join(cwd, 'artifact.txt'), 'unchanged');
    createIdentity(cwd, {
      subject: 'resource',
      resourceId,
      name: 'selection',
      typeCode: 'TEXT',
      filePath: 'artifact.txt',
      env: 'test',
    });
    writeDraft(cwd, 1, { fromVersion: '1.0.0', description: 'keep local draft', fileSha1: 'a'.repeat(40) });
    latest = '2.0.0';
    listResponse = {
      ret: 0,
      errCode: 0,
      data: [
        { version: '1.0.0', filename: 'old.txt' },
        { version: '2.0.0', filename: 'latest.txt' },
        { version: '1.5.0' },
      ],
    };
    requests.length = 0;
    info.mockClear();
    list.mockClear();
    detail.mockClear();
    vi.spyOn(tty, 'isInteractive').mockReturnValue(false);
    vi.spyOn(tty, 'selectQuestion').mockResolvedValue('1.0.0');
    vi.spyOn(FServiceAPI.Resource, 'info').mockImplementation(info as never);
    vi.spyOn(FServiceAPI.Resource, 'getVersionListByResourceID').mockImplementation(list as never);
    vi.spyOn(FServiceAPI.Resource, 'resourceVersionInfo1').mockImplementation(detail as never);
    before = snapshot(cwd);
    homeBefore = snapshot(homeDir);
  });
  afterEach(() => {
    expect(snapshot(cwd)).toEqual(before);
    expect(snapshot(homeDir)).toEqual(homeBefore);
    vi.restoreAllMocks();
    rmSync(cwd, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
    resetEnvForTests();
  });
  it.each([false, true])('non-TTY/yes selects latest only after its list is validated (yes=%s)', async (yes) => {
    vi.mocked(tty.isInteractive).mockReturnValue(yes);
    expect(await call({ yes })).toContain('2.0.0.txt');
    expect(requests).toEqual(['info', 'list', 'detail:2.0.0']);
    expect(list).toHaveBeenCalledExactlyOnceWith({ resourceId });
    expect(tty.selectQuestion).not.toHaveBeenCalled();
  });
  it('explicit published version bypasses the menu but never bypasses list membership', async () => {
    vi.mocked(tty.isInteractive).mockReturnValue(true);
    expect(await call({ version: '1.5.0' })).toContain('1.5.0.txt');
    expect(requests).toEqual(['info', 'list', 'detail:1.5.0']);
    expect(tty.selectQuestion).not.toHaveBeenCalled();
  });
  it('TTY defaults to latest, then newest to oldest, and reads only the selected version', async () => {
    vi.mocked(tty.isInteractive).mockReturnValue(true);
    expect(await call()).toContain('1.0.0.txt');
    expect(tty.selectQuestion).toHaveBeenCalledOnce();
    const [message, choices, output] = vi.mocked(tty.selectQuestion).mock.calls[0]!;
    expect([message, choices, output]).toEqual([
      '选择已发行版本',
      [
        { name: '2.0.0（latest） latest.txt', value: '2.0.0' },
        { name: '1.5.0', value: '1.5.0' },
        { name: '1.0.0 old.txt', value: '1.0.0' },
        { name: '取消', value: '__cancel__' },
      ],
      undefined,
    ]);
    expect(requests).toEqual(['info', 'list', 'detail:1.0.0']);
  });
  it.each(['__cancel__', 'interrupt'])('TTY %s cancels without detail or writes', async (answer) => {
    vi.mocked(tty.isInteractive).mockReturnValue(true);
    if (answer === 'interrupt') vi.mocked(tty.selectQuestion).mockRejectedValue(new Error('synthetic interrupt'));
    else vi.mocked(tty.selectQuestion).mockResolvedValue(answer);
    await expect(call()).rejects.toMatchObject({ code: 'SHOW_CANCELLED' });
    expect(detail).not.toHaveBeenCalled();
  });
  it('unpublished explicit version fails before detail', async () => {
    await expect(call({ version: '9.0.0' })).rejects.toMatchObject({ code: 'VERSION_NOT_FOUND' });
    expect(detail).not.toHaveBeenCalled();
  });
  it.each([
    { data: {} },
    { data: null },
    { data: [{ version: 'bad' }] },
    { data: [null] },
    { data: [{ version: '2.0.0' }, { version: '2.0.0' }] },
    { data: [{ version: '1.0.0' }] },
    { ret: 1, data: [{ version: '2.0.0' }] },
  ])('invalid version list %j fails before detail and prompt', async (response) => {
    listResponse = response;
    await expect(call()).rejects.toMatchObject({ code: 'VERSION_LIST_INVALID' });
    expect(detail).not.toHaveBeenCalled();
    expect(tty.selectQuestion).not.toHaveBeenCalled();
  });
  it('empty list has no published version', async () => {
    listResponse = { ret: 0, errCode: 0, data: [] };
    await expect(call()).rejects.toMatchObject({ code: 'VERSION_NOT_FOUND' });
    expect(detail).not.toHaveBeenCalled();
  });
  it('missing latest fails before list and detail', async () => {
    latest = '';
    await expect(call({ yes: true })).rejects.toMatchObject({ code: 'VERSION_NOT_FOUND' });
    expect(list).not.toHaveBeenCalled();
    expect(detail).not.toHaveBeenCalled();
  });
  it.each([false, true])('CLI forwards shared yes/json to version selection (yes=%s)', async (yes) => {
    vi.mocked(tty.isInteractive).mockReturnValue(true);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const args = ['version', 'show', '--cwd', cwd, '--env', 'test', '--json', ...(yes ? ['--yes'] : [])];
    expect(await runCli(args, { writeOut: () => {}, writeErr: () => {} })).toBe(0);
    if (yes) {
      expect(tty.selectQuestion).not.toHaveBeenCalled();
      expect(detail).toHaveBeenCalledExactlyOnceWith({ resourceId, version: '2.0.0' });
    } else {
      expect(vi.mocked(tty.selectQuestion).mock.calls[0]?.[2]).toBe(process.stderr);
      expect(detail).toHaveBeenCalledExactlyOnceWith({ resourceId, version: '1.0.0' });
    }
  });
  it('pure invocation port reaches nested version selection and preserves stderr without probing host TTY', async () => {
    const select = vi.fn(
      async (_message: string, _choices: readonly { name: string; value: string }[], _channel?: 'stdout' | 'stderr') =>
        '1.5.0',
    );
    vi.mocked(tty.isInteractive).mockImplementation(() => {
      throw new Error('HOST_TTY_MUST_NOT_BE_READ');
    });
    await expect(
      call({ json: true, prompts: { ...headlessPrompts, isInteractive: () => true, selectQuestion: select } }),
    ).resolves.toContain('1.5.0');
    expect(select).toHaveBeenCalledOnce();
    expect(select.mock.calls[0]?.[2]).toBe('stderr');
    expect(detail).toHaveBeenCalledExactlyOnceWith({ resourceId, version: '1.5.0' });
    expect(tty.selectQuestion).not.toHaveBeenCalled();
  });

  it('CLI online JSON preserves the complete version DTO, including empty and zero values, without local writes', async () => {
    const published = {
      resourceId,
      version: '1.5.0',
      filename: 'article.md',
      fileSha1: 'c'.repeat(40),
      description: '',
      customPropertyDescriptors: [
        { key: 'chapter', name: '章序', type: 'readonlyText', defaultValue: '0', remark: '' },
        { key: 'options_color', name: '配色', type: 'select', defaultValue: '', candidateItems: ['', 'blue'] },
      ],
      systemPropertyDescriptors: [{ key: 'author', insertMode: 2, valueDisplay: '' }],
      dependencies: [{ resourceId: 'image-dependency', versionRange: '^1.0.0' }],
      baseUpcastResources: [],
      authExcludedItems: [],
      // Synthetic extension verifies full serialization, not a claim about a live API sample.
      extraFact: { count: 0, enabled: false, absent: null },
    };
    const original = structuredClone(published);
    detail.mockResolvedValueOnce({ ret: 0, errCode: 0, data: published } as never);
    const output: string[] = [],
      errors: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((value) => output.push(String(value)));
    expect(
      await runCli(['version', 'show', '--version', '1.5.0', '--json', '--yes', '--cwd', cwd, '--env', 'test'], {
        writeOut: (value) => output.push(value),
        writeErr: (value) => errors.push(value),
      }),
    ).toBe(0);
    expect(output).toHaveLength(1);
    expect(JSON.parse(output[0]!)).toEqual(original);
    expect(published).toEqual(original);
    expect(errors).toEqual([]);
    expect(detail).toHaveBeenCalledExactlyOnceWith({ resourceId, version: '1.5.0' });
    expect(tty.selectQuestion).not.toHaveBeenCalled();
    expect(FServiceAPI.Resource.getResourceTypeInfoByCode).not.toHaveBeenCalled();
  });

  it('CLI local JSON returns the complete actual draft without querying the platform or changing it', async () => {
    writeDraft(cwd, 1, {
      fromVersion: '1.0.0',
      description: '',
      fileSha1: 'a'.repeat(40),
      filename: 'article.md',
      inputAttrs: [{ key: 'author', value: '' }],
      orphanedInputAttrs: [{ key: 'retired', value: '0' }],
      customPropertyDescriptors: [
        { key: 'options_color', name: '配色', type: 'select', defaultValue: '', candidateItems: ['', 'blue'] },
      ],
      dependencies: [{ resourceId: 'image-dependency', versionRange: '^1.0.0' }],
    });
    before = snapshot(cwd);
    const expected = JSON.parse(readFileSync(path.join(cwd, '.freelog/1.version.json'), 'utf8'));
    const output: string[] = [],
      errors: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((value) => output.push(String(value)));
    expect(
      await runCli(['version', 'show', '--local', '--json', '--cwd', cwd, '--env', 'test'], {
        writeOut: (value) => output.push(value),
        writeErr: (value) => errors.push(value),
      }),
    ).toBe(0);
    expect(output).toHaveLength(1);
    expect(JSON.parse(output[0]!)).toEqual(expected);
    expect(errors).toEqual([]);
    expect(requests).toEqual([]);
    expect(FServiceAPI.Resource.getResourceTypeInfoByCode).not.toHaveBeenCalled();
    expect(tty.selectQuestion).not.toHaveBeenCalled();
  });
});

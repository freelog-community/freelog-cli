import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../../../../src/bin/program';
import { loginAccount } from '../../../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../../../src/domain/env';
import { showLocal, showOnline } from '../../../../src/domain/resource/version/show';
import { readDraft, writeDraft } from '../../../../src/local/draft';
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
        getResourceTypeInfoByCode: vi.fn(),
        getVersionListByResourceID: vi.fn(),
        resourceVersionInfo1: vi.fn(),
      },
    },
  };
});

/** Compare complete owned workspace bytes so a read cannot silently normalize the draft. */
function snapshot(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const file = path.join(dir, name);
      if (statSync(file).isDirectory()) walk(file);
      else files[path.relative(root, file)] = readFileSync(file).toString('hex');
    }
  };
  walk(root);
  return files;
}

describe('version show uses human sections or one unchanged machine document', () => {
  let cwd: string;
  let homeDir: string;
  const resourceId = 'show-presentation';
  const form = [
    { key: 'author', name: '作者', type: 'readonlyText', defaultValue: '测试作者', remark: '作者说明' },
    { key: 'options_text', name: '文本配置', type: 'editableText', defaultValue: '', remark: '配置说明' },
    {
      key: 'options_select',
      name: '下拉配置',
      type: 'select',
      defaultValue: '甲',
      candidateItems: ['甲', '乙'],
      remark: '',
    },
  ];
  const version = {
    resourceId,
    version: '1.0.0',
    filename: 'theme.zip',
    fileSha1: 'a'.repeat(40),
    description: '完整版本描述',
    customPropertyDescriptors: form,
    dependencies: [{ resourceId: 'dependency-id', resourceName: 'alice/image', versionRange: '^1.2.0' }],
    systemPropertyDescriptors: [
      { key: 'emptyRaw', name: '不展示的空原值', insertMode: 1, valueDisplay: '' },
      { key: 'zero', name: '零原值', insertMode: 1, valueDisplay: 0 },
      { key: 'disabled', name: '布尔原值', insertMode: 1, valueDisplay: false },
      { key: 'tool', name: '构建工具', insertMode: 2, valueDisplay: 'vite' },
      { key: 'emptyAdditional', name: '空附加', insertMode: 2, valueDisplay: '' },
    ],
    versionProperty: { author: '测试作者', zero: 0, disabled: false, tool: 'vite' },
    platformExtra: { preserved: true },
  };
  const requests: string[] = [];
  const apis = {
    info: async () => {
      requests.push('info');
      return { ret: 0, errCode: 0, data: { resourceId, userId: 7, status: 4, subjectType: 1, latestVersion: '1.0.0' } };
    },
    getVersionListByResourceID: async () => {
      requests.push('list');
      return { ret: 0, errCode: 0, data: [{ version: '1.0.0' }] };
    },
    resourceVersionInfo1: async () => {
      requests.push('detail');
      return { ret: 0, errCode: 0, data: version };
    },
    getResourceTypeInfoByCode: async (params: { code: string }) => {
      requests.push(`type:${params.code}`);
      return {
        ret: 0,
        errCode: 0,
        data: {
          code: params.code,
          name: '主题',
          status: 1,
          subjectType: 1,
          isTerminate: true,
          resourceConfig: { supportOptionalConfig: 2 },
        },
      };
    },
  };

  beforeEach(() => {
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-show-presentation-'));
    homeDir = mkdtempSync(path.join(tmpdir(), 'freelog-show-presentation-home-'));
    applyCliEnv({ flag: 'test' });
    createIdentity(cwd, {
      subject: 'resource',
      resourceId,
      resourceName: 'alice/theme',
      name: 'theme',
      typeCode: 'RT001',
      filePath: 'dist',
      env: 'test',
    });
    writeDraft(cwd, 1, {
      fileSha1: 'b'.repeat(40),
      analyzedSha1: 'b'.repeat(40),
      filename: 'local.zip',
      description: '本地描述',
      inputAttrs: [{ key: 'tool', value: 'vite-local' }],
      customPropertyDescriptors: form,
      dependencies: [{ resourceId: 'dependency-id', versionRange: '^1.2.0' }],
      orphanedInputAttrs: [{ key: 'retired', value: '仍需保留' }],
    });
    requests.length = 0;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(cwd, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
    resetEnvForTests();
  });

  it('local human output warns about orphaned values and presents all sections without querying or changing files', () => {
    const network = [
      'info',
      'getResourceTypeInfoByCode',
      'getVersionListByResourceID',
      'resourceVersionInfo1',
    ] as const;
    for (const method of network) vi.mocked(FServiceAPI.Resource[method]).mockRejectedValue(new Error('NO_NETWORK'));
    const before = snapshot(cwd);
    const output = showLocal(cwd);
    for (const text of [
      '首版',
      '字段定义变化待处理，不能提交',
      '系统只读属性由平台解析；提交仅校验当前类型字段定义，不等待解析完成',
      '文件名：local.zip',
      'sha1：' + 'b'.repeat(40),
      '历史解析 sha1（非发行门禁）：' + 'b'.repeat(40),
      '自定义属性：',
      '作者 (author) = 测试作者',
      '作者说明',
      '系统附加属性：',
      'tool (tool) = vite-local',
      '可选配置：',
      '文本配置 (options_text)',
      '下拉配置 (options_select)',
      '甲',
      '乙',
      '依赖：',
      'dependency-id',
      '^1.2.0',
      '版本描述：',
      '无描述',
      'retired',
      '仍需保留',
    ]) {
      expect(output).toContain(text);
    }
    for (const method of network) expect(FServiceAPI.Resource[method]).not.toHaveBeenCalled();
    expect(snapshot(cwd)).toEqual(before);
  });

  it('local json returns exactly the saved draft, including orphaned values, without notices or writes', () => {
    const before = snapshot(cwd);
    expect(JSON.parse(showLocal(cwd, undefined, { json: true }))).toEqual(readDraft(cwd, 1));
    expect(snapshot(cwd)).toEqual(before);
  });

  it('the real local command forwards json and prints one unchanged document without requiring login', async () => {
    const before = snapshot(cwd);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await runCli(['version', 'show', '--local', '--json', '--cwd', cwd, '--env', 'test'])).toBe(0);
    expect(log).toHaveBeenCalledOnce();
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toEqual(readDraft(cwd, 1));
    expect(snapshot(cwd)).toEqual(before);
  });

  it('online human output uses returned system values, keeps zero/false, and puts the draft notice last', async () => {
    await loginAccount({
      cwd,
      homeDir,
      loginName: 'alice',
      password: 'synthetic',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 'synthetic' } }),
    });
    const before = snapshot(cwd);
    const output = await showOnline({ cwd, homeDir, version: '1.0.0', apis });
    for (const text of [
      '文件名：theme.zip',
      '系统 raw：',
      '零原值 (zero) = 0',
      '布尔原值 (disabled) = false',
      '构建工具 (tool) = vite',
      '空附加 (emptyAdditional) = （空）',
      '作者 (author) = 测试作者',
      'alice/image',
      '^1.2.0',
      '完整版本描述',
    ])
      expect(output).toContain(text);
    expect(output).not.toContain('不展示的空原值');
    expect(output.endsWith('本地有未提交的版本工作稿，查看请 version show --local')).toBe(true);
    expect(requests).toEqual(['info', 'list', 'detail', 'type:RT001']);
    expect(snapshot(cwd)).toEqual(before);
  });

  it('online json is the full original DTO even when a local draft exists; no display fields or extra query', async () => {
    await loginAccount({
      cwd,
      homeDir,
      loginName: 'alice',
      password: 'synthetic',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 'synthetic' } }),
    });
    const before = snapshot(cwd);
    expect(JSON.parse(await showOnline({ cwd, homeDir, version: '1.0.0', json: true, apis }))).toEqual(version);
    expect(requests).toEqual(['info', 'list', 'detail']);
    expect(snapshot(cwd)).toEqual(before);
  });

  it.each(['customPropertyDescriptors', 'systemPropertyDescriptors', 'dependencies'])(
    'online human %s refuses malformed containers and entries',
    async (field) => {
      await loginAccount({
        cwd,
        homeDir,
        loginName: 'alice',
        password: 'synthetic',
        loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 'synthetic' } }),
      });
      const before = snapshot(cwd);
      for (const value of [null, {}, [null], ['malformed']]) {
        await expect(
          showOnline({
            cwd,
            homeDir,
            version: '1.0.0',
            apis: {
              ...apis,
              resourceVersionInfo1: async () => ({ ret: 0, errCode: 0, data: { ...version, [field]: value } }),
            },
          }),
        ).rejects.toMatchObject({ code: 'VERSION_INFO_INVALID' });
        expect(snapshot(cwd)).toEqual(before);
      }
    },
  );

  it('empty local sections and empty description are explicit, without inventing platform raw values', () => {
    writeDraft(cwd, 1, {
      fromVersion: '1.0.0',
      description: '',
      inputAttrs: [],
      customPropertyDescriptors: [],
      dependencies: [],
    });
    const output = showLocal(cwd);
    for (const text of ['从 1.0.0 回显', '无文件名', '无 sha1', '没有基础属性', '没有可选配置', '没有依赖', '无描述'])
      expect(output).toContain(text);
    expect(output).not.toContain('字段定义变化待处理，不能提交');
  });

  it('online human options follow the exact type capability while json retains the historical full DTO', async () => {
    await loginAccount({
      cwd,
      homeDir,
      loginName: 'alice',
      password: 'synthetic',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 'synthetic' } }),
    });
    const getResourceTypeInfoByCode = vi.fn(async (params: { code: string }) => ({
      ret: 0,
      errCode: 0,
      data: {
        code: params.code,
        name: '主题',
        status: 1,
        subjectType: 1,
        isTerminate: true,
        supportOptionalConfig: 2,
        resourceConfig: { supportOptionalConfig: 1 },
      },
    }));
    const output = await showOnline({ cwd, homeDir, version: '1.0.0', apis: { ...apis, getResourceTypeInfoByCode } });
    expect(output).toContain('没有可选配置');
    expect(output).not.toContain('文本配置 (options_text)');
    expect(getResourceTypeInfoByCode).toHaveBeenCalledExactlyOnceWith({ code: 'RT001' });
    expect(
      JSON.parse(
        await showOnline({ cwd, homeDir, version: '1.0.0', json: true, apis: { ...apis, getResourceTypeInfoByCode } }),
      ),
    ).toEqual(version);
    expect(getResourceTypeInfoByCode).toHaveBeenCalledTimes(1);
  });

  it('online human output rejects an untrustworthy capability response without changing the saved draft', async () => {
    await loginAccount({
      cwd,
      homeDir,
      loginName: 'alice',
      password: 'synthetic',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 'synthetic' } }),
    });
    const before = snapshot(cwd);
    await expect(
      showOnline({
        cwd,
        homeDir,
        version: '1.0.0',
        apis: {
          ...apis,
          getResourceTypeInfoByCode: async () => ({
            ret: 1,
            data: { code: 'RT001', resourceConfig: { supportOptionalConfig: 2 } },
          }),
        },
      }),
    ).rejects.toMatchObject({ code: 'TYPE_RESPONSE_INVALID' });
    expect(snapshot(cwd)).toEqual(before);
  });
});

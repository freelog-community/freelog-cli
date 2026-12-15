/**
 * 发行依赖文件可用及附加字段定义，不依赖只读解析终态。
 * 平台均为明确的合成替身；不将这些断言称真实音频解析或dev发行证据。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { runCreateVersion } from '../../../../src/domain/resource/version/createVersion';
import { uploadAndAnalyze } from '../../../../src/domain/resource/version/file';
import { submitVersion } from '../../../../src/domain/resource/version/submit';
import { runUpdateVersion } from '../../../../src/domain/resource/version/updateVersion';
import { draftFilePath, readDraft, writeDraft } from '../../../../src/local/draft';
import { createIdentity, identityFilePath, readIdentity } from '../../../../src/local/identity';
import {
  filePreparationFixture,
  fileTypeFixture,
  loginDomainWorkspace,
  useDomainWorkspace,
} from '../../../helpers/domain-workspace';
import { sseEvents } from '../../../helpers/sse';

vi.mock('../../../../src/platform/api', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../../src/platform/api')>();
  return {
    ...original,
    FServiceAPI: {
      ...original.FServiceAPI,
      Resource: { ...original.FServiceAPI.Resource },
      Storage: { ...original.FServiceAPI.Storage },
    },
  };
});

const resourceId = 'podcast_resource';
const fileSha1 = '11f6ad8ec52a2984abaafd7c3b516503785c2072'; // SHA1 of the independent literal fixture "x".
const metadata = [
  { key: 'fileSize', name: '文件大小', insertMode: 1, valueDisplay: '' },
  { key: 'podcastArtist', name: '主创', insertMode: 2, valueDisplay: '' },
];

describe('只读解析未完成不阻断单资源发行', () => {
  let cwd: string;
  let homeDir: string;
  useDomainWorkspace((workspace) => {
    cwd = workspace.cwd;
    homeDir = workspace.homeDir;
  });

  async function setup() {
    await loginDomainWorkspace(cwd, homeDir);
    writeFileSync(path.join(cwd, 'tone.wav'), 'x');
    createIdentity(cwd, {
      subject: 'resource',
      resourceId,
      name: 'podcast',
      typeCode: 'RT004004',
      env: 'test',
      filePath: 'tone.wav',
    });
  }

  function apis(update = false, maxLength = 30) {
    return {
      info: vi.fn(async () => ({
        ret: 0,
        errCode: 0,
        data: {
          resourceId,
          userId: 7,
          subjectType: 1,
          status: 4,
          baseUpcastResources: [],
          ...(update ? { latestVersion: '1.0.0' } : {}),
        },
      })),
      resourceVersionInfo1: vi.fn(async () => ({
        ret: 0,
        errCode: 0,
        data: {
          resourceId,
          version: '1.0.0',
          fileSha1: 'a'.repeat(40),
          filename: 'old.wav',
          description: '原版本说明',
          systemPropertyDescriptors: [],
          customPropertyDescriptors: [],
          dependencies: [],
          baseUpcastResources: [],
          authExcludedItems: [],
        },
      })),
      getByCode: vi.fn(async ({ code }: { code: string }) => ({
        ...fileTypeFixture(code),
        data: {
          ...fileTypeFixture(code).data,
          supportOptionalConfig: 2,
          attrs: metadata.map(({ key, name }) => ({ key, name })),
        },
      })),
      // Console无SHA的filesInfo提供字段模式；故意保留空valueDisplay，不能覆盖用户输入。
      filesInfo: vi.fn(async (_params: { resourceTypeCode: string }) => ({
        ret: 0,
        errCode: 0,
        data: { metaInfoArray: metadata },
      })),
      getAttrsInfoByKey: vi.fn(async ({ key }: { key: string }) => ({
        ret: 0,
        errCode: 0,
        data: { key, format: 6, contentRule: { minLength: 0, maxLength } },
      })),
      getResourceBySha1: vi.fn(async () => ({ ret: 0, errCode: 0, data: [] })),
      fileIsExist: vi.fn(async () => ({ ret: 0, errCode: 0, data: { isExisting: true } })),
      uploadFile: vi.fn(async () => ({ ret: 0, errCode: 0, data: {} })),
      // 复现用户“处理中后EOF”：产品应根本不消费此只读解析流，不是在异常后偷偷吞错。
      filesListInfoSse: vi.fn(sseEvents({ metaAnalyzeStatus: 1, sha1: fileSha1 })),
      createVersion: vi.fn(async (_payload: Record<string, unknown>) => ({ ret: 0, errCode: 0, data: {} })),
    };
  }

  it('首版prepare在秒传后直接备稿，不等待status1流或伪写分析成功', async () => {
    await setup();
    const api = apis();
    await expect(runCreateVersion({ cwd, homeDir, prepare: true, yes: true, apis: api })).resolves.toMatchObject({
      outcome: 'prepared',
      draftRetained: true,
    });
    expect(api.filesInfo).toHaveBeenCalledWith({ resourceTypeCode: 'RT004004' });
    expect(api.filesListInfoSse).not.toHaveBeenCalled();
    expect(api.uploadFile).not.toHaveBeenCalled();
    expect(api.createVersion).not.toHaveBeenCalled();
    expect(readDraft(cwd, 1)).toMatchObject({ fileSha1, filename: 'tone.wav', analyzedSha1: null });
  });

  it.each([false, true])('首版/更新（update=%s）保留手录值、属性、配置、依赖和说明后发行', async (update) => {
    await setup();
    const descriptions = [
      { key: 'author', name: '作者', type: 'readonlyText', defaultValue: '张三', remark: '' },
      { key: 'options_mode', name: '模式', type: 'select', defaultValue: '浅色', candidateItems: ['浅色', '深色'] },
    ];
    const dependencies = [{ resourceId: 'dep_image', versionRange: '^1.0.0' }];
    writeDraft(cwd, 1, {
      ...(update ? { fromVersion: '1.0.0', description: '用户待发行说明' } : {}),
      fileSha1: 'a'.repeat(40),
      analyzedSha1: 'a'.repeat(40),
      filename: 'old.wav',
      inputAttrs: [{ key: 'podcastArtist', value: '用户主创' }],
      customPropertyDescriptors: descriptions,
      dependencies,
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    const api = apis(update);
    const common = { cwd, homeDir, yes: true, apis: api };
    const operation = update ? runUpdateVersion({ ...common, version: '1.0.1' }) : runCreateVersion(common);
    await expect(operation).resolves.toMatchObject({ outcome: 'published', draftRetained: false });
    expect(api.filesListInfoSse).not.toHaveBeenCalled();
    expect(api.createVersion).toHaveBeenCalledExactlyOnceWith({
      resourceId,
      version: update ? '1.0.1' : '1.0.0',
      fileSha1,
      filename: 'tone.wav',
      description: update ? '用户待发行说明' : '',
      inputAttrs: [{ key: 'podcastArtist', value: '用户主创' }],
      customPropertyDescriptors: descriptions,
      dependencies,
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    expect(readDraft(cwd, 1)).toBeUndefined();
  });

  it('提交有本次文件证明即可，不再要求只读解析完成标记', async () => {
    await setup();
    writeDraft(cwd, 1, { fileSha1, filename: 'tone.wav', analyzedSha1: null });
    const api = apis();
    await expect(
      submitVersion({
        cwd,
        homeDir,
        identity: readIdentity(cwd, 1),
        version: '1.0.0',
        preparation: filePreparationFixture(cwd, { userId: 7, env: 'test' }),
        apis: api,
      }),
    ).resolves.toEqual({ draftRetained: false });
    expect(api.filesListInfoSse).not.toHaveBeenCalled();
    expect(api.createVersion).toHaveBeenCalledOnce();
    expect(api.createVersion.mock.calls[0]?.[0]).not.toHaveProperty('systemPropertyDescriptors');
    expect(api.createVersion.mock.calls[0]?.[0]).not.toHaveProperty('analyzedSha1');
  });

  it.each([
    { key: 'unknownField', value: '保留', code: 'ATTR_SYSTEM_VALUE' },
    { key: 'fileSize', value: '1', code: 'ATTR_SYSTEM_READONLY' },
    { key: 'podcastArtist', value: '过长字段', code: 'ATTR_SYSTEM_VALUE' },
  ])('跳过只读解析不放过非法手录值：$key', async ({ key, value, code }) => {
    await setup();
    writeDraft(cwd, 1, { fileSha1, filename: 'tone.wav', analyzedSha1: null, inputAttrs: [{ key, value }] });
    const before = readFileSync(draftFilePath(cwd, 1));
    const api = apis(false, 1);
    await expect(
      submitVersion({
        cwd,
        homeDir,
        identity: readIdentity(cwd, 1),
        version: '1.0.0',
        preparation: filePreparationFixture(cwd, { userId: 7, env: 'test' }),
        apis: api,
      }),
    ).rejects.toMatchObject({ code });
    expect(readFileSync(draftFilePath(cwd, 1))).toEqual(before);
    expect(api.filesListInfoSse).not.toHaveBeenCalled();
    expect(api.createVersion).not.toHaveBeenCalled();
  });

  it('后台手录规则收紧时保留失效值待复核，新SHA不沿用旧分析标记', async () => {
    await setup();
    writeDraft(cwd, 1, {
      fileSha1: 'a'.repeat(40),
      analyzedSha1: 'a'.repeat(40),
      filename: 'old.wav',
      inputAttrs: [{ key: 'podcastArtist', value: '保留原值' }],
    });
    const beforeIdentity = readFileSync(identityFilePath(cwd, 1));
    const api = apis(false, 1);
    await uploadAndAnalyze({ cwd, homeDir, identity: readIdentity(cwd, 1), yes: true, apis: api });
    expect(readFileSync(identityFilePath(cwd, 1))).toEqual(beforeIdentity);
    expect(readDraft(cwd, 1)).toMatchObject({
      fileSha1,
      analyzedSha1: null,
      inputAttrs: [],
      orphanedInputAttrs: [{ key: 'podcastArtist', value: '保留原值' }],
    });
    expect(api.filesListInfoSse).not.toHaveBeenCalled();
    expect(api.createVersion).not.toHaveBeenCalled();
  });
});

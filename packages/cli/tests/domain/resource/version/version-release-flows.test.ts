import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createResource } from '../../../../src/domain/resource/create';
import { runCreateVersion } from '../../../../src/domain/resource/version/createVersion';
import { draftPull } from '../../../../src/domain/resource/version/draftPull';
import { evaluateGates } from '../../../../src/domain/resource/version/gates';
import { buildVersionPayload, submitVersion } from '../../../../src/domain/resource/version/submit';
import { runUpdateVersion } from '../../../../src/domain/resource/version/updateVersion';
import { readDraft, writeDraft } from '../../../../src/local/draft';
import { createIdentity, readIdentity } from '../../../../src/local/identity';
import { ApiResponseError } from '../../../../src/platform/api';
import {
  filePreparationFixture,
  fileTypeFixture,
  loginDomainWorkspace as login,
  useDomainWorkspace,
} from '../../../helpers/domain-workspace';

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

describe('版本首发与更新流程', () => {
  let cwd: string;
  let homeDir: string;
  useDomainWorkspace((workspace) => {
    cwd = workspace.cwd;
    homeDir = workspace.homeDir;
  });

  it.each(['relative', 'absolute'] as const)(
    'gates 与 create-version --prepare 不 POST（%s产物）',
    async (pathMode) => {
      expect(() => evaluateGates({ latestVersion: '1.0.0' }, 'create-version')).toThrow(/已经有发行版本/);
      expect(() => evaluateGates({}, 'update-version')).toThrow(/请先 create-version/);

      await login(cwd, homeDir);
      writeFileSync(path.join(cwd, 'clip.mp4'), 'x');
      await createResource({
        cwd,
        homeDir,
        title: 't',
        type: 'VIDEO',
        name: 'n',
        file: 'clip.mp4',
        yes: true,
        apis: {
          getByCode: async ({ code }) => ({
            ret: 0,
            errCode: 0,
            data: { code, name: '图片', isTerminate: true, status: 1, subjectType: 1 },
          }),
          info: async () => ({ ret: 0, errCode: 0, data: null }),
          create: async () => ({ ret: 0, errCode: 0, data: { resourceId: 'res_p' } }),
        },
      });
      const createVersion = vi.fn();
      const result = await runCreateVersion({
        cwd,
        homeDir,
        prepare: true,
        artifact: pathMode === 'absolute' ? path.join(cwd, 'clip.mp4') : 'clip.mp4',
        yes: true,
        apis: {
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: { baseUpcastResources: [], resourceId: 'res_p', userId: 7, status: 4 },
          }),
          fileIsExist: async () => ({ ret: 0, errCode: 0, data: { isExisting: true } }),
          filesInfo: async () => ({ ret: 0, errCode: 0, data: { metaInfoArray: [] } }),
          createVersion,
        },
      });
      expect(result).toEqual({ resourceId: 'res_p', outcome: 'prepared', version: null, draftRetained: true });
      expect(createVersion).toHaveBeenCalledTimes(0);
      expect(readIdentity(cwd, 1).filePath).toBe('clip.mp4');
      expect(readDraft(cwd, 1)).toEqual({
        schemaVersion: 1,
        draftKind: 'initial',
        resourceId: 'res_p',
        resourceTypeCode: 'VIDEO',
        fileSha1: '11f6ad8ec52a2984abaafd7c3b516503785c2072',
        filename: 'clip.mp4',
        analyzedSha1: null,
        description: '',
        inputAttrs: [],
        orphanedInputAttrs: [],
        customPropertyDescriptors: [],
        dependencies: [],
        baseUpcastResources: [],
        authExcludedItems: [],
      });
    },
  );

  it.each(['relative', 'absolute'] as const)(
    'create-version --yes POST 1.0.0，成功删稿（%s产物）',
    async (pathMode) => {
      await login(cwd, homeDir);
      writeFileSync(path.join(cwd, 'a.mp4'), 'x');
      await createResource({
        cwd,
        homeDir,
        title: 't',
        type: 'VIDEO',
        name: 'n',
        file: 'a.mp4',
        yes: true,
        apis: {
          getByCode: async ({ code }) => ({
            ret: 0,
            errCode: 0,
            data: { code, name: '图片', isTerminate: true, status: 1, subjectType: 1 },
          }),
          info: async () => ({ ret: 0, errCode: 0, data: null }),
          create: async () => ({ ret: 0, errCode: 0, data: { resourceId: 'res_s' } }),
        },
      });
      writeDraft(cwd, 1, {
        fileSha1: 'abc',
        filename: 'a.mp4',
        baseUpcastResources: [],
        authExcludedItems: [],
      });
      const createVersion = vi.fn(async (_payload: Record<string, unknown>) => ({ ret: 0, errCode: 0, data: {} }));
      const result = await runCreateVersion({
        cwd,
        homeDir,
        yes: true,
        artifact: pathMode === 'absolute' ? path.join(cwd, 'a.mp4') : 'a.mp4',
        apis: {
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: { baseUpcastResources: [], resourceId: 'res_s', userId: 7, status: 4 },
          }),
          fileIsExist: async () => ({ ret: 0, errCode: 0, data: { isExisting: true } }),
          filesInfo: async () => ({ ret: 0, errCode: 0, data: { metaInfoArray: [] } }),
          createVersion,
        },
      });
      expect(result).toEqual({ resourceId: 'res_s', outcome: 'published', version: '1.0.0', draftRetained: false });
      expect(createVersion).toHaveBeenCalledTimes(1);
      expect(createVersion.mock.calls[0]?.[0]).toEqual({
        resourceId: 'res_s',
        version: '1.0.0',
        fileSha1: '11f6ad8ec52a2984abaafd7c3b516503785c2072',
        filename: 'a.mp4',
        description: '',
        inputAttrs: [],
        customPropertyDescriptors: [],
        dependencies: [],
        baseUpcastResources: [],
        authExcludedItems: [],
      });
      expect(readDraft(cwd, 1)).toBeUndefined();
      expect(readIdentity(cwd, 1).filePath).toBe('a.mp4');
    },
  );

  it.each(['relative', 'absolute'] as const)('pull 后更新继承完整表单且不改源对象（%s产物）', async (pathMode) => {
    await login(cwd, homeDir);
    createIdentity(cwd, {
      subject: 'resource',
      name: 'n',
      typeCode: 'VIDEO',
      filePath: 'update.mp4',
      resourceId: 'res_u',
      env: 'test',
    });
    writeDraft(cwd, 1, {
      fromVersion: '1.0.0',
      fileSha1: 'old',
      filename: 'a.mp4',
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    // 合成读DTO沿用Console版本descriptor形状；不是线上历史不可变性的证据。
    const sourceVersion = {
      resourceId: 'res_u',
      version: '1.0.0',
      fileSha1: 'a'.repeat(40),
      filename: 'old.mp4',
      description: '上一版说明',
      systemPropertyDescriptors: [
        { key: 'fileSize', name: '文件大小', insertMode: 1, valueDisplay: '10KB' },
        { key: 'subtitle', name: '副标题', insertMode: 2, valueDisplay: '继承值' },
      ],
      customPropertyDescriptors: [
        { key: 'author', name: '作者', type: 'readonlyText', defaultValue: '张三', remark: '' },
        { key: 'options_copy', name: '文案', type: 'editableText', defaultValue: '', remark: '' },
        { key: 'options_mode', name: '模式', type: 'select', defaultValue: '浅色', candidateItems: ['浅色', '深色'] },
      ],
      dependencies: [{ resourceId: 'dep_image', resourceName: 'alice/image', versionRange: '^1.0.0' }],
      baseUpcastResources: [],
      authExcludedItems: [],
    };
    const sourceBefore = structuredClone(sourceVersion);
    const resourceVersionInfo1 = vi.fn(async () => ({ ret: 0, errCode: 0, data: sourceVersion }));
    const text = await draftPull({
      cwd,
      homeDir,
      yes: true,
      apis: {
        info: async () => ({
          ret: 0,
          errCode: 0,
          data: {
            baseUpcastResources: [],
            latestVersion: '1.0.0',
            resourceId: 'res_u',
            userId: 7,
            status: 4,
            subjectType: 1,
          },
        }),
        resourceVersionInfo1,
      },
    });
    expect(text).toContain('将覆盖本地工作稿');

    expect(sourceVersion).toEqual(sourceBefore);
    const createVersion = vi.fn(async (_payload: Record<string, unknown>) => ({ ret: 0, errCode: 0, data: {} }));
    writeFileSync(path.join(cwd, 'b.mp4'), 'new version artifact');
    await expect(
      runUpdateVersion({
        cwd,
        homeDir,
        version: '1.0.0',
        yes: true,
        apis: {
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: { baseUpcastResources: [], latestVersion: '1.0.0', resourceId: 'res_u', userId: 7, status: 4 },
          }),
          createVersion,
        },
      }),
    ).rejects.toMatchObject({ message: expect.stringContaining('线上已经是 1.0.0') });
    expect(createVersion).not.toHaveBeenCalled();
    const fileIsExist = vi.fn(async () => ({ ret: 0, errCode: 0, data: { isExisting: true } }));

    const result = await runUpdateVersion({
      cwd,
      homeDir,
      version: '1.0.1',
      yes: true,
      artifact: pathMode === 'absolute' ? path.join(cwd, 'b.mp4') : 'b.mp4',
      apis: {
        getByCode: async ({ code }) => ({
          ...fileTypeFixture(code),
          data: {
            ...fileTypeFixture(code).data,
            supportOptionalConfig: 2,
            attrs: [
              { key: 'fileSize', name: '文件大小' },
              { key: 'subtitle', name: '副标题' },
            ],
          },
        }),
        getAttrsInfoByKey: async () => ({
          ret: 0,
          errCode: 0,
          data: { key: 'subtitle', insertMode: 2, format: 6, contentRule: { maxLength: 140 } },
        }),
        info: async () => ({
          ret: 0,
          errCode: 0,
          data: { baseUpcastResources: [], latestVersion: '1.0.0', resourceId: 'res_u', userId: 7, status: 4 },
        }),
        fileIsExist,
        resourceVersionInfo1,
        filesInfo: async () => ({
          ret: 0,
          errCode: 0,
          data: {
            metaInfoArray: [
              { key: 'fileSize', name: '文件大小', insertMode: 1, valueDisplay: '20KB' },
              { key: 'subtitle', name: '副标题', insertMode: 2, valueDisplay: '解析默认值不得盖继承值' },
            ],
          },
        }),
        createVersion,
      },
    });
    expect(result).toEqual({ resourceId: 'res_u', outcome: 'published', version: '1.0.1', draftRetained: false });
    expect(createVersion).toHaveBeenCalledOnce();
    expect(createVersion.mock.calls[0]?.[0]).toEqual({
      resourceId: 'res_u',
      version: '1.0.1',
      fileSha1: '35a91e30cbf3021840c6bbb303cbc4c5ad9bd2c9',
      filename: 'b.mp4',
      description: '上一版说明',
      inputAttrs: [{ key: 'subtitle', value: '继承值' }],
      customPropertyDescriptors: [
        { key: 'author', name: '作者', type: 'readonlyText', defaultValue: '张三', remark: '' },
        { key: 'options_copy', name: '文案', type: 'editableText', defaultValue: '', remark: '' },
        { key: 'options_mode', name: '模式', type: 'select', defaultValue: '浅色', candidateItems: ['浅色', '深色'] },
      ],
      dependencies: [{ resourceId: 'dep_image', versionRange: '^1.0.0' }],
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    expect(fileIsExist).toHaveBeenCalledWith({ sha1: '35a91e30cbf3021840c6bbb303cbc4c5ad9bd2c9' });
    expect(resourceVersionInfo1).toHaveBeenCalledWith({ resourceId: 'res_u', version: '1.0.0' });
    expect(sourceVersion).toEqual(sourceBefore);
    expect(readIdentity(cwd, 1).filePath).toBe('b.mp4');
    expect(readDraft(cwd, 1)).toBeUndefined();
  });

  it('提交体构造不含上抛/排除', () => {
    const payload = buildVersionPayload({
      resourceId: 'r',
      version: '1.0.0',
      draft: {
        fileSha1: 'a',
        filename: 'a.mp4',
        baseUpcastResources: [],
        authExcludedItems: [],
      },
    });
    expect(payload.baseUpcastResources).toEqual([]);
    expect(payload.authExcludedItems).toEqual([]);
  });

  it('提交拒绝缺少msg时使用固定安全提示且稿留下', async () => {
    await login(cwd, homeDir);
    createIdentity(cwd, {
      subject: 'resource',
      name: 'n',
      typeCode: 'VIDEO',
      filePath: 'file.mp4',
      resourceId: 'res_f',
    });
    writeDraft(cwd, 1, {
      fileSha1: 'abc',
      analyzedSha1: 'abc',
      filename: 'a.mp4',
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    await expect(
      submitVersion({
        cwd,
        preparation: filePreparationFixture(cwd, { userId: 7, env: 'test' }),
        identity: readIdentity(cwd, 1),
        version: '1.0.0',
        apis: {
          createVersion: async () => {
            throw new ApiResponseError('rejected', { ret: 1, errCode: 99, field: 'filename' });
          },
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: { baseUpcastResources: [], resourceId: readIdentity(cwd, 1).resourceId, userId: 7, status: 4 },
          }),
        },
      }),
    ).rejects.toMatchObject({ message: '提交失败：平台拒绝本次版本提交' });
    expect(readDraft(cwd, 1)?.fileSha1).toBe('abc');
  });
});

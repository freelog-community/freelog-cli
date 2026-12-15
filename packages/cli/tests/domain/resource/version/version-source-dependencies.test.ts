import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { draftPull, versionDraftFromInfo } from '../../../../src/domain/resource/version/draftPull';
import { runUpdateVersion } from '../../../../src/domain/resource/version/updateVersion';
import { draftFilePath, readDraft, writeDraft } from '../../../../src/local/draft';
import { createIdentity, identityFilePath } from '../../../../src/local/identity';
import { listRemoteOperations } from '../../../../src/local/remoteOperations';
import { loginDomainWorkspace, useDomainWorkspace } from '../../../helpers/domain-workspace';

vi.mock('../../../../src/platform/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/platform/api')>();
  return {
    ...actual,
    FServiceAPI: {
      ...actual.FServiceAPI,
      Resource: { ...actual.FServiceAPI.Resource },
      Storage: { ...actual.FServiceAPI.Storage },
    },
  };
});

const badDependencies = [
  ['缺失列表', undefined],
  ['null列表', null],
  ['非数组列表', {}],
  ['null条目', [null]],
  ['缺失ID', [{ versionRange: '^1.0.0' }]],
  ['数值ID', [{ resourceId: 123, versionRange: '^1.0.0' }]],
  ['空白ID', [{ resourceId: ' ', versionRange: '^1.0.0' }]],
  ['缺失范围', [{ resourceId: 'dep' }]],
  ['空白范围', [{ resourceId: 'dep', versionRange: ' ' }]],
  ['非法范围', [{ resourceId: 'dep', versionRange: 'not-semver' }]],
  [
    '重复ID',
    [
      { resourceId: 'dep', versionRange: '^1.0.0' },
      { resourceId: 'dep', versionRange: '~2.0.0' },
    ],
  ],
  ['自身引用', [{ resourceId: 'own', versionRange: '^1.0.0' }]],
] as const;

function sourceVersion(dependencies: unknown) {
  const result: Record<string, unknown> = {
    resourceId: 'own',
    version: '1.0.0',
    fileSha1: 'a'.repeat(40),
    filename: 'remote.mp4',
    description: '线上说明',
    baseUpcastResources: [],
    authExcludedItems: [],
  };
  if (dependencies !== undefined) result.dependencies = structuredClone(dependencies);
  return result;
}

describe('DEP-06 线上依赖读DTO投影不补星号、不吞坏列表', () => {
  it.each(badDependencies)('versionDraftFromInfo拒绝%s', (_label, dependencies) => {
    const source = sourceVersion(dependencies);
    const before = structuredClone(source);
    expect(() => versionDraftFromInfo(source, '1.0.0', 'own')).toThrowError(
      expect.objectContaining({ code: 'VERSION_INFO_INVALID' }),
    );
    expect(source).toEqual(before);
  });

  it('合法依赖范围逐字保留，只投影ID和范围；显式空列表保持为空', () => {
    const source = sourceVersion([
      { resourceId: 'dep', versionRange: '>=1.0.0 <2.0.0 || 3.1.0 - 3.2.0', resourceName: 'alice/dep' },
      { resourceId: 'star', versionRange: '*', contractId: 'not-a-draft-field' },
      { resourceId: 'patch', versionRange: '~1.2.3' },
    ]);
    const before = structuredClone(source);
    expect(versionDraftFromInfo(source, '1.0.0', 'own').dependencies).toEqual([
      { resourceId: 'dep', versionRange: '>=1.0.0 <2.0.0 || 3.1.0 - 3.2.0' },
      { resourceId: 'star', versionRange: '*' },
      { resourceId: 'patch', versionRange: '~1.2.3' },
    ]);
    expect(versionDraftFromInfo(sourceVersion([]), '1.0.0', 'own').dependencies).toEqual([]);
    expect(source).toEqual(before);
  });
});

describe('DEP-06 拉稿/更新共享拒绝坏依赖，保留现有稿与身份', () => {
  let cwd: string;
  let homeDir: string;
  useDomainWorkspace((workspace) => {
    cwd = workspace.cwd;
    homeDir = workspace.homeDir;
  });
  beforeEach(async () => {
    await loginDomainWorkspace(cwd, homeDir);
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'own',
      name: 'own',
      typeCode: 'VIDEO',
      filePath: 'own.mp4',
      env: 'test',
    });
    writeFileSync(path.join(cwd, 'own.mp4'), 'isolated local artifact');
    writeDraft(cwd, 1, {
      fromVersion: '1.0.0',
      fileSha1: 'b'.repeat(40),
      filename: 'own.mp4',
      description: '完整保留旧稿',
      dependencies: [{ resourceId: 'keep', versionRange: '~4.0.0' }],
    });
  });

  const ownInfo = async () => ({
    ret: 0,
    errCode: 0,
    data: {
      resourceId: 'own',
      subjectType: 1,
      userId: 7,
      status: 4,
      latestVersion: '1.0.0',
      baseUpcastResources: [],
    },
  });
  const bytes = () => readFileSync(draftFilePath(cwd, 1));

  it.each(badDependencies.filter(([label]) => ['缺失列表', '缺失范围', '重复ID', '自身引用'].includes(label)))(
    'draftPull拒绝%s，不覆盖旧稿和身份',
    async (_label, dependencies) => {
      const before = bytes();
      const identityBefore = readFileSync(identityFilePath(cwd, 1));
      const source = sourceVersion(dependencies);
      const sourceBefore = structuredClone(source);
      await expect(
        draftPull({
          cwd,
          homeDir,
          yes: true,
          apis: { info: ownInfo, resourceVersionInfo1: async () => ({ ret: 0, errCode: 0, data: source }) },
        }),
      ).rejects.toMatchObject({ code: 'VERSION_INFO_INVALID' });
      expect(bytes()).toEqual(before);
      expect(readFileSync(identityFilePath(cwd, 1))).toEqual(identityBefore);
      expect(source).toEqual(sourceBefore);
      expect(listRemoteOperations({ homeDir, env: 'test', userId: 7 })).toEqual([]);
    },
  );

  it.each([
    ['本地缺列表', false, undefined],
    ['本地缺范围', false, [{ resourceId: 'dep' }]],
    [
      '存储重复ID',
      true,
      [
        { resourceId: 'dep', versionRange: '^1.0.0' },
        { resourceId: 'dep', versionRange: '~2.0.0' },
      ],
    ],
    ['存储自身引用', true, [{ resourceId: 'own', versionRange: '^1.0.0' }]],
  ] as const)('updateVersion自动回显拒绝%s，上传前停止且reset不丢旧稿', async (_label, native, dependencies) => {
    const before = bytes();
    const identityBefore = readFileSync(identityFilePath(cwd, 1));
    const fileIsExist = vi.fn(async () => {
      throw Object.assign(new Error('无效来源不应进入上传'), { code: 'TEST_UNEXPECTED_UPLOAD' });
    });
    const objectDetails = vi.fn(async () => {
      throw Object.assign(new Error('无效来源不应读取存储对象'), { code: 'TEST_UNEXPECTED_STORAGE_READ' });
    });
    const createVersion = vi.fn();
    await expect(
      runUpdateVersion({
        cwd,
        homeDir,
        version: '1.0.1',
        yes: true,
        reset: true,
        confirmReset: async () => true,
        ...(native ? { storageObject: 'isolated_object' } : { artifact: 'own.mp4' }),
        apis: {
          info: ownInfo,
          resourceVersionInfo1: async () => ({ ret: 0, errCode: 0, data: sourceVersion(dependencies) }),
          fileIsExist,
          objectDetails,
          createVersion,
        },
      }),
    ).rejects.toMatchObject({ code: 'VERSION_INFO_INVALID' });
    expect(fileIsExist).not.toHaveBeenCalled();
    expect(objectDetails).not.toHaveBeenCalled();
    expect(createVersion).not.toHaveBeenCalled();
    expect(bytes()).toEqual(before);
    expect(readFileSync(identityFilePath(cwd, 1))).toEqual(identityBefore);
    expect(listRemoteOperations({ homeDir, env: 'test', userId: 7 })).toEqual([]);
  });

  it.each([
    ['空列表', []],
    [
      '精确范围',
      [
        { resourceId: 'dep', versionRange: '>=1.0.0 <2.0.0' },
        { resourceId: 'star', versionRange: '*' },
      ],
    ],
  ] as const)('draftPull精确保留合法依赖%s，空列表也是明确的空', async (_label, dependencies) => {
    await draftPull({
      cwd,
      homeDir,
      yes: true,
      apis: {
        info: ownInfo,
        resourceVersionInfo1: async () => ({ ret: 0, errCode: 0, data: sourceVersion(dependencies) }),
      },
    });
    expect(readDraft(cwd, 1)?.dependencies).toEqual(dependencies);
    expect(readDraft(cwd, 1)).toMatchObject({ fromVersion: '1.0.0', description: '线上说明' });
  });
});

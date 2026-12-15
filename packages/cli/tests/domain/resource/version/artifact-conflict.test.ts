/**
 * 产物冲突必须在上传/写稿前失败，而非“先污染身份，再由下一次解析报错”。
 * 合成平台只证明本地原子性与恢复链，不代替真实dev发行或浏览器验收。
 */
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { runCreateVersion } from '../../../../src/domain/resource/version/createVersion';
import { uploadAndAnalyze } from '../../../../src/domain/resource/version/file';
import { runUpdateVersion } from '../../../../src/domain/resource/version/updateVersion';
import { draftFilePath, readDraft, writeDraft } from '../../../../src/local/draft';
import { createIdentity, identityFilePath, readIdentity } from '../../../../src/local/identity';
import { fileTypeFixture, loginDomainWorkspace, useDomainWorkspace } from '../../../helpers/domain-workspace';
import { sseResult } from '../../../helpers/sse';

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

describe('版本产物冲突失败不污染原身份和稿', () => {
  let cwd: string;
  let homeDir: string;
  useDomainWorkspace((workspace) => {
    cwd = workspace.cwd;
    homeDir = workspace.homeDir;
  });

  async function setup(aPath = 'image-a.png', bType = 'TEXT') {
    await loginDomainWorkspace(cwd, homeDir);
    for (const name of ['a', 'b']) {
      const artifact = name === 'a' ? aPath : 'image-b.png';
      mkdirSync(path.dirname(path.join(cwd, artifact)), { recursive: true });
      writeFileSync(path.join(cwd, artifact), `synthetic image ${name}`);
      createIdentity(cwd, {
        subject: 'resource',
        resourceId: `resource_${name}`,
        name,
        typeCode: name === 'b' ? bType : 'TEXT',
        env: 'test',
        filePath: artifact,
      });
    }
  }

  function apiFixture(update: boolean) {
    return {
      info: vi.fn(async () => ({
        ret: 0,
        errCode: 0,
        data: {
          resourceId: 'resource_b',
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
          resourceId: 'resource_b',
          version: '1.0.0',
          fileSha1: 'a'.repeat(40),
          filename: 'image-b.png',
          description: '源版本说明',
          systemPropertyDescriptors: [],
          customPropertyDescriptors: [],
          dependencies: [],
          baseUpcastResources: [],
          authExcludedItems: [],
        },
      })),
      getByCode: vi.fn(async ({ code }: { code: string }) => fileTypeFixture(code)),
      getResourceBySha1: vi.fn(async () => ({ ret: 0, errCode: 0, data: [] })),
      fileIsExist: vi.fn(async () => ({ ret: 0, errCode: 0, data: { isExisting: true } })),
      uploadFile: vi.fn(async () => ({ ret: 0, errCode: 0, data: {} })),
      filesListInfoSse: vi.fn(sseResult({ metaAnalyzeStatus: 2, metaInfoArray: [] })),
      filesInfo: vi.fn(async () => ({ ret: 0, errCode: 0, data: { metaInfoArray: [] } })),
      createVersion: vi.fn(async (_payload: Record<string, unknown>) => ({ ret: 0, errCode: 0, data: {} })),
    };
  }

  function snapshot(n: number) {
    const draft = draftFilePath(cwd, n);
    return {
      identity: readFileSync(identityFilePath(cwd, n)),
      draft: existsSync(draft) ? readFileSync(draft) : null,
    };
  }

  const cases = (['prepare', 'create', 'update'] as const).flatMap((entry) =>
    [false, true].flatMap((hasDraft) =>
      (['relative', 'absolute'] as const).map((pathMode) => ({ entry, hasDraft, pathMode })),
    ),
  );
  it.each(cases)('$entry已有稿=$hasDraft、$pathMode路径：拒绝占用且全部原字节不变', async (testCase) => {
    await setup();
    if (testCase.hasDraft) {
      writeDraft(cwd, 2, {
        ...(testCase.entry === 'update' ? { fromVersion: '1.0.0', description: '用户未提交说明' } : {}),
        fileSha1: 'b'.repeat(40),
        analyzedSha1: 'b'.repeat(40),
        filename: 'image-b.png',
        inputAttrs: [{ key: 'caption', value: '用户属性' }],
        orphanedInputAttrs: [{ key: 'previous', value: '待用户处理' }],
        customPropertyDescriptors: [
          { key: 'author', name: '作者', type: 'readonlyText', defaultValue: '原作者', remark: '' },
          { key: 'options_mode', name: '模式', type: 'select', defaultValue: '浅色', candidateItems: ['浅色', '深色'] },
        ],
        dependencies: [{ resourceId: 'dep_image', versionRange: '^1.0.0' }],
        baseUpcastResources: [],
        authExcludedItems: [],
      });
    }
    const a = snapshot(1);
    const b = snapshot(2);
    const apis = apiFixture(testCase.entry === 'update');
    const common = {
      cwd,
      homeDir,
      file: 'file:2.json',
      artifact: testCase.pathMode === 'absolute' ? path.join(cwd, 'image-a.png') : 'image-a.png',
      yes: true,
      apis,
    };
    const operation =
      testCase.entry === 'update'
        ? runUpdateVersion({ ...common, version: '1.0.1' })
        : runCreateVersion({ ...common, prepare: testCase.entry === 'prepare' });
    // 同时检查状态再断言错误，确保原有“正确错误码、错误副作用”也能被此例捕获。
    const error = await operation.then(
      () => null,
      (failure: unknown) => failure,
    );
    expect(snapshot(1)).toEqual(a);
    expect(snapshot(2)).toEqual(b);
    expect(error).toMatchObject({ code: 'IDENTITY_CONFLICT' });
    expect(apis.getResourceBySha1).not.toHaveBeenCalled();
    expect(apis.fileIsExist).not.toHaveBeenCalled();
    expect(apis.uploadFile).not.toHaveBeenCalled();
    expect(apis.filesListInfoSse).not.toHaveBeenCalled();
    expect(apis.createVersion).not.toHaveBeenCalled();
  });

  it('冲突后无需修盘或删稿，B原路径可继续备稿', async () => {
    await setup();
    const apis = apiFixture(false);
    const common = { cwd, homeDir, file: 'file:2.json', prepare: true, yes: true, apis };
    await expect(runCreateVersion({ ...common, artifact: 'image-a.png' })).rejects.toMatchObject({
      code: 'IDENTITY_CONFLICT',
    });
    expect(readDraft(cwd, 2)).toBeUndefined();
    await expect(runCreateVersion({ ...common, artifact: 'image-b.png' })).resolves.toEqual({
      resourceId: 'resource_b',
      outcome: 'prepared',
      version: null,
      draftRetained: true,
    });
    expect(readIdentity(cwd, 2).filePath).toBe('image-b.png');
    expect(readDraft(cwd, 2)?.filename).toBe('image-b.png');
    expect(apis.createVersion).not.toHaveBeenCalled();
  });

  it('更新冲突后可用B原路径发布新版本，说明保留且只提交一次', async () => {
    await setup();
    writeDraft(cwd, 2, {
      fromVersion: '1.0.0',
      description: 'B等待发布的说明',
      fileSha1: 'b'.repeat(40),
      filename: 'image-b.png',
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    const apis = apiFixture(true);
    const common = { cwd, homeDir, file: 'file:2.json', version: '1.0.1', yes: true, apis };
    await expect(runUpdateVersion({ ...common, artifact: 'image-a.png' })).rejects.toMatchObject({
      code: 'IDENTITY_CONFLICT',
    });
    expect(apis.createVersion).not.toHaveBeenCalled();
    await expect(runUpdateVersion({ ...common, artifact: 'image-b.png' })).resolves.toEqual({
      resourceId: 'resource_b',
      outcome: 'published',
      version: '1.0.1',
      draftRetained: false,
    });
    expect(apis.createVersion).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        resourceId: 'resource_b',
        version: '1.0.1',
        filename: 'image-b.png',
        description: 'B等待发布的说明',
      }),
    );
    expect(readIdentity(cwd, 2).filePath).toBe('image-b.png');
    expect(readIdentity(cwd, 1).filePath).toBe('image-a.png');
    expect(readDraft(cwd, 2)).toBeUndefined();
  });

  it('读取字段元数据期间另一身份改占候选文件，落盘前拒绝且不覆盖用户刚改的身份', async () => {
    await setup();
    writeFileSync(path.join(cwd, 'image-c.png'), 'free candidate at preparation start');
    const beforeB = snapshot(2);
    const apis = apiFixture(false);
    apis.filesInfo.mockImplementation(async () => {
      // 模拟不遵守CLI工程锁的人工编辑；目标B和稿没有被人工修改。
      const aFile = identityFilePath(cwd, 1);
      const a = JSON.parse(readFileSync(aFile, 'utf8')) as Record<string, unknown>;
      writeFileSync(aFile, JSON.stringify({ ...a, filePath: 'image-c.png' }));
      return { ret: 0, errCode: 0, data: { metaInfoArray: [] } };
    });
    await expect(
      uploadAndAnalyze({ cwd, homeDir, identity: readIdentity(cwd, 2), file: 'image-c.png', yes: true, apis }),
    ).rejects.toMatchObject({ code: 'IDENTITY_CONFLICT' });
    expect(apis.filesInfo).toHaveBeenCalledOnce();
    expect(apis.filesListInfoSse).not.toHaveBeenCalled();
    expect(snapshot(2)).toEqual(beforeB);
    expect(readIdentity(cwd, 1).filePath).toBe('image-c.png');
    expect(apis.createVersion).not.toHaveBeenCalled();
  });

  it('发行入口按真实路径拒绝目录别名内的同一文件，不污染逻辑路径', async () => {
    await setup('assets/image-a.png');
    // junction在Windows无符号链接特权要求，在POSIX作为目录链接；不按平台分支绕过测试。
    symlinkSync(path.join(cwd, 'assets'), path.join(cwd, 'alias'), 'junction');
    const beforeA = snapshot(1);
    const beforeB = snapshot(2);
    const apis = apiFixture(false);
    await expect(
      runCreateVersion({
        cwd,
        homeDir,
        file: 'file:2.json',
        artifact: 'alias/image-a.png',
        prepare: true,
        yes: true,
        apis,
      }),
    ).rejects.toMatchObject({ code: 'IDENTITY_CONFLICT' });
    expect(snapshot(1)).toEqual(beforeA);
    expect(snapshot(2)).toEqual(beforeB);
    expect(apis.filesListInfoSse).not.toHaveBeenCalled();
    expect(apis.fileIsExist).not.toHaveBeenCalled();
  });

  it('主题发行目录包含A已占文件时提前拒绝，不打包上传或生成B稿', async () => {
    await setup('assets/image-a.png', 'RT001');
    const beforeA = snapshot(1);
    const beforeB = snapshot(2);
    const apis = apiFixture(false);
    await expect(
      runCreateVersion({ cwd, homeDir, file: 'file:2.json', artifact: 'assets', prepare: true, yes: true, apis }),
    ).rejects.toMatchObject({ code: 'IDENTITY_CONFLICT' });
    expect(snapshot(1)).toEqual(beforeA);
    expect(snapshot(2)).toEqual(beforeB);
    expect(apis.filesListInfoSse).not.toHaveBeenCalled();
    expect(apis.fileIsExist).not.toHaveBeenCalled();
    expect(apis.uploadFile).not.toHaveBeenCalled();
  });

  it('省略artifact也检查已记录路径的真实占用，不仅校验显式换路径', async () => {
    await setup('assets/image-a.png');
    symlinkSync(path.join(cwd, 'assets'), path.join(cwd, 'alias'), 'junction');
    const bFile = identityFilePath(cwd, 2);
    const b = JSON.parse(readFileSync(bFile, 'utf8')) as Record<string, unknown>;
    writeFileSync(bFile, JSON.stringify({ ...b, filePath: 'alias/image-a.png' }));
    const beforeA = snapshot(1);
    const beforeB = snapshot(2);
    const apis = apiFixture(false);
    await expect(
      runCreateVersion({ cwd, homeDir, file: 'file:2.json', prepare: true, yes: true, apis }),
    ).rejects.toMatchObject({ code: 'IDENTITY_CONFLICT' });
    expect(snapshot(1)).toEqual(beforeA);
    expect(snapshot(2)).toEqual(beforeB);
    expect(apis.fileIsExist).not.toHaveBeenCalled();
    expect(apis.filesListInfoSse).not.toHaveBeenCalled();
  });

  it.each(['create', 'update'] as const)('%s reset已确认仍不能用冲突路径清空旧稿', async (entry) => {
    await setup();
    writeDraft(cwd, 2, {
      ...(entry === 'update' ? { fromVersion: '1.0.0', description: '未提交编辑' } : {}),
      fileSha1: 'b'.repeat(40),
      filename: 'image-b.png',
      customPropertyDescriptors: [{ key: 'author', name: '作者', type: 'readonlyText', defaultValue: '原作者' }],
      dependencies: [{ resourceId: 'dep_image', versionRange: '^1.0.0' }],
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    const beforeA = snapshot(1);
    const beforeB = snapshot(2);
    const apis = apiFixture(entry === 'update');
    const common = {
      cwd,
      homeDir,
      file: 'file:2.json',
      artifact: 'image-a.png',
      reset: true,
      confirmReset: vi.fn(async () => true),
      yes: true,
      apis,
    };
    const operation =
      entry === 'update'
        ? runUpdateVersion({ ...common, version: '1.0.1' })
        : runCreateVersion({ ...common, prepare: true });
    await expect(operation).rejects.toMatchObject({ code: 'IDENTITY_CONFLICT' });
    expect(snapshot(1)).toEqual(beforeA);
    expect(snapshot(2)).toEqual(beforeB);
    expect(apis.fileIsExist).not.toHaveBeenCalled();
    expect(apis.filesListInfoSse).not.toHaveBeenCalled();
    expect(apis.createVersion).not.toHaveBeenCalled();
  });
});

import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  truncateSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  existsSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { loginAccount } from '../../../../src/domain/account/login';
import { logoutAccount } from '../../../../src/domain/account/logout';
import { applyCliEnv, resetEnvForTests } from '../../../../src/domain/env';
import { createIdentity, readIdentity, identityFilePath } from '../../../../src/local/identity';
import { readDraft, writeDraft, draftFilePath } from '../../../../src/local/draft';
import { uploadAndAnalyze, type FileApis } from '../../../../src/domain/resource/version/file';
import { sseResult } from '../../../helpers/sse';
import { assertFileRules, storageFileBytes } from '../../../../src/domain/resource/version/fileRules';
import { readFileUsage } from '../../../../src/domain/resource/version/fileUsage';
import { headlessPrompts } from '../../../../src/core/headlessInteraction';
import { submitVersion } from '../../../../src/domain/resource/version/submit';
import { readPendingOperation } from '../../../../src/local/pendingOperation';
import { runCreateVersion } from '../../../../src/domain/resource/version/createVersion';
import { runUpdateVersion } from '../../../../src/domain/resource/version/updateVersion';

let cwd: string;
const ok = (data: unknown) => ({ ret: 0, errCode: 0, data });
function apis(config: Record<string, unknown> = {}) {
  return {
    getByCode: vi.fn(async () =>
      ok({
        code: 'TEXT',
        attrs: [],
        resourceConfig: { fileCommitMode: [1, 2], fileMaxSize: 1, fileMaxSizeUnit: 1, ...config },
      }),
    ),
    getResourceBySha1: vi.fn(async () => ok([])),
    fileIsExist: vi.fn(async () => ok([{ isExisting: true }])),
    uploadFile: vi.fn(async () => ok({})),
    filesListInfoSse: vi.fn(sseResult({ metaAnalyzeStatus: 2, metaInfoArray: [] })),
    filesInfo: vi.fn(async () => ok({ metaInfoArray: [] })),
  } satisfies FileApis;
}
beforeEach(async () => {
  cwd = mkdtempSync(path.join(os.tmpdir(), 'freelog-file-rules-'));
  applyCliEnv({ flag: 'test' });
  await loginAccount({
    cwd,
    homeDir: cwd,
    loginName: 'alice',
    password: 'synthetic',
    loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 'synthetic' } }),
  });
  writeFileSync(path.join(cwd, 'file.txt'), 'content');
  createIdentity(cwd, {
    subject: 'resource',
    resourceId: 'resource',
    name: 'resource',
    typeCode: 'TEXT',
    env: 'test',
    filePath: 'file.txt',
  });
});
afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
  resetEnvForTests();
});
it('按类型限制拒绝超大文件，即使物理文件可秒传也不探测或分析', async () => {
  truncateSync(path.join(cwd, 'file.txt'), 1024 * 1024 + 1);
  const f = apis();
  await expect(
    uploadAndAnalyze({ cwd, homeDir: cwd, identity: readIdentity(cwd, 1), yes: true, apis: f }),
  ).rejects.toMatchObject({ code: 'FILE_TOO_LARGE' });
  expect(f.fileIsExist).not.toHaveBeenCalled();
  expect(f.filesListInfoSse).not.toHaveBeenCalled();
  expect(readDraft(cwd, 1)).toBeUndefined();
});
it('类型未允许本地上传时不上传、不分析、不写稿', async () => {
  const f = apis({ fileCommitMode: [2] });
  await expect(
    uploadAndAnalyze({ cwd, homeDir: cwd, identity: readIdentity(cwd, 1), yes: true, apis: f }),
  ).rejects.toMatchObject({ code: 'FILE_SOURCE_NOT_ALLOWED' });
  expect(f.fileIsExist).not.toHaveBeenCalled();
  expect(f.filesListInfoSse).not.toHaveBeenCalled();
  expect(readDraft(cwd, 1)).toBeUndefined();
});
it.each(['rules', 'usage'] as const)('冲突%s信封不得生成文件准备证明或写稿', async (kind) => {
  const f = apis();
  const before = readFileSync(identityFilePath(cwd, 1));
  await expect(
    uploadAndAnalyze({
      cwd,
      homeDir: cwd,
      identity: readIdentity(cwd, 1),
      yes: true,
      apis: {
        ...f,
        getByCode: async () => ({ ...(await f.getByCode()), ...(kind === 'rules' ? { errcode: 2 } : {}) }),
        getResourceBySha1: async () => ({ ...ok([]), ...(kind === 'usage' ? { errcode: 2 } : {}) }),
      },
    }),
  ).rejects.toMatchObject({ code: kind === 'rules' ? 'FILE_TYPE_RULES_INVALID' : 'FILE_USAGE_INVALID' });
  expect(f.fileIsExist).not.toHaveBeenCalled();
  expect(f.uploadFile).not.toHaveBeenCalled();
  expect(f.filesInfo).not.toHaveBeenCalled();
  expect(readDraft(cwd, 1)).toBeUndefined();
  expect(readFileSync(identityFilePath(cwd, 1))).toEqual(before);
});
it.each([{ errcode: 0 }, { errCode: 0, errcode: 0 }])('合法别名规则及占用响应保留文件准备行为：%j', async (codes) => {
  const f = apis();
  const { data } = await f.getByCode();
  const result = await uploadAndAnalyze({
    cwd,
    homeDir: cwd,
    identity: readIdentity(cwd, 1),
    yes: true,
    apis: {
      ...f,
      getByCode: async () => ({ ret: 0, ...codes, data }),
      getResourceBySha1: async () => ({ ret: 0, ...codes, data: [] }),
    },
  });
  expect(result.preparation.confirmedResourceIds).toEqual([]);
  expect(readDraft(cwd, 1)?.fileSha1).toBe(result.fileSha1);
  expect(f.uploadFile).not.toHaveBeenCalled();
});
it.each([[], {}, true, { isExisting: 'false' }, { exist: false }])(
  '查重成功信封但缺少明确isExisting布尔值时不能上传或写稿：%j',
  async (data) => {
    const f = apis();
    f.fileIsExist.mockResolvedValue(ok(data));
    const before = readFileSync(identityFilePath(cwd, 1));
    await expect(
      uploadAndAnalyze({ cwd, homeDir: cwd, identity: readIdentity(cwd, 1), yes: true, apis: f }),
    ).rejects.toMatchObject({ code: 'FILE_EXIST_RESPONSE_INVALID' });
    expect(f.uploadFile).not.toHaveBeenCalled();
    expect(readDraft(cwd, 1)).toBeUndefined();
    expect(readFileSync(identityFilePath(cwd, 1))).toEqual(before);
  },
);
it('他人已经发行的相同SHA不能秒传复用', async () => {
  const f = apis();
  f.getResourceBySha1.mockResolvedValue(ok([{ userId: 8, resourceId: 'other' }]));
  await expect(
    uploadAndAnalyze({ cwd, homeDir: cwd, identity: readIdentity(cwd, 1), yes: true, apis: f }),
  ).rejects.toMatchObject({ code: 'FILE_USED_BY_OTHER' });
  expect(f.uploadFile).not.toHaveBeenCalled();
  expect(f.filesListInfoSse).not.toHaveBeenCalled();
  expect(readDraft(cwd, 1)).toBeUndefined();
});
it.each([1, 2] as const)('MiB/GiB单位%s的等于上限允许，上限加一拒绝', async (unit) => {
  const f = apis({ fileMaxSizeUnit: unit });
  const limit = 1024 * 1024 ** unit;
  await expect(assertFileRules({ typeCode: 'TEXT', source: 'local', bytes: limit, apis: f })).resolves.toBeUndefined();
  await expect(assertFileRules({ typeCode: 'TEXT', source: 'local', bytes: limit + 1, apis: f })).rejects.toMatchObject(
    { code: 'FILE_TOO_LARGE' },
  );
});
it.each([
  {},
  { systemProperty: {} },
  { systemProperty: { fileSize: -1 } },
  { systemProperty: { fileSize: '7' } },
  { systemProperty: { fileSize: 7, fileSizeUnit: 'KiB' } },
])('native大小缺失或非字节不得估算：%j', (object) => {
  expect(() => storageFileBytes(object)).toThrow(expect.objectContaining({ code: 'FILE_SIZE_INVALID' }));
});
it.each([
  { fileMaxSize: undefined },
  { fileMaxSize: 0 },
  { fileMaxSize: -1 },
  { fileMaxSize: Infinity },
  { fileMaxSizeUnit: 3 },
  { fileCommitMode: undefined },
])('缺失/非法配置不得默认放行：%j', async (config) => {
  await expect(
    assertFileRules({ typeCode: 'TEXT', source: 'local', bytes: 7, apis: apis(config) }),
  ).rejects.toMatchObject({ code: 'FILE_TYPE_RULES_INVALID' });
});
it('错误类型配置和失败信封即使夹带可用规则也拒绝', async () => {
  const f = apis();
  await expect(assertFileRules({ typeCode: 'OTHER', source: 'local', bytes: 7, apis: f })).rejects.toMatchObject({
    code: 'FILE_TYPE_RULES_INVALID',
  });
  const response = await f.getByCode();
  f.getByCode.mockResolvedValue({ ...response, errCode: 1 });
  await expect(assertFileRules({ typeCode: 'TEXT', source: 'local', bytes: 7, apis: f })).rejects.toMatchObject({
    code: 'FILE_TYPE_RULES_INVALID',
  });
});
it.each(['local', 'storage'] as const)('实际平台额外提交入口不应阻止已允许的%s', async (source) => {
  await expect(
    assertFileRules({ typeCode: 'TEXT', source, bytes: 7, apis: apis({ fileCommitMode: [3, 1, 2, 16] }) }),
  ).resolves.toBeUndefined();
  await expect(
    assertFileRules({ typeCode: 'TEXT', source, bytes: 7, apis: apis({ fileCommitMode: [3, 16] }) }),
  ).rejects.toMatchObject({ code: 'FILE_SOURCE_NOT_ALLOWED' });
});
// 合成平台终态只验证CLI准备行为，不证明真实平台会接受任意格式的发行。
it.each(['local', 'storage'] as const)('%s文件后缀未列入formats仍保留原文件并按目标类型准备', async (source) => {
  const storageSource = {
    objectId: 'object',
    bucketId: 'bucket',
    bucketName: 'bucket',
    objectName: 'file.txt',
    sha1: 'a'.repeat(40),
    ownerUserId: 7,
    env: 'test' as const,
  };
  const identity =
    source === 'local'
      ? readIdentity(cwd, 1)
      : createIdentity(cwd, {
          subject: 'resource',
          resourceId: 'native',
          name: 'native',
          typeCode: 'TEXT',
          env: 'test',
          storageSource,
        });
  const f = {
    ...apis(),
    uploadFile: vi.fn(async (_params: Record<string, unknown>) => ok({})),
    objectDetails: async () =>
      ok({ ...storageSource, userId: 7, systemProperty: { fileSize: 7, fileSizeUnit: 'bytes' } }),
    bucketDetails: async () => ok({ bucketName: 'bucket', userId: 7 }),
  };
  f.getByCode.mockResolvedValue(
    ok({
      code: 'TEXT',
      attrs: [],
      formats: ['.png'],
      resourceConfig: { fileCommitMode: [1, 2], fileMaxSize: 1, fileMaxSizeUnit: 1 },
    }),
  );
  f.fileIsExist.mockResolvedValue(ok([{ isExisting: false }]));
  const result = await uploadAndAnalyze({ cwd, homeDir: cwd, identity, yes: true, apis: f });
  const sha1 = source === 'local' ? '040f06fd774092478d450774f5ba30c5da78acc8' : storageSource.sha1;
  expect(result).toEqual({
    fileSha1: sha1,
    filename: 'file.txt',
    preparation: {
      sha1,
      bytes: 7,
      source,
      resourceId: source === 'local' ? 'resource' : 'native',
      typeCode: 'TEXT',
      userId: 7,
      env: 'test',
      confirmedResourceIds: [],
    },
  });
  expect(f.filesInfo).toHaveBeenCalledExactlyOnceWith({ resourceTypeCode: 'TEXT' });
  expect(f.filesListInfoSse).not.toHaveBeenCalled();
  expect(readDraft(cwd, identity.n)).toMatchObject({ fileSha1: sha1, filename: 'file.txt', analyzedSha1: null });
  if (source === 'local') {
    expect(f.uploadFile).toHaveBeenCalledExactlyOnceWith({ file: expect.any(File) });
    const { file } = f.uploadFile.mock.calls[0][0] as { file: File };
    expect(file.name).toBe('file.txt');
    expect(await file.text()).toBe('content');
  } else {
    expect(f.fileIsExist).not.toHaveBeenCalled();
    expect(f.uploadFile).not.toHaveBeenCalled();
  }
});
it('实际文件等于上限允许秒传并产生仅本次调用内的证明', async () => {
  truncateSync(path.join(cwd, 'file.txt'), 1024 * 1024);
  const f = apis();
  const result = await uploadAndAnalyze({ cwd, homeDir: cwd, identity: readIdentity(cwd, 1), yes: true, apis: f });
  expect(result.preparation).toMatchObject({
    bytes: 1024 * 1024,
    source: 'local',
    userId: 7,
    env: 'test',
    resourceId: 'resource',
    confirmedResourceIds: [],
  });
  expect(readDraft(cwd, 1)).not.toHaveProperty('preparation');
});
it('本人其他资源先确认，当前资源自身不重复确认', async () => {
  const f = apis();
  const confirmWrite = vi.fn(async () => 'confirmed');
  f.getResourceBySha1.mockResolvedValue(
    ok([
      { userId: 7, resourceId: 'other' },
      { userId: 7, resourceId: 'resource' },
    ]),
  );
  const result = await uploadAndAnalyze({
    cwd,
    homeDir: cwd,
    identity: readIdentity(cwd, 1),
    prompts: { ...headlessPrompts, confirmWrite },
    apis: f,
  });
  expect(confirmWrite).toHaveBeenCalledOnce();
  expect(result.preparation.confirmedResourceIds).toEqual(['other']);
});
it('本人重复使用取消则不上传、不写稿', async () => {
  const f = apis();
  f.getResourceBySha1.mockResolvedValue(ok([{ userId: 7, resourceId: 'other' }]));
  const confirmWrite = vi.fn(async () => {
    throw new Error('synthetic cancel');
  });
  await expect(
    uploadAndAnalyze({
      cwd,
      homeDir: cwd,
      identity: readIdentity(cwd, 1),
      prompts: { ...headlessPrompts, confirmWrite },
      apis: f,
    }),
  ).rejects.toThrow('synthetic cancel');
  expect(f.fileIsExist).not.toHaveBeenCalled();
  expect(readDraft(cwd, 1)).toBeUndefined();
});
it.each([null, {}, [{ userId: 0, resourceId: 'other' }], [{ userId: 7, resourceId: ' ' }], [{ userId: 7 }]])(
  '占用证据残缺不得当空：%j',
  async (data) => {
    await expect(readFileUsage({ sha1: 'a'.repeat(40), userId: 7, query: async () => ok(data) })).rejects.toMatchObject(
      { code: 'FILE_USAGE_INVALID' },
    );
  },
);
it.each([1024 * 1024, 1024 * 1024 + 1])('native对象按实际物理字节校验：%s', async (size) => {
  const source = {
    objectId: 'object',
    bucketId: 'bucket',
    bucketName: 'bucket',
    objectName: 'file.txt',
    sha1: 'a'.repeat(40),
    ownerUserId: 7,
    env: 'test' as const,
  };
  const identity = createIdentity(cwd, {
    subject: 'resource',
    resourceId: 'native',
    name: 'native',
    typeCode: 'TEXT',
    env: 'test',
    storageSource: source,
  });
  const f = {
    ...apis(),
    objectDetails: async () => ok({ ...source, userId: 7, systemProperty: { fileSize: size, fileSizeUnit: 'bytes' } }),
    bucketDetails: async () => ok({ bucketName: 'bucket', userId: 7 }),
  };
  const result = uploadAndAnalyze({ cwd, homeDir: cwd, identity, yes: true, apis: f });
  if (size > 1024 * 1024) {
    await expect(result).rejects.toMatchObject({ code: 'FILE_TOO_LARGE' });
    expect(f.filesListInfoSse).not.toHaveBeenCalled();
  } else expect((await result).preparation.bytes).toBe(size);
  expect(f.uploadFile).not.toHaveBeenCalled();
});
it('native首读内容变更再恢复，不能把B的小尺寸绑定到A的SHA', async () => {
  const source = {
    objectId: 'object',
    bucketId: 'bucket',
    bucketName: 'bucket',
    objectName: 'file.txt',
    sha1: 'a'.repeat(40),
    ownerUserId: 7,
    env: 'test' as const,
  };
  const identity = createIdentity(cwd, {
    subject: 'resource',
    resourceId: 'native',
    name: 'native',
    typeCode: 'TEXT',
    env: 'test',
    storageSource: source,
  });
  let reads = 0;
  const f = {
    ...apis(),
    objectDetails: vi.fn(async () => {
      reads += 1;
      return ok({
        ...source,
        sha1: reads === 1 ? 'b'.repeat(40) : source.sha1,
        userId: 7,
        systemProperty: { fileSize: reads === 1 ? 7 : 1024 * 1024 + 1, fileSizeUnit: 'bytes' },
      });
    }),
    bucketDetails: async () => ok({ bucketName: 'bucket', userId: 7 }),
  };
  await expect(uploadAndAnalyze({ cwd, homeDir: cwd, identity, yes: true, apis: f })).rejects.toMatchObject({
    code: 'STORAGE_SOURCE_CHANGED',
  });
  expect(f.filesListInfoSse).not.toHaveBeenCalled();
  expect(f.uploadFile).not.toHaveBeenCalled();
  expect(readDraft(cwd, identity.n)).toBeUndefined();
  expect(readPendingOperation(cwd)).toBeUndefined();
});
it('主题目录按实际ZIP大小拒绝，清理临时文件且不上传或备稿', async () => {
  mkdirSync(path.join(cwd, 'dist'));
  writeFileSync(path.join(cwd, 'dist', 'index.html'), 'x');
  const identity = createIdentity(cwd, {
    subject: 'resource',
    resourceId: 'theme',
    name: 'theme',
    typeCode: 'RT001',
    env: 'test',
    filePath: 'dist',
  });
  const f = apis();
  f.getByCode.mockResolvedValue(
    ok({ code: 'RT001', resourceConfig: { fileCommitMode: [1], fileMaxSize: 64 / 1024 / 1024, fileMaxSizeUnit: 1 } }),
  );
  const prefix = `freelog-zip-${process.pid}-`;
  const before = readdirSync(os.tmpdir())
    .filter((name) => name.startsWith(prefix))
    .sort();
  await expect(uploadAndAnalyze({ cwd, homeDir: cwd, identity, yes: true, apis: f })).rejects.toMatchObject({
    code: 'FILE_TOO_LARGE',
  });
  expect(f.fileIsExist).not.toHaveBeenCalled();
  expect(f.uploadFile).not.toHaveBeenCalled();
  expect(readDraft(cwd, identity.n)).toBeUndefined();
  expect(
    readdirSync(os.tmpdir())
      .filter((name) => name.startsWith(prefix))
      .sort(),
  ).toEqual(before);
});
it.each(['sha1', 'userId', 'env', 'typeCode'] as const)('提交proof的%s与当前目标不匹配时受控拒绝', async (field) => {
  const f = apis();
  const identity = readIdentity(cwd, 1);
  const prepared = await uploadAndAnalyze({ cwd, homeDir: cwd, identity, yes: true, apis: f });
  const preparation = { ...prepared.preparation, [field]: field === 'userId' ? 8 : 'mismatch' };
  const post = vi.fn(async () => ok({}));
  await expect(
    submitVersion({
      cwd,
      homeDir: cwd,
      identity,
      version: '1.0.0',
      preparation,
      apis: {
        ...f,
        createVersion: post,
        info: async () => ok({ resourceId: 'resource', userId: 7, status: 4, baseUpcastResources: [] }),
      },
    }),
  ).rejects.toMatchObject({ code: 'SUBMIT_FILE_PREPARATION_REQUIRED' });
  expect(post).not.toHaveBeenCalled();
  expect(readPendingOperation(cwd)).toBeUndefined();
});
it.each(['usage', 'type'] as const)('%s读取30秒超时后受控失败', async (kind) => {
  vi.useFakeTimers();
  try {
    const never = () => new Promise<never>(() => {});
    const result =
      kind === 'usage'
        ? readFileUsage({ sha1: 'a'.repeat(40), userId: 7, query: never })
        : assertFileRules({ typeCode: 'TEXT', source: 'local', bytes: 7, apis: { getByCode: never } });
    const assertion = expect(result).rejects.toMatchObject({
      code: kind === 'usage' ? 'FILE_USAGE_READ_FAILED' : 'FILE_TYPE_RULES_INVALID',
    });
    await vi.advanceTimersByTimeAsync(30_001);
    await assertion;
  } finally {
    vi.useRealTimers();
  }
});
it.each(['other-owner', 'new-self-resource', 'source-disabled', 'size-lowered', 'missing-proof'] as const)(
  '提交前重新核验%s，拒绝时零POST且保留稿',
  async (change) => {
    const f = apis();
    const identity = readIdentity(cwd, 1);
    const prepared = await uploadAndAnalyze({ cwd, homeDir: cwd, identity, yes: true, apis: f });
    const before = JSON.stringify(readDraft(cwd, 1));
    if (change === 'other-owner') f.getResourceBySha1.mockResolvedValue(ok([{ userId: 8, resourceId: 'other' }]));
    if (change === 'new-self-resource') f.getResourceBySha1.mockResolvedValue(ok([{ userId: 7, resourceId: 'new' }]));
    if (change === 'source-disabled' || change === 'size-lowered')
      f.getByCode.mockImplementation(
        apis(change === 'source-disabled' ? { fileCommitMode: [2] } : { fileMaxSize: 1 / 1024 / 1024 }).getByCode,
      );
    const post = vi.fn(async () => ok({}));
    const expected = {
      'other-owner': 'FILE_USED_BY_OTHER',
      'new-self-resource': 'FILE_USAGE_CHANGED',
      'source-disabled': 'FILE_SOURCE_NOT_ALLOWED',
      'size-lowered': 'FILE_TOO_LARGE',
      'missing-proof': 'SUBMIT_FILE_PREPARATION_REQUIRED',
    }[change];
    await expect(
      submitVersion({
        cwd,
        homeDir: cwd,
        identity,
        version: '1.0.0',
        preparation: change === 'missing-proof' ? undefined : prepared.preparation,
        apis: {
          ...f,
          createVersion: post,
          info: async () => ok({ resourceId: 'resource', userId: 7, status: 4, baseUpcastResources: [] }),
        },
      }),
    ).rejects.toMatchObject({ code: expected });
    expect(post).not.toHaveBeenCalled();
    expect(JSON.stringify(readDraft(cwd, 1))).toBe(before);
    expect(readPendingOperation(cwd)).toBeUndefined();
  },
);
it('准备中查询秒传时切换账号，不得借新账号上传', async () => {
  const f = apis();
  f.fileIsExist.mockImplementation(async () => {
    logoutAccount({ cwd, homeDir: cwd });
    await loginAccount({
      cwd,
      homeDir: cwd,
      loginName: 'bob',
      password: 'synthetic',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 8, username: 'bob', token: 'synthetic-8' } }),
    });
    return ok([{ isExisting: false }]);
  });
  await expect(
    uploadAndAnalyze({ cwd, homeDir: cwd, identity: readIdentity(cwd, 1), yes: true, apis: f }),
  ).rejects.toMatchObject({ code: 'SUBMIT_CONTEXT_CHANGED' });
  expect(f.uploadFile).not.toHaveBeenCalled();
  expect(readDraft(cwd, 1)).toBeUndefined();
});
it.each([
  ['create', 'size'],
  ['create', 'source'],
  ['create', 'owner'],
  ['update', 'size'],
  ['update', 'source'],
  ['update', 'owner'],
] as const)('%s确认reset后%s失败仍逐字节保留旧身份和稿', async (mode, failure) => {
  writeFileSync(path.join(cwd, 'file.txt'), 'content');
  if (failure === 'size') truncateSync(path.join(cwd, 'file.txt'), 1024 * 1024 + 1);
  writeDraft(cwd, 1, {
    description: `keep-${failure}`,
    fromVersion: mode === 'update' ? '1.0.0' : undefined,
    customPropertyDescriptors: [{ key: 'keep', name: 'keep', type: 'readonlyText', defaultValue: 'saved' }],
  });
  const oldIdentity = readFileSync(identityFilePath(cwd, 1));
  const oldDraft = readFileSync(draftFilePath(cwd, 1));
  const f = apis(failure === 'source' ? { fileCommitMode: [2] } : {});
  if (failure === 'owner') f.getResourceBySha1.mockResolvedValue(ok([{ userId: 8, resourceId: 'other' }]));
  const post = vi.fn(async () => ok({}));
  const confirmReset = vi.fn(async () => true);
  const api = {
    ...f,
    info: async () =>
      ok({
        resourceId: 'resource',
        subjectType: 1,
        userId: 7,
        status: 4,
        baseUpcastResources: [],
        ...(mode === 'update' ? { latestVersion: '1.0.0' } : {}),
      }),
    resourceVersionInfo1: async () =>
      ok({
        resourceId: 'resource',
        version: '1.0.0',
        fileSha1: 'a'.repeat(40),
        dependencies: [],
        customPropertyDescriptors: [],
        systemPropertyDescriptors: [],
        baseUpcastResources: [],
        authExcludedItems: [],
      }),
    createVersion: post,
  };
  const input = { cwd, homeDir: cwd, yes: true, reset: true, confirmReset, apis: api };
  await expect(
    mode === 'create' ? runCreateVersion(input) : runUpdateVersion({ ...input, bump: 'patch' }),
  ).rejects.toMatchObject({
    code:
      failure === 'size' ? 'FILE_TOO_LARGE' : failure === 'source' ? 'FILE_SOURCE_NOT_ALLOWED' : 'FILE_USED_BY_OTHER',
  });
  expect(confirmReset).toHaveBeenCalledOnce();
  expect(readFileSync(identityFilePath(cwd, 1))).toEqual(oldIdentity);
  expect(readFileSync(draftFilePath(cwd, 1))).toEqual(oldDraft);
  expect(post).not.toHaveBeenCalled();
  expect(readPendingOperation(cwd)).toBeUndefined();
});
it.each(['create', 'update'] as const)('%s原先没有稿时，文件规则失败不能预写空稿或底稿', async (mode) => {
  const f = apis({ fileCommitMode: [2] });
  const api = {
    ...f,
    info: async () =>
      ok({
        resourceId: 'resource',
        subjectType: 1,
        userId: 7,
        status: 4,
        baseUpcastResources: [],
        ...(mode === 'update' ? { latestVersion: '1.0.0' } : {}),
      }),
    resourceVersionInfo1: async () =>
      ok({
        resourceId: 'resource',
        version: '1.0.0',
        fileSha1: 'a'.repeat(40),
        dependencies: [],
        customPropertyDescriptors: [],
        systemPropertyDescriptors: [],
        baseUpcastResources: [],
        authExcludedItems: [],
      }),
  };
  const input = { cwd, homeDir: cwd, yes: true, apis: api };
  await expect(
    mode === 'create' ? runCreateVersion(input) : runUpdateVersion({ ...input, bump: 'patch' }),
  ).rejects.toMatchObject({ code: 'FILE_SOURCE_NOT_ALLOWED' });
  expect(existsSync(draftFilePath(cwd, 1))).toBe(false);
});
it.each(['create', 'update'] as const)('%s初次远端读取期间切账号，在上传和写稿前拒绝', async (mode) => {
  const before = readFileSync(identityFilePath(cwd, 1));
  const f = apis();
  const info = async () => {
    logoutAccount({ cwd, homeDir: cwd });
    await loginAccount({
      cwd,
      homeDir: cwd,
      loginName: 'bob',
      password: 'synthetic',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 8, username: 'bob', token: 'synthetic-8' } }),
    });
    return ok({
      resourceId: 'resource',
      subjectType: 1,
      userId: 7,
      status: 4,
      baseUpcastResources: [],
      ...(mode === 'update' ? { latestVersion: '1.0.0' } : {}),
    });
  };
  const input = { cwd, homeDir: cwd, yes: true, apis: { ...f, info } };
  await expect(
    mode === 'create' ? runCreateVersion(input) : runUpdateVersion({ ...input, bump: 'patch' }),
  ).rejects.toMatchObject({ code: 'SUBMIT_CONTEXT_CHANGED' });
  expect(f.fileIsExist).not.toHaveBeenCalled();
  expect(readFileSync(identityFilePath(cwd, 1))).toEqual(before);
  expect(existsSync(draftFilePath(cwd, 1))).toBe(false);
});
it.each(['create', 'update'] as const)('%s正常reset仍发行新准备的稿，不沿用旧稿字段', async (mode) => {
  writeDraft(cwd, 1, {
    fromVersion: mode === 'update' ? '1.0.0' : undefined,
    customPropertyDescriptors: [{ key: 'keep', name: 'keep', type: 'readonlyText', defaultValue: 'old' }],
  });
  const f = apis();
  const post = vi.fn(async (payload: Record<string, unknown>) => ok({ resourceId: payload.resourceId }));
  const api = {
    ...f,
    info: async () =>
      ok({
        resourceId: 'resource',
        subjectType: 1,
        userId: 7,
        status: 4,
        baseUpcastResources: [],
        ...(mode === 'update' ? { latestVersion: '1.0.0' } : {}),
      }),
    resourceVersionInfo1: async () =>
      ok({
        resourceId: 'resource',
        version: '1.0.0',
        fileSha1: 'a'.repeat(40),
        dependencies: [],
        description: 'from-base',
        customPropertyDescriptors: [],
        systemPropertyDescriptors: [],
        baseUpcastResources: [],
        authExcludedItems: [],
      }),
    createVersion: post,
  };
  const input = { cwd, homeDir: cwd, yes: true, reset: true, confirmReset: async () => true, apis: api };
  await expect(
    mode === 'create' ? runCreateVersion(input) : runUpdateVersion({ ...input, bump: 'patch' }),
  ).resolves.toEqual({
    resourceId: 'resource',
    outcome: 'published',
    version: mode === 'create' ? '1.0.0' : '1.0.1',
    draftRetained: false,
  });
  expect(post).toHaveBeenCalledOnce();
  expect(post.mock.calls[0][0].customPropertyDescriptors).toEqual([]);
  expect(readDraft(cwd, 1)).toBeUndefined();
});
it.each([
  [{ subjectType: 4 }, 'VERSION_SUBJECT_INVALID'],
  [{ userId: 8 }, 'RESOURCE_NOT_OWNER'],
  [{ status: 2 }, 'RESOURCE_FROZEN'],
] as const)('update自动读底后仍保留原pull的远端复验：%j', async (change, code) => {
  const f = apis();
  let reads = 0;
  const info = async () => {
    reads += 1;
    return ok({
      resourceId: 'resource',
      userId: 7,
      subjectType: 1,
      status: 4,
      latestVersion: '1.0.0',
      baseUpcastResources: [],
      ...(reads > 1 ? change : {}),
    });
  };
  const resourceVersionInfo1 = async () =>
    ok({
      resourceId: 'resource',
      version: '1.0.0',
      fileSha1: 'a'.repeat(40),
      dependencies: [],
      customPropertyDescriptors: [],
      baseUpcastResources: [],
      authExcludedItems: [],
    });
  await expect(
    runUpdateVersion({ cwd, homeDir: cwd, yes: true, bump: 'patch', apis: { ...f, info, resourceVersionInfo1 } }),
  ).rejects.toMatchObject({ code });
  expect(f.fileIsExist).not.toHaveBeenCalled();
  expect(readDraft(cwd, 1)).toBeUndefined();
});

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loginAccount } from '../../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { workspaceAuthPath, writeAuth } from '../../../src/local/auth';
import { headlessPrompts } from '../../../src/core/headlessInteraction';
import { CliError, normalizeCliError, reportCliError } from '../../../src/core/errors';
import { ApiResponseError } from '../../../src/platform/api';
import {
  storageOperations,
  beginStorageOperation,
  advanceStorageOperation,
} from '../../../src/local/storageOperations';
import {
  createStorageBucket,
  removeStorageBucket,
  removeStorageObject,
  recoverStorage,
  fileExists,
} from '../../../src/domain/storage/write';
import { uploadStorageObject } from '../../../src/domain/storage/upload';
import {
  listStorageObjects,
  listStorageBuckets,
  storageUsage,
  showStorageObject,
  type StorageApis,
} from '../../../src/domain/storage/read';
let homeDir: string;
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return { ...actual, openAsBlob: vi.fn(actual.openAsBlob) };
});
const ok = (data: unknown) => ({ ret: 0, errCode: 0, data: structuredClone(data) });
const bucket = (name = 'my-space') => ({
  bucketName: name,
  bucketType: 1,
  userId: 7,
  createDate: '2026-10-29T00:00:00.000Z',
  totalFileQuantity: 0,
});
const object = () => ({
  objectId: 'object-a',
  bucketId: 'bucket-a',
  bucketName: 'my-space',
  objectName: 'file.txt',
  userId: 7,
  sha1: 'a'.repeat(40),
  customPropertyDescriptors: [{ key: 'key', type: 'readonlyText', defaultValue: 'saved' }],
  dependencies: [],
  systemPropertyDescriptors: [],
  resourceTypeCode: 'RT003',
});
function fixture() {
  let buckets = [bucket()],
    obj: ReturnType<typeof object> | null = null,
    physical = false;
  const apis: StorageApis = {
    bucketList: async () => ok(buckets),
    bucketDetails: async (p) => ok(buckets.find((b) => b.bucketName === p.bucketName) ?? null),
    bucketIsExist: async (p) => ok(buckets.some((b) => b.bucketName === p.bucketName)),
    spaceStatistics: async () => ok({ storageLimit: 2147483648, totalFileSize: 0, bucketCount: buckets.length }),
    createBucket: vi.fn(async (p) => {
      const b = bucket(String(p.bucketName));
      buckets.push(b);
      return ok(b);
    }),
    deleteBucket: vi.fn(async (p) => {
      buckets = buckets.filter((b) => b.bucketName !== p.bucketName);
      return ok({});
    }),
    batchObjectList: async (p) => ok(obj && (!p.objectIds || p.objectIds === obj.objectId) ? [obj] : []),
    objectDetails: async () => ok(obj),
    objectList: async () => ok({ totalItem: obj ? 1 : 0, dataList: obj ? [obj] : [] }),
    getResourceBySha1: async () => ok([]),
    createObject: vi.fn(async (p) => {
      obj = { ...(obj ?? object()), objectName: String(p.objectName), sha1: String(p.sha1) };
      return ok(obj);
    }),
    deleteObjects: vi.fn(async () => {
      obj = null;
      return ok({});
    }),
    fileIsExist: async (p) => ok([{ sha1: p.sha1, isExisting: physical }]),
    uploadFile: vi.fn(async () => {
      physical = true;
      return ok({});
    }),
    filesListInfoSse: vi.fn(async (p) =>
      (async function* () {
        yield `data: ${JSON.stringify({ sha1: p.sha1, metaAnalyzeStatus: 2, metaInfoArray: [] })}\n\n`;
      })(),
    ),
  };
  return {
    apis,
    setBuckets: (b: ReturnType<typeof bucket>[]) => {
      buckets = b;
    },
    setObject: (o: ReturnType<typeof object> | null) => {
      obj = o;
    },
    setPhysical: (v: boolean) => {
      physical = v;
    },
    object: () => obj,
  };
}
const scope = () => ({ env: 'test' as const, userId: 7, homeDir });
const input = () => ({ cwd: homeDir, homeDir, yes: true });
function useEnv(env: 'prod' | 'test') {
  applyCliEnv({ flag: env });
  writeAuth(workspaceAuthPath(homeDir), { env, userId: 7, loginName: 'synthetic', token: 'synthetic' });
}
beforeEach(() => {
  homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-storage-'));
  useEnv('test');
  writeFileSync(path.join(homeDir, 'file.txt'), 'storage probe');
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(homeDir, { recursive: true, force: true });
  resetEnvForTests();
});

function localFailureFixture() {
  const f = fixture();
  const requests = Object.keys(f.apis).map((key) => vi.spyOn(f.apis, key as keyof StorageApis));
  const confirmWrite = vi.fn(async () => 'yes');
  return { ...f, requests, confirmWrite, prompts: { ...headlessPrompts, confirmWrite } };
}
function expectNoLocalSideEffects(f: ReturnType<typeof localFailureFixture>) {
  for (const request of f.requests) expect(request).not.toHaveBeenCalled();
  expect(f.confirmWrite).not.toHaveBeenCalled();
  expect(storageOperations(scope())).toEqual([]);
}
function expectLocalFileError(error: unknown, code: string, filename: string, hint: string) {
  // Missing files have an explicit public classification; local unreadable remains an unregistered safe error.
  const expectedFailures: Record<string, { exitCode: number; category: string }> = {
    STORAGE_FILE_NOT_FOUND: { exitCode: 4, category: 'not_found' },
    STORAGE_FILE_UNREADABLE: { exitCode: 1, category: 'other' },
  };
  const expected = expectedFailures[code];
  expect(expected).toBeDefined();
  const safe = normalizeCliError(error);
  expect(safe.code).toBe(code);
  expect(safe.message).toContain(JSON.stringify(filename));
  expect(safe.message).toContain(hint);
  expect(safe.message).not.toMatch(/结果.*(?:未知|核验)|勿重复|不要重发|synthetic-private/u);
  const writeOut = vi.fn(),
    writeErr = vi.fn();
  expect(reportCliError(error, ['--json'], { writeOut, writeErr })).toBe(expected!.exitCode);
  expect(writeErr).not.toHaveBeenCalled();
  expect(writeOut).toHaveBeenCalledTimes(1);
  expect(JSON.parse(writeOut.mock.calls[0]![0])).toEqual({
    code,
    message: safe.message,
    category: expected!.category,
    outcome: 'error',
  });
  expect(reportCliError(error, [], { writeOut, writeErr })).toBe(expected!.exitCode);
  expect(writeErr).toHaveBeenCalledExactlyOnceWith(`${safe.message}\n`);
}

it.each([
  ['中文空格相对路径', false],
  ['中文空格绝对路径', false],
  ['父路径为文件', false],
  ['中文空格相对路径', true],
  ['中文空格绝对路径', true],
  ['父路径为文件', true],
])('初次本地读取缺文件：%s，replace=%s，明确错误且零远端副作用', async (scenario, replace) => {
  const f = localFailureFixture();
  const relative = path.join('中文 父目录', '不存在 文件.txt');
  if (scenario === '父路径为文件') writeFileSync(path.join(homeDir, '中文 父目录'), 'not a directory');
  const filename = path.resolve(homeDir, relative);
  const reads = vi.spyOn(fs, 'createReadStream');
  const error: unknown = await uploadStorageObject({
    ...input(),
    path: scenario === '中文空格绝对路径' ? filename : relative,
    bucket: 'my-space',
    replace,
    apis: f.apis,
    prompts: f.prompts,
  }).catch((error: unknown) => error);
  expectNoLocalSideEffects(f);
  expect(reads).not.toHaveBeenCalled();
  expectLocalFileError(error, 'STORAGE_FILE_NOT_FOUND', filename, '检查路径');
});

it.each([
  ['EACCES', 'STORAGE_FILE_UNREADABLE', '检查权限'],
  ['EPERM', 'STORAGE_FILE_UNREADABLE', '检查权限'],
  ['ENOTDIR', 'STORAGE_FILE_NOT_FOUND', '检查路径'],
])('初次本地读取 stat %s：受控错误安全映射且不开始哈希', async (code, expected, hint) => {
  const f = localFailureFixture();
  const filename = path.join(homeDir, 'file.txt');
  const reads = vi.spyOn(fs, 'createReadStream');
  vi.spyOn(fs, 'statSync').mockImplementationOnce(() => {
    throw Object.assign(new Error('synthetic-private native message'), {
      code,
      path: 'synthetic-private wrong path',
      config: { token: 'synthetic-private fake token' },
    });
  });
  const error: unknown = await uploadStorageObject({
    ...input(),
    path: filename,
    bucket: 'my-space',
    apis: f.apis,
    prompts: f.prompts,
  }).catch((error: unknown) => error);
  expectNoLocalSideEffects(f);
  expect(reads).not.toHaveBeenCalled();
  expectLocalFileError(error, expected, filename, hint);
});

it.each(['EACCES', 'EPERM'])('初次本地读取 stream %s：stat成功后读取拒绝仍给权限提示', async (code) => {
  const f = localFailureFixture();
  const filename = path.join(homeDir, 'file.txt');
  const denied = Object.assign(new Error('synthetic-private read error'), { code });
  const createReadStream = fs.createReadStream;
  vi.spyOn(fs, 'createReadStream').mockImplementationOnce(() => {
    const stream = createReadStream(filename);
    stream.destroy(denied);
    return stream;
  });
  const error: unknown = await uploadStorageObject({
    ...input(),
    path: filename,
    bucket: 'my-space',
    replace: true,
    apis: f.apis,
    prompts: f.prompts,
  }).catch((error: unknown) => error);
  expectNoLocalSideEffects(f);
  expectLocalFileError(error, 'STORAGE_FILE_UNREADABLE', filename, '检查权限');
});

it('本地目录保持STORAGE_FILE_INVALID且不开始哈希、确认或远端操作', async () => {
  const f = localFailureFixture();
  const filename = path.join(homeDir, '中文 目录');
  mkdirSync(filename);
  const reads = vi.spyOn(fs, 'createReadStream');
  await expect(
    uploadStorageObject({ ...input(), path: filename, bucket: 'my-space', apis: f.apis, prompts: f.prompts }),
  ).rejects.toMatchObject({ code: 'STORAGE_FILE_INVALID' });
  expectNoLocalSideEffects(f);
  expect(reads).not.toHaveBeenCalled();
});

it.each([
  ['stat', 'EIO'],
  ['stream', 'EIO'],
  ['stream', 'ENOENT'],
  ['stream', 'ENOTDIR'],
])('不适用初次分类的本地%s异常%s保留全局安全兜底且不泄漏原异常', async (stage, code) => {
  const f = localFailureFixture();
  const filename = path.join(homeDir, 'file.txt');
  const unknown = Object.assign(new Error('synthetic-private unexpected local failure'), { code });
  const createReadStream = fs.createReadStream;
  if (stage === 'stat')
    vi.spyOn(fs, 'statSync').mockImplementationOnce(() => {
      throw unknown;
    });
  else
    vi.spyOn(fs, 'createReadStream').mockImplementationOnce(() => {
      const stream = createReadStream(filename);
      stream.destroy(unknown);
      return stream;
    });
  const error: unknown = await uploadStorageObject({
    ...input(),
    path: filename,
    bucket: 'my-space',
    apis: f.apis,
    prompts: f.prompts,
  }).catch((error: unknown) => error);
  expect(error).toBe(unknown);
  expect(normalizeCliError(error).code).toBe('CLI_UNEXPECTED_ERROR');
  expect(JSON.stringify(normalizeCliError(error))).not.toContain('synthetic-private');
  expectNoLocalSideEffects(f);
});

it('确认后文件消失不冒称初次未找到，维持后期安全出口', async () => {
  const f = fixture();
  const error: unknown = await uploadStorageObject({
    ...input(),
    path: 'file.txt',
    bucket: 'my-space',
    apis: f.apis,
    prompts: {
      ...headlessPrompts,
      confirmWrite: async () => {
        fs.unlinkSync(path.join(homeDir, 'file.txt'));
        return 'yes';
      },
    },
  }).catch((error: unknown) => error);
  expect(normalizeCliError(error).code).toBe('CLI_UNEXPECTED_ERROR');
  expect(f.apis.uploadFile).not.toHaveBeenCalled();
  expect(f.apis.createObject).not.toHaveBeenCalled();
  expect(storageOperations(scope())).toEqual([]);
});

it('已发送上传后文件消失仍为未知写入并保留sending-file意图', async () => {
  const f = fixture();
  f.apis.uploadFile = vi.fn(async () => {
    fs.unlinkSync(path.join(homeDir, 'file.txt'));
    return ok({});
  });
  await expect(
    uploadStorageObject({ ...input(), path: 'file.txt', bucket: 'my-space', apis: f.apis }),
  ).rejects.toMatchObject({ code: 'STORAGE_WRITE_UNKNOWN' });
  expect(f.apis.uploadFile).toHaveBeenCalledOnce();
  expect(f.apis.createObject).not.toHaveBeenCalled();
  expect(storageOperations(scope())).toEqual([expect.objectContaining({ action: 'upload', stage: 'sending-file' })]);
});

it('查询本人空间和真实容量字段，不要求作者N.json', async () => {
  const f = fixture();
  expect(await listStorageBuckets({ ...input(), apis: f.apis })).toEqual([bucket()]);
  expect(await storageUsage({ ...input(), apis: f.apis })).toMatchObject({
    storageLimit: 2147483648,
    totalFileSize: 0,
  });
});
it.each(['BAD SPACE', '-abcd', 'x'.repeat(64)])('坏空间名%s在写之前拒绝', async (name) => {
  const f = fixture();
  await expect(createStorageBucket({ ...input(), name, apis: f.apis })).rejects.toThrow();
  expect(f.apis.createBucket).not.toHaveBeenCalled();
});
it('空间创建提醒不可改名并二次查重，成功读回后清记录', async () => {
  const f = fixture();
  const result = await createStorageBucket({ ...input(), name: 'new-space', apis: f.apis });
  expect(result.bucketName).toBe('new-space');
  expect(f.apis.createBucket).toHaveBeenCalledExactlyOnceWith({ bucketName: 'new-space' });
  expect(storageOperations(scope())).toEqual([]);
});
it('五个空间阻止新建', async () => {
  const f = fixture();
  f.setBuckets(Array.from({ length: 5 }, (_, n) => bucket(`space-${n}`)));
  await expect(createStorageBucket({ ...input(), name: 'new-space', apis: f.apis })).rejects.toMatchObject({
    code: 'STORAGE_BUCKET_LIMIT',
  });
  expect(f.apis.createBucket).not.toHaveBeenCalled();
});
it('未知创建阻止另一名称空间创建，恢复不重发', async () => {
  const f = fixture();
  f.apis.createBucket = vi.fn(async () => {
    throw new Error('synthetic transport');
  });
  await expect(createStorageBucket({ ...input(), name: 'new-space', apis: f.apis })).rejects.toMatchObject({
    code: 'STORAGE_WRITE_UNKNOWN',
  });
  const other = path.join(homeDir, 'other');
  mkdirSync(other);
  await loginAccount({
    cwd: other,
    homeDir,
    loginName: 'synthetic',
    password: 'synthetic',
    loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'synthetic', token: 'synthetic' } }),
  });
  await expect(
    createStorageBucket({ ...input(), cwd: other, name: 'other-space', apis: f.apis }),
  ).rejects.toMatchObject({ code: 'STORAGE_PENDING' });
  const r = storageOperations(scope())[0]!;
  expect(await recoverStorage({ ...input(), operationId: r.id, apply: true, apis: f.apis })).toMatchObject({
    closed: false,
    confirmed: false,
  });
  expect(f.apis.createBucket).toHaveBeenCalledTimes(1);
});
it('取消不发送任何创建或落盘', async () => {
  const f = fixture();
  await expect(
    createStorageBucket({ ...input(), yes: false, name: 'new-space', apis: f.apis, prompts: headlessPrompts }),
  ).rejects.toThrow();
  expect(f.apis.createBucket).not.toHaveBeenCalled();
  expect(storageOperations(scope())).toEqual([]);
});
it('列表坏信封不当空空间', async () => {
  const f = fixture();
  f.apis.bucketList = async () => ({ ret: 0, errCode: 7, data: [] });
  await expect(createStorageBucket({ ...input(), name: 'new-space', apis: f.apis })).rejects.toThrow();
  expect(f.apis.createBucket).not.toHaveBeenCalled();
});
it('外来空间不能读取或写入', async () => {
  const f = fixture();
  f.apis.bucketList = async () => ok([{ ...bucket(), userId: 99 }]);
  await expect(listStorageBuckets({ ...input(), apis: f.apis })).rejects.toMatchObject({ code: 'STORAGE_NOT_OWNED' });
});
it('分页残缺不冒充完整数据', async () => {
  const f = fixture();
  f.apis.objectList = async () => ok({ totalItem: 3, dataList: [] });
  await expect(listStorageObjects({ ...input(), bucket: 'my-space', apis: f.apis })).rejects.toMatchObject({
    code: 'STORAGE_PAGE_INVALID',
  });
});
it('空间非空禁止删除', async () => {
  const f = fixture();
  f.setObject(object());
  await expect(removeStorageBucket({ ...input(), name: 'my-space', apis: f.apis })).rejects.toMatchObject({
    code: 'STORAGE_BUCKET_NOT_EMPTY',
  });
  expect(f.apis.deleteBucket).not.toHaveBeenCalled();
});
it('确认后同名空间重建禁止删除', async () => {
  const f = fixture();
  await expect(
    removeStorageBucket({
      ...input(),
      name: 'my-space',
      apis: f.apis,
      prompts: {
        ...headlessPrompts,
        confirmWrite: async () => {
          f.setBuckets([{ ...bucket(), createDate: '2026-10-29T01:00:00.000Z' }]);
          return 'yes';
        },
      },
    }),
  ).rejects.toMatchObject({ code: 'STORAGE_CHANGED' });
  expect(f.apis.deleteBucket).not.toHaveBeenCalled();
});
it('空空间可删除，读回不存在后清记录', async () => {
  const f = fixture();
  expect(await removeStorageBucket({ ...input(), name: 'my-space', apis: f.apis })).toMatchObject({ removed: true });
  expect(storageOperations(scope())).toEqual([]);
});
it.each(['prod', 'test'] as const)('%s 删除对象只提交精确对象删除', async (env) => {
  useEnv(env);
  const f = fixture();
  f.setObject(object());
  expect(await removeStorageObject({ ...input(), objectId: 'object-a', apis: f.apis })).toMatchObject({
    removed: true,
  });
  expect(f.apis.deleteObjects).toHaveBeenCalledExactlyOnceWith({ bucketName: 'my-space', objectIds: 'object-a' });
});
it('所有者错误的对象拒绝', async () => {
  const f = fixture();
  f.apis.batchObjectList = async () => ok([{ ...object(), userId: 99 }]);
  await expect(showStorageObject({ ...input(), apis: f.apis }, 'object-a')).rejects.toMatchObject({
    code: 'STORAGE_OBJECT_INVALID',
  });
});
it('同名默认拒绝且不上传字节', async () => {
  const f = fixture();
  f.setObject(object());
  await expect(
    uploadStorageObject({ ...input(), path: 'file.txt', bucket: 'my-space', apis: f.apis }),
  ).rejects.toMatchObject({ code: 'STORAGE_OBJECT_EXISTS' });
  expect(f.apis.uploadFile).not.toHaveBeenCalled();
});

it('超过200MiB在平台读取、上传和持久意图之前拒绝', async () => {
  const f = fixture();
  const file = path.join(homeDir, 'file.txt');
  fs.truncateSync(file, 200 * 1024 * 1024 + 1);
  const read = vi.spyOn(f.apis, 'bucketDetails');
  await expect(uploadStorageObject({ ...input(), path: file, bucket: 'my-space', apis: f.apis })).rejects.toMatchObject(
    { code: 'STORAGE_FILE_TOO_LARGE' },
  );
  expect(read).not.toHaveBeenCalled();
  expect(f.apis.uploadFile).not.toHaveBeenCalled();
  expect(f.apis.createObject).not.toHaveBeenCalled();
  expect(storageOperations(scope())).toEqual([]);
});

it('等于200MiB仍进入正常同名检查，不误判超限', async () => {
  const f = fixture();
  fs.truncateSync(path.join(homeDir, 'file.txt'), 200 * 1024 * 1024);
  f.setObject(object());
  await expect(
    uploadStorageObject({ ...input(), path: 'file.txt', bucket: 'my-space', apis: f.apis }),
  ).rejects.toMatchObject({ code: 'STORAGE_OBJECT_EXISTS' });
  expect(f.apis.uploadFile).not.toHaveBeenCalled();
});

it.each([
  ['my photo?.txt', 'my_photo_.txt'],
  ['a  @#$😀b.txt', 'a_b.txt'],
  ['中文文件.txt', '中文文件.txt'],
  ['a__b.txt', 'a__b.txt'],
])('规范化显式对象名，实际File和对象提交一致：%s', async (name, expected) => {
  const f = fixture();
  const warn = vi.fn();
  const confirmWrite = vi.fn(async (preview: string) => preview);
  const result = await uploadStorageObject({
    ...input(),
    path: 'file.txt',
    bucket: 'my-space',
    name,
    reporter: { log: vi.fn(), warn, error: vi.fn() },
    prompts: { ...headlessPrompts, confirmWrite },
    apis: f.apis,
  });
  expect(result.objectName).toBe(expected);
  expect(f.apis.createObject).toHaveBeenCalledWith(expect.objectContaining({ objectName: expected }));
  const sent = vi.mocked(f.apis.uploadFile!).mock.calls[0][0].file as File;
  expect(sent.name).toBe(expected);
  if (name !== expected) {
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(JSON.stringify(name)));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(JSON.stringify(expected)));
    expect(JSON.parse(confirmWrite.mock.calls[0][0])).toMatchObject({ originalName: name, name: expected });
  } else expect(warn).not.toHaveBeenCalled();
  expect(storageOperations(scope())).toEqual([]);
});

it.each(['explicit', 'basename'])('最终对象名超过60时在任何请求前拒绝：%s', async (source) => {
  const f = fixture();
  const name = `${'a'.repeat(57)}.txt`;
  const file = source === 'basename' ? name : 'file.txt';
  if (source === 'basename') writeFileSync(path.join(homeDir, file), 'storage probe');
  const bucketDetails = vi.spyOn(f.apis, 'bucketDetails');
  await expect(
    uploadStorageObject({
      ...input(),
      path: file,
      bucket: 'my-space',
      ...(source === 'explicit' ? { name } : {}),
      apis: f.apis,
    }),
  ).rejects.toMatchObject({ code: 'STORAGE_OBJECT_NAME' });
  expect(bucketDetails).not.toHaveBeenCalled();
  expect(f.apis.uploadFile).not.toHaveBeenCalled();
  expect(f.apis.createObject).not.toHaveBeenCalled();
  expect(storageOperations(scope())).toEqual([]);
});

it.each([`${'a'.repeat(56)}.txt`, `${'@'.repeat(70)}.txt`])('最终名60字符或规范化后缩短仍允许：%s', async (name) => {
  const f = fixture();
  const result = await uploadStorageObject({ ...input(), path: 'file.txt', bucket: 'my-space', name, apis: f.apis });
  expect(result.objectName).toBe(name.startsWith('@') ? '_.txt' : name);
});

it('默认basename也规范化，但不改本地文件名', async () => {
  const f = fixture();
  const file = path.join(homeDir, 'my photo😀.txt');
  writeFileSync(file, 'storage probe');
  const result = await uploadStorageObject({ ...input(), path: file, bucket: 'my-space', apis: f.apis });
  expect(result.objectName).toBe('my_photo_.txt');
  expect(fs.existsSync(file)).toBe(true);
});

it('以规范化后的名称查重，冲突时零上传且不建新意图', async () => {
  const f = fixture();
  f.setObject({ ...object(), objectName: 'my_photo.txt' });
  await expect(
    uploadStorageObject({ ...input(), path: 'file.txt', bucket: 'my-space', name: 'my photo.txt', apis: f.apis }),
  ).rejects.toMatchObject({ code: 'STORAGE_OBJECT_EXISTS' });
  expect(f.apis.uploadFile).not.toHaveBeenCalled();
  expect(f.apis.createObject).not.toHaveBeenCalled();
  expect(storageOperations(scope())).toEqual([]);
});

it('规范化后的显式覆盖保留对象ID与元数据', async () => {
  const f = fixture();
  const before = { ...object(), objectName: 'my_photo.txt' };
  f.setObject(before);
  const after = await uploadStorageObject({
    ...input(),
    path: 'file.txt',
    bucket: 'my-space',
    name: 'my photo.txt',
    replace: true,
    apis: f.apis,
  });
  expect(after).toMatchObject({
    objectId: before.objectId,
    customPropertyDescriptors: before.customPropertyDescriptors,
    objectName: before.objectName,
  });
});

it('名称规范化后取消确认仍零上传、零对象写入且无未决记录', async () => {
  const f = fixture();
  const confirmWrite = vi.fn(async () => {
    throw new Error('synthetic confirmation cancelled');
  });
  await expect(
    uploadStorageObject({
      ...input(),
      yes: false,
      path: 'file.txt',
      bucket: 'my-space',
      name: 'my photo.txt',
      prompts: { ...headlessPrompts, confirmWrite },
      apis: f.apis,
    }),
  ).rejects.toThrow('synthetic confirmation cancelled');
  expect(confirmWrite).toHaveBeenCalledOnce();
  expect(f.apis.uploadFile).not.toHaveBeenCalled();
  expect(f.apis.createObject).not.toHaveBeenCalled();
  expect(storageOperations(scope())).toEqual([]);
});

it.each([
  '',
  '.',
  '..',
  'nested/file.txt',
  'nested\\file.txt',
  `bad${String.fromCharCode(0)}name`,
  `bad${String.fromCharCode(31)}name`,
])('非法对象名在请求之前拒绝：%j', async (name) => {
  const f = fixture();
  await expect(
    uploadStorageObject({ ...input(), path: 'file.txt', bucket: 'my-space', name, apis: f.apis }),
  ).rejects.toMatchObject({ code: 'STORAGE_OBJECT_NAME' });
  expect(f.apis.uploadFile).not.toHaveBeenCalled();
  expect(f.apis.createObject).not.toHaveBeenCalled();
  expect(storageOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
});
it('新上传真实File，SHA1精确且四阶段完成后清记录', async () => {
  const f = fixture();
  const result = await uploadStorageObject({ ...input(), path: 'file.txt', bucket: 'my-space', apis: f.apis });
  expect(result.sha1).toBe(createHash('sha1').update('storage probe').digest('hex'));
  expect(f.apis.uploadFile).toHaveBeenCalledTimes(1);
  const arg = vi.mocked(f.apis.uploadFile!).mock.calls[0]![0].file as File;
  expect(arg.name).toBe('file.txt');
  expect(await arg.text()).toBe('storage probe');
  expect(storageOperations(scope())).toEqual([]);
});
it('已存在物理文件不重复上传，但仍建立对象', async () => {
  const f = fixture();
  f.setPhysical(true);
  await uploadStorageObject({ ...input(), path: 'file.txt', bucket: 'my-space', apis: f.apis });
  expect(f.apis.uploadFile).not.toHaveBeenCalled();
  expect(f.apis.createObject).toHaveBeenCalledTimes(1);
});
it('显式replace保留对象ID和自定义元数据', async () => {
  const f = fixture();
  f.setObject(object());
  const result = await uploadStorageObject({
    ...input(),
    path: 'file.txt',
    bucket: 'my-space',
    replace: true,
    apis: f.apis,
  });
  expect(result.objectId).toBe('object-a');
  expect(result.customPropertyDescriptors).toEqual(object().customPropertyDescriptors);
});
it('确认后本地文件变化，上传前拒绝', async () => {
  const f = fixture();
  await expect(
    uploadStorageObject({
      ...input(),
      path: 'file.txt',
      bucket: 'my-space',
      apis: f.apis,
      prompts: {
        ...headlessPrompts,
        confirmWrite: async () => {
          writeFileSync(path.join(homeDir, 'file.txt'), 'changed');
          return 'yes';
        },
      },
    }),
  ).rejects.toMatchObject({ code: 'STORAGE_FILE_CHANGED' });
  expect(f.apis.uploadFile).not.toHaveBeenCalled();
});
it('物理上传未知，恢复只确认物理阶段不创建对象', async () => {
  const f = fixture();
  f.apis.uploadFile = vi.fn(async () => {
    f.setPhysical(true);
    throw new Error('synthetic transport');
  });
  await expect(
    uploadStorageObject({ ...input(), path: 'file.txt', bucket: 'my-space', apis: f.apis }),
  ).rejects.toMatchObject({ code: 'STORAGE_WRITE_UNKNOWN' });
  const r = storageOperations(scope())[0]!;
  expect(r.stage).toBe('sending-file');
  expect(await recoverStorage({ ...input(), operationId: r.id, apply: true, apis: f.apis })).toMatchObject({
    closed: true,
    outcome: 'physical-file-exists-object-not-created',
  });
  expect(f.apis.createObject).not.toHaveBeenCalled();
  expect(f.apis.uploadFile).toHaveBeenCalledTimes(1);
});
it('对象创建未知且不存在，不清记录也不重发', async () => {
  const f = fixture();
  f.apis.createObject = vi.fn(async () => {
    throw new Error('synthetic transport');
  });
  await expect(
    uploadStorageObject({ ...input(), path: 'file.txt', bucket: 'my-space', apis: f.apis }),
  ).rejects.toThrow();
  const r = storageOperations(scope())[0]!;
  expect(await recoverStorage({ ...input(), operationId: r.id, apply: true, apis: f.apis })).toMatchObject({
    closed: false,
  });
  expect(f.apis.createObject).toHaveBeenCalledTimes(1);
});
it('生产文件已上传但对象写入响应丢失，精确核验并仅清理生产记录', async () => {
  const f = fixture();
  const dev = { ...scope(), env: 'dev' as const };
  const devRecord = beginStorageOperation(dev, { action: 'bucket-create', bucketName: 'my-space' });
  useEnv('prod');
  const prod = { ...scope(), env: 'prod' as const };
  const create = f.apis.createObject!;
  f.apis.createObject = vi.fn(async (params) => {
    await create(params);
    throw new Error('synthetic response lost');
  });
  await expect(
    uploadStorageObject({ ...input(), path: 'file.txt', bucket: 'my-space', apis: f.apis }),
  ).rejects.toMatchObject({ code: 'STORAGE_WRITE_UNKNOWN' });
  const [pending] = storageOperations(prod);
  expect(pending).toMatchObject({ env: 'prod', stage: 'sending-object', objectName: 'file.txt' });
  expect(await recoverStorage({ ...input(), apis: f.apis })).toEqual({ operations: [pending] });
  const recovery = { ...input(), operationId: pending!.id, apis: f.apis };
  await expect(recoverStorage(recovery)).resolves.toMatchObject({ confirmed: true, closed: false });
  expect(storageOperations(prod)).toEqual([pending]);
  await expect(recoverStorage({ ...recovery, apply: true })).resolves.toMatchObject({
    confirmed: true,
    closed: true,
    outcome: 'object-upload-confirmed',
  });
  expect(storageOperations(prod)).toEqual([]);
  expect(storageOperations(dev)).toEqual([devRecord]);
  expect(f.apis.uploadFile).toHaveBeenCalledTimes(1);
  expect(f.apis.createObject).toHaveBeenCalledTimes(1);
});
it('prepared显式收尾和缺yes保护', async () => {
  const f = fixture();
  const r = beginStorageOperation(scope(), {
    action: 'bucket-create',
    bucketName: 'new-space',
    beforeHash: 'a'.repeat(64),
  });
  await expect(
    recoverStorage({ ...input(), yes: false, operationId: r.id, apply: true, apis: f.apis }),
  ).rejects.toMatchObject({ code: 'STORAGE_RECOVERY_CONFIRM' });
  expect(await recoverStorage({ ...input(), operationId: r.id, apis: f.apis })).toMatchObject({ closed: false });
  expect(await recoverStorage({ ...input(), operationId: r.id, apply: true, apis: f.apis })).toMatchObject({
    closed: true,
  });
});
it('阶段不能回退，坏记录不被忽略', () => {
  const r = beginStorageOperation(scope(), { action: 'bucket-create', bucketName: 'new-space' });
  const sending = advanceStorageOperation(scope(), r, 'sending');
  expect(() => advanceStorageOperation(scope(), sending, 'prepared')).toThrow();
});
it('含逗号文件名使用完整过滤页查重，不被批量接口拆成多个名字', async () => {
  const f = fixture();
  const result = await uploadStorageObject({
    ...input(),
    path: 'file.txt',
    name: 'file,one.txt',
    bucket: 'my-space',
    apis: f.apis,
  });
  expect(result.objectName).toBe('file,one.txt');
  expect(storageOperations(scope())).toEqual([]);
});
it.each(['response', 'sdk'] as const)('%s明确拒绝显示msg、落盘数字证据，收尾不重发创建', async (mode) => {
  const f = fixture();
  f.apis.createBucket = vi.fn(async () => {
    const response = { ret: 0, errCode: 2, msg: '当前账号暂不允许创建存储空间', data: null };
    if (mode === 'sdk') throw new ApiResponseError('private diagnostic', response, 2);
    return response;
  });
  await expect(createStorageBucket({ ...input(), name: 'new-space', apis: f.apis })).rejects.toMatchObject({
    code: 'STORAGE_WRITE_REJECTED',
    message: expect.stringContaining('当前账号暂不允许创建存储空间'),
  });
  const r = storageOperations(scope())[0]!;
  expect(r).toMatchObject({ stage: 'rejected', rejection: { ret: 0, errCode: 2 } });
  expect(await recoverStorage({ ...input(), operationId: r.id, apply: true, apis: f.apis })).toMatchObject({
    confirmed: true,
    closed: true,
  });
  expect(f.apis.createBucket).toHaveBeenCalledTimes(1);
});
it('删除后资源引用读回变化，保留未决记录', async () => {
  const f = fixture();
  f.setObject(object());
  let count = 0;
  f.apis.getResourceBySha1 = async () => ok(++count < 3 ? [] : [{ resourceId: 'changed' }]);
  await expect(removeStorageObject({ ...input(), objectId: 'object-a', apis: f.apis })).rejects.toMatchObject({
    code: 'STORAGE_WRITE_UNKNOWN',
  });
  const r = storageOperations(scope())[0]!;
  expect(await recoverStorage({ ...input(), operationId: r.id, apply: true, apis: f.apis })).toMatchObject({
    closed: false,
  });
  expect(f.apis.deleteObjects).toHaveBeenCalledTimes(1);
});
it('确认期间环境切换不发送写入', async () => {
  const f = fixture();
  await expect(
    createStorageBucket({
      ...input(),
      name: 'new-space',
      apis: f.apis,
      prompts: {
        ...headlessPrompts,
        confirmWrite: async () => {
          applyCliEnv({ flag: 'dev' });
          return 'yes';
        },
      },
    }),
  ).rejects.toThrow();
  expect(f.apis.createBucket).not.toHaveBeenCalled();
});
it('损坏或额外字段日志拒绝且不暴露其内容', () => {
  const r = beginStorageOperation(scope(), { action: 'bucket-create', bucketName: 'new-space' });
  writeFileSync(
    path.join(homeDir, '.freelog', 'storage-operations', 'test', '7', `${r.id}.json`),
    JSON.stringify({ ...r, token: 'synthetic-private' }),
  );
  expect(() => storageOperations(scope())).toThrow('存储未决记录无效，已保留');
});
it('建立对象前先按Console空类型解析存储文件', async () => {
  const f = fixture();
  await uploadStorageObject({ ...input(), path: 'file.txt', bucket: 'my-space', apis: f.apis });
  expect(f.apis.filesListInfoSse).toHaveBeenCalledExactlyOnceWith({
    sha1: createHash('sha1').update('storage probe').digest('hex'),
    resourceTypeCode: '',
  });
  expect(vi.mocked(f.apis.filesListInfoSse!).mock.invocationCallOrder[0]).toBeLessThan(
    vi.mocked(f.apis.createObject!).mock.invocationCallOrder[0]!,
  );
});
it('上传后属性解析建连失败，保留文件就绪阶段且不保存对象', async () => {
  const f = fixture();
  f.apis.filesListInfoSse = async () => {
    throw new CliError('无法连接属性解析服务', 'FILE_ANALYZE_CONNECT_FAILED');
  };
  await expect(
    uploadStorageObject({ ...input(), path: 'file.txt', bucket: 'my-space', apis: f.apis }),
  ).rejects.toMatchObject({
    code: 'STORAGE_WRITE_UNKNOWN',
    message: expect.stringContaining('无法连接属性解析服务'),
  });
  expect(f.apis.uploadFile).toHaveBeenCalledOnce();
  expect(f.apis.createObject).not.toHaveBeenCalled();
  expect(storageOperations(scope())).toMatchObject([{ stage: 'file-ready' }]);
});
it('文件存在性等待期间切换环境，不发送物理上传', async () => {
  const f = fixture();
  f.apis.fileIsExist = async (p) => {
    applyCliEnv({ flag: 'dev' });
    return ok([{ sha1: p.sha1, isExisting: false }]);
  };
  await expect(
    uploadStorageObject({ ...input(), path: 'file.txt', bucket: 'my-space', apis: f.apis }),
  ).rejects.toThrow();
  expect(f.apis.uploadFile).not.toHaveBeenCalled();
});
it('openAsBlob等待期间切换环境，不发送物理上传', async () => {
  const f = fixture();
  vi.mocked(fs.openAsBlob).mockImplementationOnce(async () => {
    await Promise.resolve();
    applyCliEnv({ flag: 'dev' });
    return new Blob(['storage probe']);
  });
  await expect(
    uploadStorageObject({ ...input(), path: 'file.txt', bucket: 'my-space', apis: f.apis }),
  ).rejects.toThrow();
  expect(f.apis.uploadFile).not.toHaveBeenCalled();
});
it('空文件页等待期间切换环境也拒绝，不能采用新的scope', async () => {
  const f = fixture();
  f.apis.objectList = async () => {
    applyCliEnv({ flag: 'dev' });
    return ok({ dataList: [], totalItem: 0 });
  };
  await expect(listStorageObjects({ ...input(), bucket: 'my-space', apis: f.apis })).rejects.toMatchObject({
    code: 'STORAGE_CONTEXT_CHANGED',
  });
});

const physicalSha = 'a'.repeat(40);
it.each([false, true])('fileIsExist uses the actual single-row SHA-bound response (%s)', (isExisting) => {
  expect(fileExists([{ sha1: physicalSha, isExisting }], physicalSha)).toBe(isExisting);
});
it.each(
  [
    [],
    [{ sha1: 'b'.repeat(40), isExisting: true }],
    [{ sha1: physicalSha, isExisting: 'true' }],
    [{ sha1: physicalSha }],
    [{ isExisting: true }],
    [
      { sha1: physicalSha, isExisting: true },
      { sha1: physicalSha, isExisting: true },
    ],
    true,
    { isExisting: true },
    { exist: true },
  ].map((raw) => [raw]),
)('fileIsExist rejects incomplete or unrelated responses: %j', (raw) => {
  expect(() => fileExists(raw, physicalSha)).toThrow('文件存在性响应不可信');
});

it.each(['wrong-sha', 'missing'])(
  'physical-file recovery keeps the intent when array evidence is %s',
  async (scenario) => {
    const f = fixture();
    f.apis.uploadFile = vi.fn(async () => {
      throw new Error('synthetic transport');
    });
    await expect(
      uploadStorageObject({ ...input(), path: 'file.txt', bucket: 'my-space', apis: f.apis }),
    ).rejects.toMatchObject({ code: 'STORAGE_WRITE_UNKNOWN' });
    const before = storageOperations(scope()),
      r = before[0]!;
    f.apis.fileIsExist = async (p) =>
      ok([{ sha1: scenario === 'wrong-sha' ? 'b'.repeat(40) : p.sha1, isExisting: scenario === 'wrong-sha' }]);
    if (scenario === 'wrong-sha')
      await expect(recoverStorage({ ...input(), operationId: r.id, apply: true, apis: f.apis })).rejects.toMatchObject({
        code: 'STORAGE_FILE_INVALID',
      });
    else
      expect(await recoverStorage({ ...input(), operationId: r.id, apply: true, apis: f.apis })).toMatchObject({
        confirmed: false,
        closed: false,
        outcome: 'unconfirmed',
      });
    expect(storageOperations(scope())).toEqual(before);
    expect(f.apis.createObject).not.toHaveBeenCalled();
    expect(f.apis.uploadFile).toHaveBeenCalledTimes(1);
  },
);

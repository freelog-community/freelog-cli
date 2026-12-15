/** Owned storage reads and strict platform envelopes, independent of author-project drafts. */
import { createHash } from 'node:crypto';
import { FServiceAPI, FUtil } from '../../platform/api';
import { CliError } from '../../core/errors';
import { responseData } from '../../platform/response';
import { throwPlatformReadError } from '../../platform/readRequest';
import { requireAuth } from '../account/requireAuth';
import { getEnv } from '../env';
import type { InteractionOptions } from '../../ports/interaction';
import type { StorageScope } from '../../local/storageOperations';
import type { AnalyzeApis } from '../artifacts/analyze';
export type StorageApi = (params: Record<string, unknown>) => Promise<unknown>;
export type StorageApis = AnalyzeApis &
  Partial<
    Record<
      | 'bucketList'
      | 'bucketDetails'
      | 'bucketIsExist'
      | 'createBucket'
      | 'deleteBucket'
      | 'spaceStatistics'
      | 'objectList'
      | 'objectDetails'
      | 'batchObjectList'
      | 'createObject'
      | 'deleteObjects'
      | 'fileIsExist'
      | 'uploadFile'
      | 'getResourceBySha1',
      StorageApi
    >
  >;
export type StorageInput = InteractionOptions & { cwd: string; homeDir?: string; yes?: boolean; apis?: StorageApis };
export type Fact = Record<string, unknown>;
/** Bound SDK waits without treating an unabortable late write as a known rejection. */
export async function withStorageTimeout<T>(run: () => Promise<T>, ms = 30000): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(run),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new CliError('存储请求超时', 'STORAGE_TIMEOUT')), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
/** Reject arrays and null before checking untrusted SDK objects. */
export function isObject(v: unknown): v is Fact {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
/** 核对登录环境，由当前账号与环境共同定位存储未决记录。 */
export function storageScope(i: StorageInput): StorageScope {
  const env = getEnv();
  return { env, userId: requireAuth(i).userId, homeDir: i.homeDir };
}
/** Recheck identity after awaits and immediately before mutations or local cleanup. */
export function assertStorageAccount(i: StorageInput, s: StorageScope): void {
  if (getEnv() !== s.env || requireAuth(i).userId !== s.userId)
    throw new CliError('存储操作期间账号或环境变化', 'STORAGE_CONTEXT_CHANGED');
}
/** Stable hashes deliberately exclude server timestamps from object content comparisons. */
export function storageHash(v: unknown): string {
  return createHash('sha256').update(JSON.stringify(v)).digest('hex');
}
/** Get a known SDK endpoint while retaining injection for isolated tests. */
export function apiFor(i: StorageInput, key: Exclude<keyof StorageApis, 'filesListInfoSse'>): StorageApi {
  return (
    i.apis?.[key] ??
    ((p) =>
      key === 'getResourceBySha1'
        ? FServiceAPI.Resource.getResourceBySha1(p as never)
        : (FServiceAPI.Storage[key as keyof typeof FServiceAPI.Storage] as StorageApi)(p))
  );
}
/** Require both success markers; sanitize transport exceptions without exposing headers. */
export async function storageRead(
  i: StorageInput,
  key: Exclude<keyof StorageApis, 'filesListInfoSse'>,
  p: Fact = {},
): Promise<unknown> {
  try {
    return responseData(await withStorageTimeout(() => apiFor(i, key)(p)), 'STORAGE_READ_INVALID');
  } catch (error) {
    throwPlatformReadError(error, { code: 'STORAGE_READ_INVALID', message: '存储查询失败或结果不完整，已停止' });
  }
}
/** Use the shared Console bucket-name rule without silent normalization. */
export function bucketName(v: string): string {
  if (!FUtil.Regexp.BUCKET_NAME.test(v))
    throw new CliError('空间名称须为1至63位小写字母、数字或短横线，首尾不能短横线', 'STORAGE_BUCKET_NAME');
  return v;
}
/** Validate stable space identity; the current API exposes createDate rather than bucketId. */
export function bucketStamp(b: Fact): string {
  if (typeof b.createDate !== 'string' || !Number.isFinite(Date.parse(b.createDate)))
    throw new CliError('空间创建时间不可信', 'STORAGE_BUCKET_INVALID');
  return String(b.bucketId ?? b.createDate);
}
function ownedBucket(v: unknown, s: StorageScope): Fact {
  if (!isObject(v) || v.userId !== s.userId || v.bucketType !== 1 || typeof v.bucketName !== 'string')
    throw new CliError('空间不属于当前账号或不是自建空间', 'STORAGE_NOT_OWNED');
  bucketName(v.bucketName);
  bucketStamp(v);
  return v;
}
/** List all owned user spaces; malformed or duplicated identities fail closed. */
export async function listStorageBuckets(i: StorageInput): Promise<Fact[]> {
  const s = storageScope(i),
    r = await storageRead(i, 'bucketList', { bucketType: 1 });
  assertStorageAccount(i, s);
  if (!Array.isArray(r)) throw new CliError('空间列表不完整', 'STORAGE_BUCKET_INVALID');
  const rows = r.map((v) => ownedBucket(v, s));
  if (new Set(rows.map((v) => v.bucketName)).size !== rows.length)
    throw new CliError('空间身份重复', 'STORAGE_BUCKET_INVALID');
  return rows;
}
/** Resolve a name from a successful own-space listing before reading its exact details. */
export async function findStorageBucket(i: StorageInput, name: string): Promise<Fact | null> {
  bucketName(name);
  const s = storageScope(i),
    rows = await listStorageBuckets(i),
    found = rows.find((v) => v.bucketName === name);
  if (!found) return null;
  const b = ownedBucket(await storageRead(i, 'bucketDetails', { bucketName: name }), s);
  assertStorageAccount(i, s);
  if (b.bucketName !== name || bucketStamp(b) !== bucketStamp(found))
    throw new CliError('空间发生删除重建', 'STORAGE_CHANGED');
  return b;
}
/** Require an owned existing space for all file operations. */
export async function showStorageBucket(i: StorageInput, name: string): Promise<Fact> {
  const b = await findStorageBucket(i, name);
  if (!b) throw new CliError('空间不存在', 'STORAGE_BUCKET_MISSING');
  return b;
}
/** Return exact platform quota fields; never replace an expanded quota with a fixed free tier. */
export async function storageUsage(i: StorageInput): Promise<Fact> {
  const s = storageScope(i),
    r = await storageRead(i, 'spaceStatistics');
  assertStorageAccount(i, s);
  if (
    !isObject(r) ||
    !['storageLimit', 'totalFileSize', 'bucketCount'].every((k) => Number.isSafeInteger(r[k]) && Number(r[k]) >= 0)
  )
    throw new CliError('容量统计无效', 'STORAGE_USAGE_INVALID');
  return r;
}
/** Validate an object identity independently of its mutable SHA1 and metadata. */
export function objectFact(v: unknown, s: StorageScope): Fact {
  if (
    !isObject(v) ||
    v.userId !== s.userId ||
    typeof v.objectId !== 'string' ||
    !/^[A-Za-z0-9_-]+$/u.test(v.objectId) ||
    typeof v.bucketName !== 'string' ||
    typeof v.objectName !== 'string' ||
    typeof v.sha1 !== 'string' ||
    !/^[a-f0-9]{40}$/u.test(v.sha1)
  )
    throw new CliError('存储对象身份或所有者无效', 'STORAGE_OBJECT_INVALID');
  bucketName(v.bucketName);
  return v;
}
/** Lookup by exact immutable object ID, or exact bucket/name, with trustworthy absence evidence. */
export async function findStorageObject(
  i: StorageInput,
  selector: { objectId: string } | { bucketName: string; objectName: string },
): Promise<Fact | null> {
  const s = storageScope(i);
  if ('objectId' in selector && !/^[A-Za-z0-9_-]+$/u.test(selector.objectId))
    throw new CliError('对象ID无效', 'STORAGE_OBJECT_INVALID');
  let raw = await storageRead(
    i,
    'objectId' in selector || !selector.objectName.includes(',') ? 'batchObjectList' : 'objectList',
    'objectId' in selector
      ? { objectIds: selector.objectId }
      : selector.objectName.includes(',')
        ? { bucketName: selector.bucketName, keywords: selector.objectName, skip: 0, limit: 50 }
        : { fullObjectNames: `${selector.bucketName}/${selector.objectName}` },
  );
  if (!('objectId' in selector) && selector.objectName.includes(',')) {
    // The batch API uses commas as a list separator. A complete filtered page avoids ambiguous identities.
    if (
      !isObject(raw) ||
      !Array.isArray(raw.dataList) ||
      !Number.isSafeInteger(raw.totalItem) ||
      Number(raw.totalItem) < 0 ||
      Number(raw.totalItem) > 50 ||
      raw.dataList.length !== raw.totalItem
    )
      throw new CliError('含逗号的文件名查重结果不完整，请缩小匹配或使用对象ID', 'STORAGE_OBJECT_INVALID');
    raw = raw.dataList.filter(
      (v) => isObject(v) && v.objectName === selector.objectName && v.bucketName === selector.bucketName,
    );
  }
  assertStorageAccount(i, s);
  if (!Array.isArray(raw) || raw.length > 1) throw new CliError('对象查重结果不完整', 'STORAGE_OBJECT_INVALID');
  if (!raw.length) return null;
  const hint = objectFact(raw[0], s);
  const r = objectFact(await storageRead(i, 'objectDetails', { objectIdOrName: hint.objectId }), s);
  assertStorageAccount(i, s);
  if (
    r.objectId !== hint.objectId ||
    ('objectId' in selector
      ? r.objectId !== selector.objectId
      : r.bucketName !== selector.bucketName || r.objectName !== selector.objectName)
  )
    throw new CliError('对象身份已变化', 'STORAGE_CHANGED');
  return r;
}
/** Show an owned object and verify its containing space. */
export async function showStorageObject(i: StorageInput, id: string): Promise<Fact> {
  const r = await findStorageObject(i, { objectId: id });
  if (!r) throw new CliError('存储对象不存在', 'STORAGE_OBJECT_MISSING');
  await showStorageBucket(i, String(r.bucketName));
  return r;
}
/** Return one complete fixed-size file page; JSON callers choose their next page explicitly. */
export async function listStorageObjects(i: StorageInput & { bucket: string; page?: number; search?: string }) {
  const s = storageScope(i);
  const b = await showStorageBucket(i, i.bucket),
    page = i.page ?? 1;
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger((page - 1) * 50))
    throw new CliError('页码须为正整数', 'STORAGE_PAGE_INVALID');
  const r = await storageRead(i, 'objectList', {
    bucketName: b.bucketName,
    skip: (page - 1) * 50,
    limit: 50,
    ...(i.search !== undefined ? { keywords: i.search } : {}),
  });
  assertStorageAccount(i, s);
  if (
    !isObject(r) ||
    !Array.isArray(r.dataList) ||
    !Number.isSafeInteger(r.totalItem) ||
    Number(r.totalItem) < 0 ||
    r.dataList.length !== Math.min(50, Math.max(0, Number(r.totalItem) - (page - 1) * 50))
  )
    throw new CliError('文件分页不完整', 'STORAGE_PAGE_INVALID');
  const rows = r.dataList.map((v) => objectFact(v, s));
  if (rows.some((v) => v.bucketName !== i.bucket) || new Set(rows.map((v) => v.objectId)).size !== rows.length)
    throw new CliError('文件分页含重复或其他空间对象', 'STORAGE_OBJECT_INVALID');
  return {
    page,
    pageSize: 50,
    total: Number(r.totalItem),
    hasPrevious: page > 1,
    hasNext: page * 50 < Number(r.totalItem),
    data: rows,
  };
}
/** Full mutable object state for confirmation and explicit rejection recovery. */
export function objectState(o: Fact | null): unknown {
  return o
    ? {
        objectId: o.objectId,
        bucketName: o.bucketName,
        objectName: o.objectName,
        sha1: o.sha1,
        metadata: objectMetadata(o),
      }
    : null;
}
/** Preserve all known metadata groups across a same-name content replacement. */
export function objectMetadata(o: Fact): unknown {
  if (
    !Array.isArray(o.customPropertyDescriptors) ||
    !Array.isArray(o.systemPropertyDescriptors) ||
    !Array.isArray(o.dependencies)
  )
    throw new CliError('对象元数据分区不完整', 'STORAGE_OBJECT_INVALID');
  return {
    customPropertyDescriptors: o.customPropertyDescriptors,
    systemPropertyDescriptors: Array.isArray(o.systemPropertyDescriptors)
      ? o.systemPropertyDescriptors.filter((v) => isObject(v) && v.insertMode === 2)
      : undefined,
    dependencies: o.dependencies,
    resourceTypeCode: o.resourceTypeCode,
    resourceType: o.resourceType,
  };
}

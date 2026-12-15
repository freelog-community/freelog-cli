/** Storage mutation confirmation, stable-space checks and durable recovery; never replay unknown writes. */
import { ApiResponseError, classifyApiResponse } from '../../platform/api';
import { CliError } from '../../core/errors';
import { platformFailureMessage, platformResponseMessage, safePlatformMessage } from '../../core/platformError';
import { headlessPrompts } from '../../core/headlessInteraction';
import {
  beginStorageOperation,
  advanceStorageOperation,
  closeStorageOperation,
  storageOperations,
  withStorageLock,
  type StorageOperation,
  type StorageScope,
} from '../../local/storageOperations';
import {
  apiFor,
  assertStorageAccount,
  bucketName,
  bucketStamp,
  findStorageBucket,
  findStorageObject,
  listStorageBuckets,
  listStorageObjects,
  showStorageBucket,
  showStorageObject,
  storageHash,
  storageRead,
  storageScope,
  isObject,
  objectState,
  objectMetadata,
  withStorageTimeout,
  type Fact,
  type StorageInput,
  type StorageApis,
} from './read';

/** Confirm an explicit preview, preserving JSON/headless behavior through the injected prompt port. */
export async function confirmStorage(i: StorageInput, preview: unknown): Promise<void> {
  await (i.prompts ?? headlessPrompts).confirmWrite(JSON.stringify(preview, null, 2), i.yes, 'stderr');
}
/** Validate both ownership and the previously observed creation identity after awaits. */
export async function recheckStorageBucket(i: StorageInput, name: string, stamp: string): Promise<Fact> {
  const b = await showStorageBucket(i, name);
  if (bucketStamp(b) !== stamp) throw new CliError('空间已删除重建，请重新核对', 'STORAGE_CHANGED');
  return b;
}
/** Reject bucket-level unknown writes; creation also reserves one account-level quota decision. */
export function assertStoragePending(s: StorageScope, name: string, creating = false): void {
  const p = storageOperations(s).find((r) => r.bucketName === name || (creating && r.action === 'bucket-create'));
  if (p) throw new CliError(`存储有未决操作 ${p.id}，请先 storage recover`, 'STORAGE_PENDING');
}
/** Keep numeric rejection provenance while dropping all transport error details. */
export async function storageWrite(
  i: StorageInput,
  key: Exclude<keyof StorageApis, 'filesListInfoSse'>,
  p: Fact,
  scope: StorageScope,
): Promise<unknown> {
  const r = await withStorageTimeout(
    () => {
      assertStorageAccount(i, scope);
      return apiFor(i, key)(p);
    },
    key === 'uploadFile' ? 300000 : 30000,
  );
  const outcome = classifyApiResponse(r);
  if (outcome.kind === 'rejected')
    throw new ApiResponseError(
      '平台拒绝存储操作',
      { ret: outcome.ret, errCode: outcome.errCode, msg: platformResponseMessage(r) },
      outcome.errCode,
    );
  if (!isObject(r) || outcome.kind !== 'success' || !('data' in r))
    throw new CliError('存储写入结果未知', 'STORAGE_WRITE_UNKNOWN');
  return r.data;
}
/** Persist an explicit rejection; any other error retains the current uncertain stage. */
export function storageFailure(s: StorageScope, r: StorageOperation, error: unknown): never {
  if (error instanceof ApiResponseError && error.rejection) {
    advanceStorageOperation(s, r, 'rejected', error.rejection);
    throw new CliError(
      `${platformFailureMessage(error, '平台拒绝存储操作')}；操作ID ${r.id}，请 storage recover 核验`,
      'STORAGE_WRITE_REJECTED',
    );
  }
  const reason = error instanceof CliError ? safePlatformMessage(error.message) : platformFailureMessage(error, '');
  throw new CliError(
    `存储结果待核验${reason ? `：${reason}` : ''}；操作ID ${r.id}，请 storage recover，不要重发`,
    'STORAGE_WRITE_UNKNOWN',
  );
}
/** Create a uniquely named space after account-level quota confirmation. */
export async function createStorageBucket(i: StorageInput & { name: string }): Promise<Fact> {
  const s = storageScope(i);
  bucketName(i.name);
  return withStorageLock(s, async () => {
    assertStoragePending(s, i.name, true);
    const before = await listStorageBuckets(i);
    if (before.length >= 5) throw new CliError('最多5个存储空间', 'STORAGE_BUCKET_LIMIT');
    if (before.some((b) => b.bucketName === i.name)) throw new CliError('空间已存在', 'STORAGE_BUCKET_EXISTS');
    const exists = await storageRead(i, 'bucketIsExist', { bucketName: i.name });
    if (exists !== false) throw new CliError('空间名称已占用或查重结果不可信', 'STORAGE_BUCKET_EXISTS');
    await confirmStorage(i, {
      action: 'create-space',
      name: i.name,
      warning: '空间创建后名称不能修改；免费容量2GB，实际额度以平台为准',
      existing: before.map((b) => b.bucketName),
    });
    const fresh = await listStorageBuckets(i);
    if (
      storageHash(fresh) !== storageHash(before) ||
      (await storageRead(i, 'bucketIsExist', { bucketName: i.name })) !== false
    )
      throw new CliError('确认期间空间列表或名称占用变化', 'STORAGE_CHANGED');
    assertStorageAccount(i, s);
    let r = beginStorageOperation(s, { action: 'bucket-create', bucketName: i.name, beforeHash: storageHash(before) });
    r = advanceStorageOperation(s, r, 'sending');
    let ack = false;
    try {
      await storageWrite(i, 'createBucket', { bucketName: i.name }, s);
      ack = true;
      const b = await showStorageBucket(i, i.name);
      assertStorageAccount(i, s);
      closeStorageOperation(s, r);
      return b;
    } catch (e) {
      return storageFailure(s, r, ack ? null : e);
    }
  });
}
/** Delete only an explicitly confirmed empty owned space, never its children. */
export async function removeStorageBucket(i: StorageInput & { name: string }) {
  const s = storageScope(i);
  return withStorageLock(s, async () => {
    assertStoragePending(s, i.name);
    const b = await showStorageBucket(i, i.name),
      stamp = bucketStamp(b);
    const empty = async () => {
      const p = await listStorageObjects({ ...i, bucket: i.name });
      if (p.total !== 0) throw new CliError('存储空间非空，请先独立处理文件', 'STORAGE_BUCKET_NOT_EMPTY');
    };
    await empty();
    await confirmStorage(i, { action: 'remove-empty-space', bucketName: i.name });
    await recheckStorageBucket(i, i.name, stamp);
    await empty();
    assertStorageAccount(i, s);
    let r = beginStorageOperation(s, { action: 'bucket-remove', bucketName: i.name, bucketStamp: stamp });
    r = advanceStorageOperation(s, r, 'sending');
    let ack = false;
    try {
      await storageWrite(i, 'deleteBucket', { bucketName: i.name }, s);
      ack = true;
      if (await findStorageBucket(i, i.name)) throw new Error();
      assertStorageAccount(i, s);
      closeStorageOperation(s, r);
      return { bucketName: i.name, removed: true };
    } catch (e) {
      return storageFailure(s, r, ack ? null : e);
    }
  });
}
/** Delete one exact object and show resource-version usage without deleting those resources. */
export async function removeStorageObject(i: StorageInput & { objectId: string }) {
  const s = storageScope(i);
  return withStorageLock(s, async () => {
    const obj = await showStorageObject(i, i.objectId),
      name = String(obj.bucketName);
    assertStoragePending(s, name);
    const b = await showStorageBucket(i, name),
      stamp = bucketStamp(b),
      beforeHash = storageHash(objectState(obj));
    const usage = await storageRead(i, 'getResourceBySha1', { fileSha1: obj.sha1 });
    if (!Array.isArray(usage)) throw new CliError('发行引用查询不完整', 'STORAGE_READ_INVALID');
    await confirmStorage(i, {
      action: 'remove-object',
      object: obj,
      issuedResources: usage,
      warning: '仅删除存储对象，不删除资源；不承诺所有类型和授权状态的访问结果',
    });
    await recheckStorageBucket(i, name, stamp);
    if (storageHash(objectState(await findStorageObject(i, { objectId: i.objectId }))) !== beforeHash)
      throw new CliError('对象已变化', 'STORAGE_CHANGED');
    const freshUsage = await storageRead(i, 'getResourceBySha1', { fileSha1: obj.sha1 });
    if (storageHash(freshUsage) !== storageHash(usage)) throw new CliError('资源使用情况已变化', 'STORAGE_CHANGED');
    assertStorageAccount(i, s);
    let r = beginStorageOperation(s, {
      action: 'object-remove',
      bucketName: name,
      bucketStamp: stamp,
      objectId: i.objectId,
      sha1: String(obj.sha1),
      objectName: String(obj.objectName),
      beforeHash,
      usageHash: storageHash(usage),
    });
    r = advanceStorageOperation(s, r, 'sending');
    let ack = false;
    try {
      await storageWrite(i, 'deleteObjects', { bucketName: name, objectIds: i.objectId }, s);
      ack = true;
      if (await findStorageObject(i, { objectId: i.objectId })) throw new Error();
      if (storageHash(await storageRead(i, 'getResourceBySha1', { fileSha1: obj.sha1 })) !== r.usageHash)
        throw new Error();
      await recheckStorageBucket(i, name, stamp);
      assertStorageAccount(i, s);
      closeStorageOperation(s, r);
      return { objectId: i.objectId, removed: true };
    } catch (e) {
      return storageFailure(s, r, ack ? null : e);
    }
  });
}
/** Inspect durable storage stages and close only proven facts; no branch sends another API mutation. */
export async function recoverStorage(i: StorageInput & { operationId?: string; apply?: boolean }) {
  const s = storageScope(i);
  const run = async () => {
    if (i.apply && (!i.operationId || !i.yes))
      throw new CliError('收尾需要操作ID及 --apply --yes', 'STORAGE_RECOVERY_CONFIRM');
    const records = storageOperations(s);
    if (!i.operationId) return { operations: records };
    const r = records.find((v) => v.id === i.operationId);
    if (!r) throw new CliError('未找到本账号环境的存储操作', 'STORAGE_RECOVERY_NOT_FOUND');
    let confirmed = r.stage === 'prepared',
      outcome = 'not-sent';
    if (!confirmed) {
      const b = await findStorageBucket(i, r.bucketName);
      if (r.action === 'bucket-create') {
        confirmed =
          r.stage === 'rejected' ? !b && storageHash(await listStorageBuckets(i)) === r.beforeHash : Boolean(b);
        outcome = b ? 'space-created' : 'unconfirmed';
      } else if (r.action === 'bucket-remove') {
        confirmed =
          r.stage === 'rejected'
            ? Boolean(
                b &&
                bucketStamp(b) === r.bucketStamp &&
                (await listStorageObjects({ ...i, bucket: r.bucketName })).total === 0,
              )
            : !b;
        outcome = confirmed ? 'space-removal-confirmed' : 'unconfirmed';
      } else {
        if (!b || bucketStamp(b) !== r.bucketStamp)
          throw new CliError('原空间身份无法确认，已保留记录', 'STORAGE_CHANGED');
        if (r.action === 'upload' && (r.stage === 'sending-file' || r.stage === 'file-ready')) {
          const f = await storageRead(i, 'fileIsExist', { sha1: r.sha1 });
          confirmed = fileExists(f, r.sha1);
          outcome = confirmed ? 'physical-file-exists-object-not-created' : 'unconfirmed';
        } else {
          const obj = await findStorageObject(
            i,
            r.objectId ? { objectId: r.objectId } : { bucketName: r.bucketName, objectName: r.objectName! },
          );
          if (r.stage === 'rejected') {
            confirmed = storageHash(objectState(obj)) === r.beforeHash;
            outcome = 'rejection-confirmed';
          } else if (r.action === 'object-remove') {
            confirmed =
              !obj && storageHash(await storageRead(i, 'getResourceBySha1', { fileSha1: r.sha1 })) === r.usageHash;
            outcome = 'object-removal-confirmed';
          } else {
            confirmed = Boolean(
              obj &&
              obj.sha1 === r.sha1 &&
              obj.objectName === r.objectName &&
              (!r.objectId || obj.objectId === r.objectId) &&
              (!r.metadataHash || storageHash(objectMetadata(obj)) === r.metadataHash),
            );
            outcome = 'object-upload-confirmed';
          }
        }
      }
    }
    assertStorageAccount(i, s);
    if (i.apply && confirmed) closeStorageOperation(s, r);
    return { operationId: r.id, stage: r.stage, confirmed, closed: Boolean(i.apply && confirmed), outcome };
  };
  return i.apply ? withStorageLock(s, run) : run();
}
/** Console returns one SHA-bound row per requested physical file; unrelated or partial facts cannot prove existence. */
export function fileExists(raw: unknown, expectedSha1: string | undefined): boolean {
  if (
    typeof expectedSha1 === 'string' &&
    /^[a-f0-9]{40}$/u.test(expectedSha1) &&
    Array.isArray(raw) &&
    raw.length === 1 &&
    isObject(raw[0]) &&
    raw[0].sha1 === expectedSha1 &&
    typeof raw[0].isExisting === 'boolean'
  ) {
    return raw[0].isExisting;
  }
  throw new CliError('文件存在性响应不可信', 'STORAGE_FILE_INVALID');
}

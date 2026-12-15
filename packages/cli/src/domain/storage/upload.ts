/** Upload immutable file bytes first, then explicitly create/replace a mutable space object. */
import { createHash } from 'node:crypto';
import { File } from 'node:buffer';
import { createReadStream, openAsBlob, statSync } from 'node:fs';
import path from 'node:path';
import { CliError } from '../../core/errors';
import { normalizePlatformName } from '../../core/platformName';
import { waitAnalyze } from '../artifacts/analyze';
import {
  beginStorageOperation,
  advanceStorageOperation,
  closeStorageOperation,
  withStorageLock,
} from '../../local/storageOperations';
import {
  assertStorageAccount,
  bucketStamp,
  findStorageObject,
  showStorageBucket,
  storageHash,
  storageRead,
  storageScope,
  isObject,
  objectState,
  objectMetadata,
  type StorageInput,
} from './read';
import {
  assertStoragePending,
  confirmStorage,
  fileExists,
  recheckStorageBucket,
  storageFailure,
  storageWrite,
} from './write';
const mime: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.zip': 'application/zip',
  '.txt': 'text/plain',
  '.pdf': 'application/pdf',
  '.json': 'application/json',
};
function fingerprint(p: string) {
  const s = statSync(p);
  if (!s.isFile()) throw new CliError('存储上传只接受单个文件', 'STORAGE_FILE_INVALID');
  // Console storage uploads enforce this independently of resource issuance type limits.
  // i18n: cli.storage.file_too_large
  if (s.size > 200 * 1024 * 1024)
    throw new CliError('存储上传单文件不能超过200MiB（209715200字节）', 'STORAGE_FILE_TOO_LARGE');
  return { size: s.size, mtimeMs: s.mtimeMs, ctimeMs: s.ctimeMs };
}
/** Confirm before byte upload, retain phase markers and verify replacement metadata after write. */
export async function uploadStorageObject(
  i: StorageInput & { path: string; bucket: string; name?: string; replace?: boolean },
) {
  const s = storageScope(i);
  return withStorageLock(s, async () => {
    const filename = path.resolve(i.cwd, i.path);
    let initial: ReturnType<typeof fingerprint>;
    // 仅首次检查分类缺路径；后续重检仍交给原有文件变化/未知写入保护。
    try {
      initial = fingerprint(filename);
    } catch (error) {
      const code = isObject(error) ? error.code : undefined;
      if (code === 'ENOENT' || code === 'ENOTDIR')
        throw new CliError(`本地文件不存在：${JSON.stringify(filename)}；请检查路径`, 'STORAGE_FILE_NOT_FOUND');
      if (code === 'EACCES' || code === 'EPERM')
        throw new CliError(`本地文件无法读取：${JSON.stringify(filename)}；请检查权限`, 'STORAGE_FILE_UNREADABLE');
      throw error;
    }
    const originalName = i.name ?? path.basename(filename);
    if (
      !originalName ||
      originalName === '.' ||
      originalName === '..' ||
      originalName.includes('/') ||
      originalName.includes('\\') ||
      Array.from(originalName).some((character) => character.charCodeAt(0) < 32)
    )
      throw new CliError('文件名不能为空或包含路径分隔符/控制字符', 'STORAGE_OBJECT_NAME');
    // Match Console FRegExpMgr.resourceNameOptimized; never collapse valid underscores.
    const name = normalizePlatformName(originalName);
    // Console validates the final object name, including its extension; never truncate it.
    // i18n: cli.storage.object_name_length
    if (name.length < 1 || name.length > 60)
      throw new CliError('规范化后的存储对象名长度须为1–60个字符（含扩展名）', 'STORAGE_OBJECT_NAME');
    // i18n: cli.storage.object_name_normalized
    if (name !== originalName)
      i.reporter?.warn(`存储对象名已规范化：${JSON.stringify(originalName)} → ${JSON.stringify(name)}`);
    const hash = createHash('sha1');
    try {
      for await (const part of createReadStream(filename)) hash.update(part);
    } catch (error) {
      // stat可成功而实际读取被拒绝；不把检查后的文件消失误报成初次缺路径。
      const code = isObject(error) ? error.code : undefined;
      if (code === 'EACCES' || code === 'EPERM')
        throw new CliError(`本地文件无法读取：${JSON.stringify(filename)}；请检查权限`, 'STORAGE_FILE_UNREADABLE');
      throw error;
    }
    const sha1 = hash.digest('hex');
    const unchanged = () => {
      if (storageHash(fingerprint(filename)) !== storageHash(initial))
        throw new CliError('上传期间本地文件变化', 'STORAGE_FILE_CHANGED');
    };
    unchanged();
    const b = await showStorageBucket(i, i.bucket),
      stamp = bucketStamp(b);
    assertStoragePending(s, i.bucket);
    const before = await findStorageObject(i, { bucketName: i.bucket, objectName: name });
    if (before && !i.replace)
      throw new CliError('同名文件已存在；需明确 --replace 后再确认覆盖', 'STORAGE_OBJECT_EXISTS');
    const beforeHash = storageHash(objectState(before));
    await confirmStorage(i, {
      action: before ? 'replace-object' : 'upload-object',
      bucket: i.bucket,
      name,
      ...(name !== originalName ? { originalName } : {}),
      sha1,
      bytes: initial.size,
      existing: before,
      warning: '同名覆盖会保留对象ID，但内容会改变',
    });
    await recheckStorageBucket(i, i.bucket, stamp);
    if (storageHash(objectState(await findStorageObject(i, { bucketName: i.bucket, objectName: name }))) !== beforeHash)
      throw new CliError('确认期间存储对象变化', 'STORAGE_CHANGED');
    unchanged();
    assertStorageAccount(i, s);
    let r = beginStorageOperation(s, {
      action: 'upload',
      bucketName: i.bucket,
      bucketStamp: stamp,
      objectName: name,
      sha1,
      beforeHash,
      ...(before ? { objectId: String(before.objectId), metadataHash: storageHash(objectMetadata(before)) } : {}),
    });
    try {
      const alreadyExists = fileExists(await storageRead(i, 'fileIsExist', { sha1 }), sha1);
      assertStorageAccount(i, s);
      unchanged();
      if (!alreadyExists) {
        r = advanceStorageOperation(s, r, 'sending-file');
        const type = mime[path.extname(name).toLowerCase()] ?? 'application/octet-stream';
        unchanged();
        const blob = await openAsBlob(filename, { type });
        assertStorageAccount(i, s);
        unchanged();
        await storageWrite(i, 'uploadFile', { file: new File([blob], name, { type }) }, s);
        unchanged();
        if (!fileExists(await storageRead(i, 'fileIsExist', { sha1 }), sha1)) throw new Error();
      }
      r = advanceStorageOperation(s, r, 'file-ready');
      // Console prepares ordinary storage metadata using an empty type, not the later resource type.
      await waitAnalyze(sha1, '', { filesListInfoSse: i.apis?.filesListInfoSse });
      await recheckStorageBucket(i, i.bucket, stamp);
      if (
        storageHash(objectState(await findStorageObject(i, { bucketName: i.bucket, objectName: name }))) !== beforeHash
      )
        throw new Error();
      unchanged();
      assertStorageAccount(i, s);
      r = advanceStorageOperation(s, r, 'sending-object');
      await storageWrite(i, 'createObject', { bucketName: i.bucket, objectName: name, sha1 }, s);
      const after = await findStorageObject(i, { bucketName: i.bucket, objectName: name });
      if (
        !after ||
        after.sha1 !== sha1 ||
        (before && (after.objectId !== before.objectId || storageHash(objectMetadata(after)) !== r.metadataHash))
      )
        throw new Error();
      await recheckStorageBucket(i, i.bucket, stamp);
      assertStorageAccount(i, s);
      unchanged();
      closeStorageOperation(s, r);
      return after;
    } catch (error) {
      return storageFailure(s, r, error);
    }
  });
}

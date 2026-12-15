/**
 * 版本文件准备的写入边界：本地产物走路径→临时ZIP（仅适用目录）→SHA1→上传；
 * 存储来源走固定对象快照，不下载、不重新上传。两者按类型字段定义校验，不等待只读解析。
 * 完整准备后以本地事务更新身份来源/产物锚点及工作稿，并返回submit.ts需要的本次准备证明。
 * 这里不发行版本；上传成功后后续失败，远端文件可能已存在，不能把它解释成“版本已发布”。
 * 规则入口：engineering/产品设计/PHASE/单资源/创建/02-Step2-发行版本.md、engineering/产品设计/存储空间.md。
 */

import { createHash } from 'node:crypto';
import { File } from 'node:buffer';
import { createReadStream, existsSync, openAsBlob, statSync, unlinkSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { CliError } from '../../../core/errors';
import { draftFilePath, emptyDraft, prepareDraft, readDraft, serializeDraft } from '../../../local/draft';
import { identityFilePath, prepareIdentityUpdate, serializeIdentity, readIdentity } from '../../../local/identity';
import { normalizeArtifactPath, normalizeProjectPath, resolveExistingProjectPath } from '../../../local/projectPath';
import { withProjectLock } from '../../../local/lock';
import { commitLocalTransaction } from '../../../local/transaction';
import type { IdentityRecord, StorageSource, VersionDraft } from '../../../local/types';
import { readStorageObjectSnapshot, assertStorageSourceCurrent, type StorageSourceApis } from './storageSource';
import { assertFileRules, storageFileBytes, type FilePreparation } from './fileRules';
import { readFileUsage } from './fileUsage';
import { requireAuth } from '../../account/requireAuth';
import { headlessPrompts } from '../../../core/headlessInteraction';
import type { InteractionOptions } from '../../../ports/interaction';
import { FServiceAPI } from '../../../platform/api';
import { unwrapFirst } from '../../../platform/unwrap';
import { getEnv } from '../../env';
import { prepareUploadPath } from './zip';
import {
  loadAttributeNamespace,
  assertNoSystemAttributeConflict,
  type SystemAttributeApis,
  type SystemAttribute,
} from '../../resourceProperties/systemAttributes';
import { reconcileInputAttrs } from './inputAttrs';
import { assertArtifactAvailable } from './artifact';

export type FileApis = SystemAttributeApis &
  StorageSourceApis & {
    fileIsExist?: (params: { sha1: string }) => Promise<unknown>;
    uploadFile?: (params: Record<string, unknown>) => Promise<unknown>;
  };

/** 解析本地路径：所有相对路径只相对已解析工程根；不得受启动目录影响。 */
export function resolveExistingPath(cwd: string, raw: string): string | undefined {
  const joined = path.resolve(cwd, raw);
  if (existsSync(joined)) {
    return joined;
  }
  return undefined;
}

/**
 * 发版确认本地路径（06 §3）。
 * spec 里 TTY 问「使用已记录的 dist？」：非交互 CLI 先按记录路径直取，
 * 记录路径本地不在或没有记录时必须显式给出 `--artifact`。
 */
export function confirmLocalPath(
  identity: IdentityRecord,
  file: string | undefined,
  yes: boolean | undefined,
  cwd: string,
): string {
  if (file !== undefined) {
    const normalizedFile = normalizeArtifactPath(cwd, file);
    const resolved = resolveExistingPath(cwd, normalizedFile);
    if (!resolved) {
      // i18n: cli.file.missing
      throw new CliError(`本地文件不在：${normalizedFile}。不准续用 sha1`, 'FILE_MISSING');
    }
    // 先以真实路径核验软链接边界，但保留工程的逻辑路径供上传和输出使用；
    // macOS 的 /var → /private/var 别名不应改变同一工程内产物的路径语义。
    resolveExistingProjectPath(cwd, resolved);
    return resolved;
  }

  const recorded = identity.filePath ? normalizeProjectPath(cwd, identity.filePath) : undefined;
  const recordedExists = recorded ? resolveExistingPath(cwd, recorded) : undefined;
  if (recordedExists) {
    resolveExistingProjectPath(cwd, recordedExists);
    return recordedExists;
  }

  if (yes) {
    // i18n: cli.file.need_flag
    throw new CliError('请 --artifact 指定本地文件或目录', 'FILE_NEED_FLAG');
  }
  if (!recorded) {
    // i18n: cli.file.path_required
    throw new CliError('请指定本地文件路径', 'FILE_PATH_REQUIRED');
  }
  // i18n: cli.file.missing
  throw new CliError(`本地文件不在：${recorded}。不准续用 sha1`, 'FILE_MISSING');
}

type FileFingerprint = {
  size: number;
  mtimeMs: number;
  ctimeMs: number;
};

function fingerprintFile(uploadPath: string): FileFingerprint {
  const stats = statSync(uploadPath);
  if (!stats.isFile()) {
    throw new CliError('产物必须是可读取的文件', 'FILE_ARTIFACT_UNSUPPORTED');
  }
  return { size: stats.size, mtimeMs: stats.mtimeMs, ctimeMs: stats.ctimeMs };
}

function assertFileUnchanged(uploadPath: string, expected: FileFingerprint): void {
  const actual = fingerprintFile(uploadPath);
  if (actual.size !== expected.size || actual.mtimeMs !== expected.mtimeMs || actual.ctimeMs !== expected.ctimeMs) {
    throw new CliError('发布期间本地产物发生变化；请保持产物稳定后重试', 'FILE_CHANGED_DURING_PUBLISH');
  }
}

/** SHA1 按流读取，避免为大资源复制整份内存；哈希完成后须仍是同一文件。 */
async function sha1OfFile(uploadPath: string): Promise<{ sha1: string; fingerprint: FileFingerprint }> {
  const fingerprint = fingerprintFile(uploadPath);
  const hash = createHash('sha1');
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(uploadPath);
    stream.on('data', (chunk: string | Buffer) => {
      hash.update(chunk);
    });
    stream.once('error', reject);
    stream.once('end', resolve);
  });
  assertFileUnchanged(uploadPath, fingerprint);
  return { sha1: hash.digest('hex'), fingerprint };
}

async function uploadIfNew(
  uploadPath: string,
  sha1: string,
  fingerprint: FileFingerprint,
  apis: FileApis,
  assertActor: () => void,
): Promise<void> {
  const fileIsExist = apis.fileIsExist ?? ((params) => FServiceAPI.Storage.fileIsExist(params));
  const response = await fileIsExist({ sha1 });
  const exists = unwrapFirst(response);
  assertActor();
  const rows = (response as { data?: unknown }).data;
  // Console的查重事实是isExisting布尔值；缺字段/空列表不是“不存在”，不能据此上传。
  if (
    (Array.isArray(rows) && rows.length !== 1) ||
    !exists ||
    typeof exists !== 'object' ||
    Array.isArray(exists) ||
    typeof exists.isExisting !== 'boolean' ||
    (exists.sha1 !== undefined && exists.sha1 !== sha1)
  )
    throw new CliError('文件查重结果缺少明确存在状态，未上传或写入工作稿', 'FILE_EXIST_RESPONSE_INVALID');
  if (exists.isExisting) {
    assertFileUnchanged(uploadPath, fingerprint);
    return;
  }
  const upload = apis.uploadFile ?? ((params) => FServiceAPI.Storage.uploadFile(params as never));
  // 对齐浏览器 Console：必须传带真实 filename / MIME 的 File。仅传 Node Blob 时
  // multipart 会默认 filename="blob"，存储端可能无法按扩展名识别图片或主题 ZIP。
  // File 以 Blob 为 part，不把大产物整体读入 Buffer。
  assertFileUnchanged(uploadPath, fingerprint);
  const filename = path.basename(uploadPath);
  const file = new File([await openAsBlob(uploadPath, { type: mimeForFilename(filename) })], filename, {
    type: mimeForFilename(filename),
  });
  assertActor();
  // 对齐Console上传：只提交文件；类型的附加字段另走无SHA定义查询，不等待文件解析。
  await upload({ file });
  assertActor();
  assertFileUnchanged(uploadPath, fingerprint);
}

function mimeForFilename(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  const types: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.pdf': 'application/pdf',
    '.zip': 'application/zip',
    '.json': 'application/json',
    '.txt': 'text/plain',
    '.html': 'text/html',
    '.htm': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
  };
  return types[ext] ?? 'application/octet-stream';
}

function removeTempZip(uploadPath: string, localPath: string): void {
  if (uploadPath === localPath || !existsSync(uploadPath)) {
    return;
  }
  try {
    unlinkSync(uploadPath);
  } catch {
    // 临时 zip 删不掉不挡主路径
  }
}

function writeSha1ToDraft(
  input: {
    cwd: string;
    identity: IdentityRecord;
    file?: string;
    storageSource?: StorageSource;
    draftOverride?: VersionDraft;
  },
  uploaded: { fileSha1: string; filename: string },
  attributes: SystemAttribute[],
): void {
  // 异步准备期间用户可能手工改了其它身份；落盘前复查，不能先污染目标再报冲突。
  if (!input.storageSource && (input.file ?? input.identity.filePath)) {
    assertArtifactAvailable(input.cwd, input.identity, input.file ?? input.identity.filePath!);
  }
  // 文件准备只修改文件及附加字段对账；已有完整授权配置随同原稿保留，不重新置空。
  const draft = input.draftOverride ?? readDraft(input.cwd, input.identity.n) ?? emptyDraft();
  // 系统字段优先，但冲突不能静默删掉用户稿；在事务写入前明确失败。
  for (const item of draft.customPropertyDescriptors ?? []) {
    assertNoSystemAttributeConflict(attributes, { key: String(item.key ?? ''), name: String(item.name ?? '') });
  }
  const reconciled = reconcileInputAttrs({
    inputAttrs: draft.inputAttrs ?? [],
    orphanedInputAttrs: draft.orphanedInputAttrs ?? [],
    attributes,
  });
  // 字段定义不是文件解析结果；仅同一SHA的既有历史标记可保留，不伪写解析完成。
  if (draft.analyzedSha1 !== uploaded.fileSha1) draft.analyzedSha1 = null;
  draft.fileSha1 = uploaded.fileSha1;
  draft.filename = uploaded.filename;
  draft.inputAttrs = reconciled.inputAttrs;
  draft.orphanedInputAttrs = reconciled.orphanedInputAttrs;
  const nextDraft = prepareDraft(input.cwd, input.identity.n, draft);
  const changes = [
    {
      path: draftFilePath(input.cwd, input.identity.n),
      content: serializeDraft(nextDraft),
    },
  ];
  if (input.storageSource) {
    const updated = prepareIdentityUpdate(input.cwd, input.identity.n, { storageSource: input.storageSource });
    changes.push({ path: identityFilePath(input.cwd, updated.n), content: serializeIdentity(updated) });
  } else if (input.file && input.file !== input.identity.filePath) {
    const updated = prepareIdentityUpdate(input.cwd, input.identity.n, { filePath: input.file });
    changes.push({ path: identityFilePath(input.cwd, updated.n), content: serializeIdentity(updated) });
  }
  commitLocalTransaction(input.cwd, changes);
}

/** 固定异步备稿开始前的身份/稿字节；确认、查底和字段读取均不得重置这条基线。 */
export function capturePreparationState(cwd: string, identity: IdentityRecord): () => void {
  const identityPath = identityFilePath(cwd, identity.n);
  const draftPath = draftFilePath(cwd, identity.n);
  const beforeIdentity = readFileSync(identityPath);
  const beforeDraft = existsSync(draftPath) ? readFileSync(draftPath) : null;
  if (serializeIdentity(readIdentity(cwd, identity.n)) !== serializeIdentity(identity)) {
    throw new CliError('准备前身份已变化', 'STORAGE_IDENTITY_CHANGED');
  }
  return () => {
    const nowDraft = existsSync(draftPath) ? readFileSync(draftPath) : null;
    if (
      !existsSync(identityPath) ||
      !readFileSync(identityPath).equals(beforeIdentity) ||
      Boolean(nowDraft) !== Boolean(beforeDraft) ||
      (nowDraft && beforeDraft && !nowDraft.equals(beforeDraft))
    ) {
      throw new CliError('备稿期间身份或工作稿发生变化，已保留当前稿', 'STORAGE_DRAFT_CHANGED');
    }
  };
}

/** 在工程锁内准备本地或存储内容；字段/来源复核通过后写稿及锚点，返回本次提交证明。 */
export async function uploadAndAnalyze(
  input: {
    cwd: string;
    identity: IdentityRecord;
    file?: string;
    yes?: boolean;
    apis?: FileApis;
    storageObject?: string;
    homeDir?: string;
    draftOverride?: VersionDraft;
    assertPreparationUnchanged?: () => void;
  } & InteractionOptions,
): Promise<{ fileSha1: string; filename: string; preparation: FilePreparation }> {
  return withProjectLock(input.cwd, () => uploadAndAnalyzeLocked(input), 'version-upload-analyze');
}

/** 文件准备、字段对账与工作稿/记录路径的回写共用一个临界区。 */
async function uploadAndAnalyzeLocked(
  input: {
    cwd: string;
    identity: IdentityRecord;
    file?: string;
    yes?: boolean;
    apis?: FileApis;
    storageObject?: string;
    homeDir?: string;
    draftOverride?: VersionDraft;
    assertPreparationUnchanged?: () => void;
  } & InteractionOptions,
): Promise<{ fileSha1: string; filename: string; preparation: FilePreparation }> {
  if (input.file !== undefined && input.storageObject !== undefined)
    throw new CliError('--artifact 与 --storage-object 不能同时提供', 'ARTIFACT_SOURCE_CONFLICT');
  const assertPreparationUnchanged =
    input.assertPreparationUnchanged ?? capturePreparationState(input.cwd, input.identity);
  assertPreparationUnchanged();
  const auth = requireAuth(input);
  const env = getEnv();
  const assertActor = () => {
    if (getEnv() !== env || requireAuth(input).userId !== auth.userId)
      throw new CliError('文件准备期间账号或环境变化', 'SUBMIT_CONTEXT_CHANGED');
  };
  const prepare = async (sha1: string, bytes: number, source: FilePreparation['source']): Promise<FilePreparation> => {
    const confirmedResourceIds = await readFileUsage({
      sha1,
      userId: auth.userId,
      resourceId: input.identity.resourceId,
      query: input.apis?.getResourceBySha1,
    });
    if (confirmedResourceIds.length)
      await (input.prompts ?? headlessPrompts).confirmWrite(
        '此文件已被本人其他资源使用，确认再次使用？',
        input.yes,
        'stderr',
      );
    assertActor();
    return {
      sha1,
      bytes,
      source,
      resourceId: input.identity.resourceId ?? '',
      typeCode: input.identity.typeCode,
      userId: auth.userId,
      env,
      confirmedResourceIds,
    };
  };
  if (input.storageObject || (!input.file && input.identity.storageSource)) {
    const snapshot = await readStorageObjectSnapshot({
      ...input,
      objectId: input.storageObject ?? input.identity.storageSource!.objectId,
    });
    const source = input.storageObject ? snapshot.source : input.identity.storageSource!;
    // Bind physical bytes to this exact read, never to a later snapshot that happens to recover.
    if (JSON.stringify(snapshot.source) !== JSON.stringify(source))
      throw new CliError('存储文件已替换、移动或身份变化，请明确重新选择', 'STORAGE_SOURCE_CHANGED');
    const bytes = storageFileBytes(snapshot.object);
    await assertFileRules({ typeCode: input.identity.typeCode, source: 'storage', bytes, apis: input.apis });
    const preparation = await prepare(source.sha1, bytes, 'storage');
    const attributes = await loadAttributeNamespace({
      typeCode: input.identity.typeCode,
      metadataSource: 'type',
      apis: input.apis,
    });
    await assertStorageSourceCurrent(input, source);
    assertActor();
    assertPreparationUnchanged();
    const uploaded = { fileSha1: source.sha1, filename: source.objectName };
    writeSha1ToDraft({ ...input, storageSource: source }, uploaded, attributes);
    return { ...uploaded, preparation };
  }
  const file = input.file !== undefined ? normalizeArtifactPath(input.cwd, input.file) : undefined;
  const recordedFile = input.identity.filePath ? normalizeProjectPath(input.cwd, input.identity.filePath) : undefined;
  const identity =
    recordedFile === input.identity.filePath ? input.identity : { ...input.identity, filePath: recordedFile };
  const localPath = confirmLocalPath(identity, file, input.yes, input.cwd);
  // 其它资源已占用的路径必须在临时ZIP、上传和工作稿写入之前拒绝。
  assertArtifactAvailable(input.cwd, input.identity, localPath);
  const uploadPath = await prepareUploadPath(identity.typeCode, localPath, input.cwd);
  try {
    const initialFile = fingerprintFile(uploadPath);
    await assertFileRules({ typeCode: identity.typeCode, source: 'local', bytes: initialFile.size, apis: input.apis });
    assertFileUnchanged(uploadPath, initialFile);
    const hashed = await sha1OfFile(uploadPath);
    const preparation = await prepare(hashed.sha1, hashed.fingerprint.size, 'local');
    const uploaded = { fileSha1: hashed.sha1, filename: path.basename(uploadPath) };
    await uploadIfNew(uploadPath, uploaded.fileSha1, hashed.fingerprint, input.apis ?? {}, assertActor);
    const attributes = await loadAttributeNamespace({
      typeCode: identity.typeCode,
      metadataSource: 'type',
      apis: input.apis,
    });
    assertFileUnchanged(uploadPath, hashed.fingerprint);
    assertActor();
    assertPreparationUnchanged();

    writeSha1ToDraft(
      {
        ...input,
        // 用原身份写回，令已存在的 `./dist` 之类旧路径也在成功发版后收敛为规范值。
        identity: input.identity,
        file: file ?? (recordedFile !== input.identity.filePath ? recordedFile : undefined),
      },
      uploaded,
      attributes,
    );
    return { ...uploaded, preparation };
  } finally {
    removeTempZip(uploadPath, localPath);
  }
}

/** 断言路径存在（写盘前对 `--artifact` 的快速失败检查）。 */
export function assertLocalExists(filePath: string): void {
  if (!existsSync(filePath)) {
    // i18n: cli.file.missing
    throw new CliError(`本地文件不在：${filePath}。不准续用 sha1`, 'FILE_MISSING');
  }
  statSync(filePath);
}

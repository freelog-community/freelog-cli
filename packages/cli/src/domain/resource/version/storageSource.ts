/**
 * 发行时选择本人存储对象的固定内容快照；不承担存储空间增删，也不下载或上传文件。
 * 同时核对象、空间、当前账号/环境及文件占用，确认后再读一次，防止选择期间换文件。
 * StorageSource是身份里的来源锚点；后续元数据编辑不改稿，文件/位置/归属变化则要求重新选择。
 * submit.ts还会在提交前复核；本机前后读取不能替代服务端条件写入，也不能消除跨端竞态。
 * 规则入口：engineering/产品设计/存储空间.md（原生存储导入）。
 */
import { CliError } from '../../../core/errors';
import { headlessPrompts } from '../../../core/headlessInteraction';
import type { InteractionOptions } from '../../../ports/interaction';
import type { StorageSource } from '../../../local/types';
import { FServiceAPI, classifyApiResponse } from '../../../platform/api';
import { requireAuth } from '../../account/requireAuth';
import { getEnv } from '../../env';
import { withStorageTimeout } from '../../storage/read';
import { readFileUsage } from './fileUsage';
import { platformResponseMessage } from '../../../core/platformError';
import { throwPlatformReadError } from '../../../platform/readRequest';

export type StorageSourceApis = {
  objectDetails?: (params: Record<string, unknown>) => Promise<unknown>;
  bucketDetails?: (params: Record<string, unknown>) => Promise<unknown>;
  getResourceBySha1?: (params: Record<string, unknown>) => Promise<unknown>;
};
type Input = { cwd: string; homeDir?: string; objectId: string; apis?: StorageSourceApis };
const STORAGE_SOURCE_READ_TIMEOUT_MS = 30_000;
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
/** 业务等待和底层传输都设时限，避免调用者已超时但挂起socket仍阻止CLI退出。 */
function readControls() {
  return { timeout: STORAGE_SOURCE_READ_TIMEOUT_MS, signal: AbortSignal.timeout(STORAGE_SOURCE_READ_TIMEOUT_MS) };
}
async function read(
  api: (p: Record<string, unknown>) => Promise<unknown>,
  params: Record<string, unknown>,
): Promise<unknown> {
  try {
    const r = await withStorageTimeout(() => api(params), STORAGE_SOURCE_READ_TIMEOUT_MS);
    if (!record(r) || classifyApiResponse(r).kind !== 'success' || !('data' in r))
      throw new CliError(
        platformResponseMessage(r) ?? '存储对象读取失败，未改变来源或工作稿',
        'STORAGE_SOURCE_READ_FAILED',
      );
    return r.data;
  } catch (error) {
    if (error instanceof CliError && error.code === 'STORAGE_TIMEOUT')
      throw new CliError('存储对象读取失败，未改变来源或工作稿', 'STORAGE_SOURCE_READ_FAILED');
    throwPlatformReadError(error, {
      code: 'STORAGE_SOURCE_READ_FAILED',
      message: '存储对象读取失败，未改变来源或工作稿',
    });
  }
}
/** 每次异步存储操作后重核原账号/环境，避免用旧账号读到的对象继续写当前稿。 */
export function assertStorageContext(
  input: { cwd: string; homeDir?: string },
  source: Pick<StorageSource, 'ownerUserId' | 'env'>,
): void {
  if (getEnv() !== source.env || requireAuth(input).userId !== source.ownerUserId)
    throw new CliError('存储操作期间账号或环境变化', 'STORAGE_SOURCE_CONTEXT_CHANGED');
}
/** 先核完整对象及其实际空间，再向发行/元数据导入用例提供快照；读取本身不落稿。 */
export async function readStorageObjectSnapshot(
  input: Input,
): Promise<{ source: StorageSource; object: Record<string, unknown> }> {
  const env = getEnv(),
    ownerUserId = requireAuth(input).userId;
  if (!input.objectId || !/^[A-Za-z0-9_-]+$/u.test(input.objectId))
    throw new CliError('请提供精确存储对象ID', 'STORAGE_SOURCE_ID_INVALID');
  const raw = await read(
    input.apis?.objectDetails ?? ((p) => FServiceAPI.Storage.objectDetails(p as never, readControls())),
    {
      objectIdOrName: input.objectId,
    },
  );
  assertStorageContext(input, { env, ownerUserId });
  if (
    !record(raw) ||
    raw.objectId !== input.objectId ||
    raw.userId !== ownerUserId ||
    typeof raw.bucketId !== 'string' ||
    !raw.bucketId ||
    typeof raw.bucketName !== 'string' ||
    !raw.bucketName ||
    typeof raw.objectName !== 'string' ||
    !raw.objectName ||
    typeof raw.sha1 !== 'string' ||
    !/^[a-f0-9]{40}$/u.test(raw.sha1)
  )
    throw new CliError('对象不存在、非本人或文件身份不完整', 'STORAGE_SOURCE_INVALID');
  const bucket = await read(
    input.apis?.bucketDetails ?? ((p) => FServiceAPI.Storage.bucketDetails(p as never, readControls())),
    {
      bucketName: raw.bucketName,
    },
  );
  assertStorageContext(input, { env, ownerUserId });
  if (!record(bucket) || bucket.bucketName !== raw.bucketName || bucket.userId !== ownerUserId)
    throw new CliError('存储空间不属于当前账号', 'STORAGE_SOURCE_NOT_OWNED');
  return {
    source: {
      objectId: input.objectId,
      bucketId: raw.bucketId,
      bucketName: raw.bucketName,
      objectName: raw.objectName,
      sha1: raw.sha1,
      ownerUserId,
      env,
    },
    object: raw,
  };
}
/** 显式选择来源同时检查发行占用；本人重复使用需确认，他人占用拒绝，不默选新内容。 */
export async function loadStorageSource(
  input: Input & InteractionOptions & { yes?: boolean; resourceId?: string },
): Promise<{ source: StorageSource; object: Record<string, unknown> }> {
  const snapshot = await readStorageObjectSnapshot(input);
  let others: string[];
  try {
    others = await readFileUsage({
      sha1: snapshot.source.sha1,
      userId: snapshot.source.ownerUserId,
      resourceId: input.resourceId,
      query:
        input.apis?.getResourceBySha1 ?? ((p) => FServiceAPI.Resource.getResourceBySha1(p as never, readControls())),
    });
  } catch (error) {
    if (error instanceof CliError && error.code === 'FILE_USAGE_READ_FAILED')
      throw new CliError('存储对象读取失败，未改变来源或工作稿', 'STORAGE_SOURCE_READ_FAILED');
    if (error instanceof CliError && error.code === 'FILE_USED_BY_OTHER')
      throw new CliError('此文件已被其他作者发行，不能作为本人的发行文件', 'STORAGE_SOURCE_USED_BY_OTHER');
    if (error instanceof CliError && error.code === 'FILE_USAGE_INVALID')
      throw new CliError(error.message, 'STORAGE_SOURCE_USAGE_INVALID');
    throwPlatformReadError(error, { code: 'STORAGE_SOURCE_USAGE_INVALID', message: '文件占用查询不完整' });
  }
  assertStorageContext(input, snapshot.source);
  if (others.length)
    await (input.prompts ?? headlessPrompts).confirmWrite(
      '此文件已被本人资源使用，确认再次使用所选固定内容？',
      input.yes,
      'stderr',
    );
  await assertStorageSourceCurrent(input, snapshot.source);
  return snapshot;
}
/** 只固定文件来源身份；同对象的元数据后续修改不会自动覆盖或作废版本稿。 */
export async function assertStorageSourceCurrent(
  input: { cwd: string; homeDir?: string; apis?: StorageSourceApis },
  source: StorageSource,
): Promise<void> {
  assertStorageContext(input, source);
  const fresh = await readStorageObjectSnapshot({ ...input, objectId: source.objectId });
  if (JSON.stringify(fresh.source) !== JSON.stringify(source))
    throw new CliError('存储文件已替换、移动或身份变化，请明确重新选择', 'STORAGE_SOURCE_CHANGED');
}

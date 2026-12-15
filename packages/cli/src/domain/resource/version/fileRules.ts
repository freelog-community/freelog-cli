/** Author file rules come from the resource type, not the storage upload limit. */
import { CliError } from '../../../core/errors';
import { FServiceAPI, classifyApiResponse } from '../../../platform/api';
import type { TypeApis } from '../../resourceTypes/service';
import { withStorageTimeout } from '../../storage/read';
import { throwPlatformReadError } from '../../../platform/readRequest';
import { platformResponseMessage } from '../../../core/platformError';

export type FilePreparation = {
  sha1: string;
  bytes: number;
  source: 'local' | 'storage';
  resourceId: string;
  typeCode: string;
  userId: number;
  env: string;
  confirmedResourceIds: string[];
};
/** Verify the current type's permitted input channel and inclusive byte limit. */
export async function assertFileRules(input: {
  typeCode: string;
  source: FilePreparation['source'];
  bytes: number;
  apis?: TypeApis;
}): Promise<void> {
  let response: unknown;
  try {
    response = await withStorageTimeout(
      () =>
        (
          input.apis?.getByCode ??
          ((params) =>
            FServiceAPI.Resource.getResourceTypeInfoByCode(params, {
              timeout: 30_000,
              signal: AbortSignal.timeout(30_000),
            }))
        )({ code: input.typeCode }),
      30_000,
    );
  } catch (error) {
    if (error instanceof CliError && error.code === 'STORAGE_TIMEOUT')
      throw new CliError('无法读取资源类型文件规则', 'FILE_TYPE_RULES_INVALID');
    throwPlatformReadError(error, { code: 'FILE_TYPE_RULES_INVALID', message: '无法读取资源类型文件规则' });
  }
  const r = response as {
    data?: { code?: unknown; resourceConfig?: Record<string, unknown> };
  } | null;
  const c = r?.data?.resourceConfig;
  const max = c?.fileMaxSize;
  const unit = c?.fileMaxSizeUnit;
  const modes = c?.fileCommitMode;
  if (
    !r ||
    classifyApiResponse(response).kind !== 'success' ||
    r.data?.code !== input.typeCode ||
    !c ||
    typeof max !== 'number' ||
    !Number.isFinite(max) ||
    max <= 0 ||
    (unit !== 1 && unit !== 2) ||
    !Array.isArray(modes) ||
    modes.some((m) => !Number.isSafeInteger(m) || m <= 0)
  )
    throw new CliError(
      platformResponseMessage(response) ?? '资源类型缺少有效的文件大小或来源规则',
      'FILE_TYPE_RULES_INVALID',
    );
  if (!modes.includes(input.source === 'local' ? 1 : 2))
    throw new CliError('当前资源类型不允许此文件来源', 'FILE_SOURCE_NOT_ALLOWED');
  const limit = max * 1024 * 1024 ** unit;
  if (!Number.isSafeInteger(limit) || !Number.isSafeInteger(input.bytes) || input.bytes < 0)
    throw new CliError('文件大小或类型上限无效', 'FILE_TYPE_RULES_INVALID');
  if (input.bytes > limit) throw new CliError(`文件超过当前资源类型大小上限（${limit}字节）`, 'FILE_TOO_LARGE');
}

/** Native objects report physical bytes in systemProperty, never in author attributes. */
export function storageFileBytes(object: Record<string, unknown>): number {
  const system = object.systemProperty as Record<string, unknown> | undefined;
  if (
    !system ||
    !Number.isSafeInteger(system.fileSize) ||
    Number(system.fileSize) < 0 ||
    (system.fileSizeUnit !== undefined && system.fileSizeUnit !== 'bytes')
  )
    throw new CliError('存储对象缺少有效的字节大小', 'FILE_SIZE_INVALID');
  return Number(system.fileSize);
}

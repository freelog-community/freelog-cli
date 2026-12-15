/** A physical SHA may be reused by its author, never by another author. */
import { CliError } from '../../../core/errors';
import { FServiceAPI, classifyApiResponse } from '../../../platform/api';
import { withStorageTimeout } from '../../storage/read';
import { throwPlatformReadError } from '../../../platform/readRequest';
import { platformResponseMessage } from '../../../core/platformError';

/** Return other resources owned by this author after checking every returned owner. */
export async function readFileUsage(input: {
  sha1: string;
  userId: number;
  resourceId?: string;
  query?: (params: Record<string, unknown>) => Promise<unknown>;
}): Promise<string[]> {
  let response: unknown;
  try {
    response = await withStorageTimeout(
      () =>
        (
          input.query ??
          ((params) =>
            FServiceAPI.Resource.getResourceBySha1(params as never, {
              timeout: 30_000,
              signal: AbortSignal.timeout(30_000),
            }))
        )({ fileSha1: input.sha1 }),
      30_000,
    );
  } catch (error) {
    if (error instanceof CliError && error.code === 'STORAGE_TIMEOUT')
      throw new CliError('无法核验文件发行占用，未提交版本', 'FILE_USAGE_READ_FAILED');
    throwPlatformReadError(error, { code: 'FILE_USAGE_READ_FAILED', message: '无法核验文件发行占用，未提交版本' });
  }
  const r = response as { data?: unknown } | null;
  const rows = r?.data;
  if (
    !r ||
    classifyApiResponse(response).kind !== 'success' ||
    !Array.isArray(rows) ||
    rows.some(
      (row) =>
        !row ||
        typeof row !== 'object' ||
        !Number.isSafeInteger(row.userId) ||
        row.userId <= 0 ||
        typeof row.resourceId !== 'string' ||
        !row.resourceId ||
        row.resourceId.trim() !== row.resourceId,
    )
  )
    throw new CliError(platformResponseMessage(response) ?? '文件占用查询不完整', 'FILE_USAGE_INVALID');
  if (rows.some((row) => row.userId !== input.userId))
    throw new CliError('此文件已被其他作者发行，不能作为本人的发行文件', 'FILE_USED_BY_OTHER');
  return [...new Set(rows.map((row) => String(row.resourceId)).filter((id) => id !== input.resourceId))].sort();
}

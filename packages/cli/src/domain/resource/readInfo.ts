/** 作者资源详情边界：仅成功null表示未找到；HTTP错误不能证明资源不存在。 */
import { CliError } from '../../core/errors';
import { readPlatformResult } from '../../platform/readRequest';
import { unwrapData } from '../../platform/unwrap';
import type { PlatformRead } from '../../platform/response';
import { readIdentity } from '../../local/identity';
import type { IdentityRecord } from '../../local/types';
import { requireAuth } from '../account/requireAuth';
import { getEnv } from '../env';
import { classifyApiResponse } from '../../platform/api';

/** 仅Resource.info精确查询使用；dev未找到返回成功null，缺字段/坏信封不能据此猜成不存在。 */
export function assertResourceInfoExists(response: unknown): void {
  if (
    classifyApiResponse(response).kind === 'success' &&
    Object.getOwnPropertyDescriptor(response, 'data')?.value === null
  )
    throw new CliError('资源不存在，请检查资源ID', 'RESOURCE_NOT_FOUND');
}

/** 资源和合集共用详情接口；绑定记录不能替代响应中的普通资源主体证明。 */
export function assertSingleResourceSubject(info: Record<string, unknown>): void {
  if (info.subjectType !== 1)
    throw new CliError('目标不是普通资源；合集请使用独立的合集管理命令', 'RESOURCE_INFO_SUBJECT_INVALID');
}

/** 返回解包后的详情；字段、owner及可写状态仍由实际用例核验。 */
export async function readResourceInfo(
  read: PlatformRead,
  resourceId: string,
  extra: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  if (typeof resourceId !== 'string' || !resourceId.trim() || ['undefined', 'null'].includes(resourceId.trim()))
    throw new CliError('资源ID不能为空或无效', 'CLI_ARGUMENT_INVALID');
  const response = await readPlatformResult(read, { ...extra, resourceIdOrName: resourceId });
  assertResourceInfoExists(response);
  return unwrapData(response);
}

/** 异步确认/上传后固定原账号、环境和身份编号；不重新选择另一份本地资源。 */
export function resourceWriteContext(
  input: { cwd: string; homeDir?: string },
  identity: IdentityRecord,
  userId: number,
): () => void {
  const env = getEnv();
  return () => {
    const current = readIdentity(input.cwd, identity.n);
    if (
      getEnv() !== env ||
      requireAuth(input).userId !== userId ||
      current.resourceId !== identity.resourceId ||
      current.resourceName !== identity.resourceName ||
      current.env !== identity.env
    )
      throw new CliError('账号、环境或本地资源身份已变化，请重新查询后操作', 'RESOURCE_CONTEXT_CHANGED');
  };
}

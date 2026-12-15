/**
 * 作者的普通资源资料的纯读入口：线上精确目标不依赖本地绑定，未给目标才读取工程身份。
 * 只调用Resource.info，按当前owner及普通资源主体核验后投影；不拿写锁、前滚事务或同步标题。
 * 查询等待后必须复核发起账号/环境，合同、市场上架筛选和版本稿不属于本用例。
 * 规则：engineering/产品设计/PHASE/单资源/管理/02-资源信息.md。
 */
import { CliError } from '../../core/errors';
import { FServiceAPI, apiFailureDetails, classifyApiResponse } from '../../platform/api';
import { object, type PlatformRead } from '../../platform/response';
import { throwPlatformReadError } from '../../platform/readRequest';
import { platformResponseMessage } from '../../core/platformError';
import { requireAuth } from '../account/requireAuth';
import { getEnv } from '../env';
import { resolveBoundIdentity } from './version/gates';
import { isResourceStatus, type ResourceStatus } from './visibility';
import { assertResourceInfoExists, assertSingleResourceSubject } from './readInfo';

export type ResourceDetails = {
  resourceId: string;
  resourceName: string;
  resourceTitle: string;
  resourceTypeCode: string;
  subjectType: 1;
  userId: number;
  intro: string;
  tags: string[];
  coverImages: string[];
  status: ResourceStatus;
  latestVersion: string;
};
type DetailsInput = {
  cwd: string;
  source?: string;
  file?: string;
  homeDir?: string;
  apis?: { info?: PlatformRead };
};
const NETWORK_FAILURE = {
  code: 'RESOURCE_INFO_REQUEST_FAILED',
  message: '资源资料读取失败：网络连接中断或请求超时，请检查网络或代理设置后重试',
};
const FULL_NAME = /^[^\s/:]+\/[^\s/:]+$/u;
const RESOURCE_ID = /^[a-f\d]{24}$/iu;
const invalid = () => new CliError('平台资源资料响应不完整或格式无效，未输出资料', 'RESOURCE_INFO_RESPONSE_INVALID');
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const stringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((v) => typeof v === 'string');

/** 精确目标只允许ID或完整授权名；标题和本地选择器前缀不能被猜成线上目标。 */
function exactSource(source: string): string {
  if (!RESOURCE_ID.test(source) && !FULL_NAME.test(source))
    throw new CliError('请提供精确资源ID或完整授权标识 username/name', 'RESOURCE_INFO_TARGET_INVALID');
  return source;
}

/** 复制允许公开的资料字段，不能以裸DTO或失败信封中的data伪造查询成功。 */
function detailsData(response: unknown): ResourceDetails {
  if (!object(response) || classifyApiResponse(response).kind !== 'success' || !object(response.data))
    throw new CliError(platformResponseMessage(response) ?? invalid().message, invalid().code);
  const data = response.data;
  if (
    !nonempty(data.resourceId) ||
    !nonempty(data.resourceName) ||
    !FULL_NAME.test(data.resourceName) ||
    !nonempty(data.resourceTitle) ||
    !nonempty(data.resourceTypeCode) ||
    typeof data.userId !== 'number' ||
    !Number.isSafeInteger(data.userId) ||
    typeof data.intro !== 'string' ||
    !stringArray(data.tags) ||
    !stringArray(data.coverImages) ||
    !isResourceStatus(data.status) ||
    typeof data.latestVersion !== 'string'
  )
    throw invalid();
  assertSingleResourceSubject(data);
  return {
    resourceId: data.resourceId,
    resourceName: data.resourceName,
    resourceTitle: data.resourceTitle,
    resourceTypeCode: data.resourceTypeCode,
    subjectType: 1,
    userId: data.userId,
    intro: data.intro,
    tags: [...data.tags],
    coverImages: [...data.coverImages],
    status: data.status as ResourceDetails['status'],
    latestVersion: data.latestVersion,
  };
}

/** 查询本人资源；未发行、冻结或下架不套写门禁，任何结果都不改身份/稿/远端。 */
export async function readResourceDetails(input: DetailsInput): Promise<ResourceDetails> {
  if (input.source !== undefined && input.file !== undefined)
    throw new CliError('位置目标与 --resource 不能同时提供', 'RESOURCE_INFO_TARGET_CONFLICT');
  const source = input.source === undefined ? undefined : exactSource(input.source);
  const env = getEnv();
  const auth = requireAuth(input);
  const local = source === undefined ? resolveBoundIdentity(input.cwd, input.file) : undefined;
  const target = source ?? local!.resourceId!;
  const assertContext = () => {
    try {
      if (getEnv() === env && requireAuth(input).userId === auth.userId) return;
    } catch {
      // 凭据暂不可读也不能输出先前账号的资料；不清理或改写选择器。
    }
    throw new CliError('当前账号或环境已变化或无法复核，未输出资源资料', 'RESOURCE_INFO_CONTEXT_CHANGED');
  };
  let response: unknown;
  try {
    const params = { resourceIdOrName: target };
    response = await (input.apis?.info ?? FServiceAPI.Resource.info)(params);
  } catch (error) {
    assertContext();
    throwPlatformReadError(
      error,
      apiFailureDetails(error)?.kind === 'network'
        ? NETWORK_FAILURE
        : { code: NETWORK_FAILURE.code, message: '暂无法读取资源资料，请稍后重试' },
    );
  }
  assertContext();
  assertResourceInfoExists(response);
  const details = detailsData(response);
  if (
    (source?.includes('/') ? details.resourceName !== source : details.resourceId !== target) ||
    (local?.resourceName !== undefined && details.resourceName !== local.resourceName)
  )
    throw new CliError('平台返回的资源身份与查询目标不一致，未输出资料', 'RESOURCE_INFO_IDENTITY_MISMATCH');
  if (details.userId !== auth.userId)
    throw new CliError('只能查看当前账号的作者资源资料；其他资源请使用市场查询', 'RESOURCE_INFO_NOT_OWNER');
  return details;
}

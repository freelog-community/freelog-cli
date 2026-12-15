/** 上下架只改公开范围：public=1、unlisted=8、offline=4；两种上架共用资格与写后核验。 */

import { createHash } from 'node:crypto';
import { CliError } from '../../core/errors';
import { headlessPrompts } from '../../core/headlessInteraction';
import type { PromptPort } from '../../ports/interaction';
import { withProjectLock } from '../../local/lock';
import {
  closeRemoteOperation,
  createRemoteOperation,
  markRemoteOperationRejected,
  markRemoteOperationSending,
  withRemoteOperationsLock,
  type RemoteOperationScope,
  type ResourceShelfScope,
} from '../../local/remoteOperations';
import { FServiceAPI, ApiResponseError, apiFailureDetails, classifyApiResponse } from '../../platform/api';
import { requireAuth } from '../account/requireAuth';
import { getEnv } from '../env';
import { assertRemoteResourceWritable, resolveBoundIdentity } from './version/gates';
import { assertSingleResourceSubject, readResourceInfo, resourceWriteContext } from './readInfo';
import { shelfRecoveryCommand, shelfStatusEvidence } from './shelfRecovery';
import { platformFailureMessage, platformRejectionDescription, safePlatformMessage } from '../../core/platformError';
import {
  isListedResourceStatus,
  resourceVisibilityLabel,
  resourceVisibilityStatus,
  type ResourceVisibility,
} from './visibility';

export type ShelfApis = {
  info?: (params: Record<string, unknown>) => Promise<unknown>;
  update?: (params: Record<string, unknown>) => Promise<unknown>;
};

async function loadInfo(resourceId: string, apis?: ShelfApis): Promise<Record<string, unknown>> {
  const infoApi = apis?.info ?? ((params) => FServiceAPI.Resource.info(params as never));
  return readResourceInfo(infoApi, resourceId, {
    isLoadLatestVersionInfo: 1,
    isLoadPolicyInfo: 1,
  });
}

/** 上架前置门禁：必须已发过版本、至少一条启用策略（对照 Console 上架按钮的校验）。 */
export function validateForOnline(info: Record<string, unknown>): void {
  if (!info.latestVersion) {
    // i18n: cli.online.no_version
    throw new CliError('上架须已有版本', 'ONLINE_NO_VERSION');
  }
  if (!Array.isArray(info.policies)) throw new CliError('平台策略列表无效，无法确认可上架', 'ONLINE_INFO_INVALID');
  if (!info.policies.some((item) => item && typeof item === 'object' && item.status === 1)) {
    // i18n: cli.online.no_policy
    throw new CliError('上架须至少一条启用策略', 'ONLINE_NO_POLICY');
  }
}

type ShelfInput = {
  prompts?: PromptPort;
  cwd: string;
  file?: string;
  homeDir?: string;
  apis?: ShelfApis;
  yes?: boolean;
  json?: boolean;
  visibility?: ResourceVisibility;
};
export type ShelfResult = { resourceId: string; status: 0 | 1 | 4 | 8; changed: boolean };

/** 上下架及只读预检共享身份、主体类型和状态检查。 */
export function assertShelfResource(info: Record<string, unknown>, resourceId: string, authUserId: number): void {
  assertRemoteResourceWritable({ info, resourceId, authUserId });
  assertSingleResourceSubject(info);
  if (![0, 1, 4, 8].includes(info.status as number))
    throw new CliError('平台资源状态无效，拒绝修改上下架', 'RESOURCE_STATUS_INVALID');
}

async function changeShelf(input: ShelfInput, desired: 1 | 4 | 8): Promise<ShelfResult> {
  const env = getEnv();
  const auth = requireAuth({ cwd: input.cwd, homeDir: input.homeDir });
  return withProjectLock(
    input.cwd,
    () => changeShelfLocked(input, { env, userId: auth.userId, homeDir: input.homeDir }, desired),
    desired === 4 ? 'offline' : 'online',
  );
}

async function changeShelfLocked(
  input: ShelfInput,
  account: RemoteOperationScope,
  desired: 1 | 4 | 8,
): Promise<ShelfResult> {
  const { userId: authUserId } = account;
  const identity = resolveBoundIdentity(input.cwd, input.file);
  const resourceId = identity.resourceId!;
  const scope = { ...account, resourceShelfId: resourceId };
  const assertContext = resourceWriteContext(input, identity, authUserId);
  const info = await loadInfo(resourceId, input.apis);
  assertContext();
  assertShelfResource(info, resourceId, authUserId);
  const listing = isListedResourceStatus(desired);
  if (listing) validateForOnline(info);
  if (info.status === desired || (desired === 4 && info.status === 0)) {
    return { resourceId, status: info.status as 0 | 1 | 4 | 8, changed: false };
  }
  const policyNames = listing
    ? (info.policies as Record<string, unknown>[])
        .filter((item) => item && typeof item === 'object' && item.status === 1)
        .map((item) =>
          typeof item.policyName === 'string' && item.policyName
            ? item.policyName
            : typeof item.policyId === 'string'
              ? item.policyId
              : '（策略名称缺失）',
        )
    : [];
  await (input.prompts ?? headlessPrompts).confirmWrite(
    `${listing ? resourceVisibilityLabel(desired) : '下架'}资源\n标识：${identity.resourceName ?? identity.resourceId}\n版本：${String(info.latestVersion ?? '无')}${listing ? `\n启用策略：${policyNames.join('、')}` : ''}${desired === 8 ? '\n非公开上架不会在公共市场或搜索结果中显示。' : ''}`,
    input.yes,
    input.json ? 'stderr' : undefined,
  );
  return withRemoteOperationsLock(scope, async () => {
    assertContext();
    return sendShelfChange(input, scope, desired, assertContext);
  });
}

async function sendShelfChange(
  input: ShelfInput,
  scope: ResourceShelfScope,
  desired: 1 | 4 | 8,
  assertContext: () => void,
): Promise<ShelfResult> {
  const resourceId = scope.resourceShelfId;
  const request = { resourceId, status: desired };
  const followup = `可执行 ${shelfRecoveryCommand(resourceId)} 查看待办并核对线上状态。`;
  const update = input.apis?.update ?? ((params) => FServiceAPI.Resource.update(params as never));
  const unknown = (cause?: unknown) => {
    const reason =
      cause instanceof CliError && cause.code !== 'SHELF_RESULT_UNKNOWN'
        ? safePlatformMessage(cause.message)
        : platformFailureMessage(cause, '');
    return new CliError(`上下架结果未知。${reason ? `原因：${reason}。` : ''}${followup}`, 'SHELF_RESULT_UNKNOWN');
  };
  const prepared = createRemoteOperation(scope, {
    kind: 'resource-shelf',
    targetType: 1,
    targetId: resourceId,
    sourceId: resourceId,
    policyIds: [],
    previousIds: [],
    shelfStatus: desired,
    requestSha256: createHash('sha256').update(JSON.stringify(request)).digest('hex'),
  });
  const record = markRemoteOperationSending(scope, prepared);
  // 落盘会等待磁盘。实际调用 SDK 前重新确认登录及目标，避免用刚切换的登录态发送。
  try {
    assertContext();
  } catch (error) {
    try {
      closeRemoteOperation(scope, record);
    } catch {
      throw new CliError(
        `账号、环境或本地资源身份已变化，上下架请求尚未发送，本地待办未能清理。${followup}`,
        'RESOURCE_CONTEXT_CHANGED',
      );
    }
    throw error;
  }
  try {
    const response = await update(request);
    const rejection = new ApiResponseError('平台拒绝资源上下架', response);
    if (rejection.rejection) throw rejection;
    if (classifyApiResponse(response).kind !== 'success') throw unknown();
  } catch (error) {
    const rejection = platformRejectionDescription(error);
    const failure = apiFailureDetails(error);
    if (rejection && failure?.kind === 'rejected') {
      try {
        const rejected = markRemoteOperationRejected(scope, record, { ret: failure.ret, errCode: failure.errCode });
        closeRemoteOperation(scope, rejected);
      } catch {
        throw new CliError(`${rejection.message}。上下架待办未清理，${followup}`, rejection.code);
      }
      throw new CliError(rejection.message, rejection.code);
    }
    throw unknown(error);
  }
  let after: Record<string, unknown>;
  try {
    // PUT已可能生效；原上下文变化只能报告未知，不能转去新账号/环境认领成功。
    assertContext();
    after = await loadInfo(resourceId, input.apis);
    assertContext();
  } catch (error) {
    throw unknown(error);
  }
  try {
    const current = shelfStatusEvidence(after, resourceId, scope.userId);
    if (current.status !== desired || current.frozen) throw new Error('Shelf mismatch');
  } catch {
    throw new CliError(`上下架写入后状态读回不一致。${followup}`, 'SHELF_VERIFY_FAILED');
  }
  try {
    closeRemoteOperation(scope, record);
  } catch {
    throw new CliError(`线上已达到目标状态，本地待办未清理。${followup}`, 'SHELF_LOCAL_CLEANUP_FAILED');
  }
  return { resourceId, status: desired, changed: true };
}

/** 上架：版本及策略门禁不能被yes或幂等分支绕过。 */
export async function onlineResource(input: ShelfInput): Promise<ShelfResult> {
  return changeShelf(input, resourceVisibilityStatus(input.visibility));
}

/** 下架：status0/4保留原状态；真正写入只用4，不要求策略。 */
export async function offlineResource(input: ShelfInput): Promise<ShelfResult> {
  return changeShelf(input, 4);
}

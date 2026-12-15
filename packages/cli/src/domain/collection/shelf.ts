/** 合集独立上下架：不复用普通资源身份解析，也不隐式修改策略、目录或表单。 */

import { CliError } from '../../core/errors';
import { headlessPrompts } from '../../core/headlessInteraction';
import type { InteractionOptions } from '../../ports/interaction';
import { FServiceAPI } from '../../platform/api';
import { requireAuth } from '../account/requireAuth';
import { getEnv } from '../env';
import { resolveCollectionTarget, type CollectionTargetApis } from './target';
import { assertCollectionWriteTarget, captureCollectionWriteTarget, recheckCollectionWriteTarget } from './writeTarget';
import {
  isListedResourceStatus,
  resourceVisibilityLabel,
  resourceVisibilityStatus,
  type ResourceVisibility,
} from '../resource/visibility';

export type CollectionShelfApis = CollectionTargetApis & {
  update?: (params: Record<string, unknown>) => Promise<unknown>;
};

function assertWritable(target: Awaited<ReturnType<typeof resolveCollectionTarget>>): void {
  if (Number(target.info.status) === 2) throw new CliError('冻结合集不能修改上下架状态', 'COLLECTION_FROZEN');
  if (target.info.rssSource === 'yes' || (typeof target.info.feedUrl === 'string' && target.info.feedUrl.trim())) {
    throw new CliError('RSS 合集当前不支持 CLI 上下架', 'COLLECTION_RSS_READONLY');
  }
}

function hasEnabledPolicy(info: Record<string, unknown>): boolean {
  return (
    Array.isArray(info.policies) &&
    info.policies.some(
      (policy) => policy && typeof policy === 'object' && Number((policy as Record<string, unknown>).status) === 1,
    )
  );
}

async function writeAndVerifyStatus<TStatus extends 1 | 4 | 8>(
  input: InteractionOptions & {
    cwd: string;
    selector?: string;
    homeDir?: string;
    yes?: boolean;
    expectedStatus: TStatus;
    action: '公开上架' | '非公开上架' | '下架';
    apis?: CollectionShelfApis;
  },
): Promise<{ resourceId: string; status: TStatus; changed: boolean }> {
  const env = getEnv();
  const ownerId = requireAuth(input).userId;
  let target = await resolveCollectionTarget(input);
  const anchor = { ...captureCollectionWriteTarget(target, env), ownerId };
  assertCollectionWriteTarget(input, anchor);
  const needsWrite = (fresh: typeof target) => {
    assertWritable(fresh);
    if (isListedResourceStatus(input.expectedStatus)) {
      if (!fresh.info.latestVersion)
        throw new CliError('上架须先发布合集；请先执行 collection publish', 'COLLECTION_ONLINE_NO_VERSION');
      if (!hasEnabledPolicy(fresh.info))
        throw new CliError(
          '上架须至少一条启用的合集自身策略；当前请先在 Console 配置并启用后再试',
          'COLLECTION_ONLINE_NO_POLICY',
        );
    }
    if (Number(fresh.info.status) === input.expectedStatus) return false;
    return true;
  };
  const unchanged = () => ({ resourceId: anchor.resourceId, status: input.expectedStatus, changed: false });
  if (!needsWrite(target)) return unchanged();
  if (isListedResourceStatus(input.expectedStatus)) {
    target = await recheckCollectionWriteTarget(input, anchor);
    assertCollectionWriteTarget(input, anchor);
    if (!needsWrite(target)) return unchanged();
  }
  await (input.prompts ?? headlessPrompts).confirmWrite(
    `${input.action}合集\n目标：${target.resourceName}\n授权标识：${target.resourceName}${input.expectedStatus === 8 ? '\n非公开上架不会在公共市场或搜索结果中显示。' : ''}`,
    input.yes,
  );
  assertCollectionWriteTarget(input, anchor);
  target = await recheckCollectionWriteTarget(input, anchor);
  assertCollectionWriteTarget(input, anchor);
  if (!needsWrite(target)) return unchanged();
  const update = input.apis?.update ?? ((params) => FServiceAPI.Resource.update(params as never));
  // No await between this last synchronous anchor check and the single status write.
  assertCollectionWriteTarget(input, anchor);
  try {
    await update({ resourceId: anchor.resourceId, status: input.expectedStatus });
  } catch (error) {
    // 状态是唯一可重读的幂等事实；上下文已切换时不去新环境认领成功。
    try {
      assertCollectionWriteTarget(input, anchor);
      const afterError = await recheckCollectionWriteTarget(input, anchor);
      assertCollectionWriteTarget(input, anchor);
      if (Number(afterError.info.status) === input.expectedStatus) {
        return { resourceId: anchor.resourceId, status: input.expectedStatus, changed: true };
      }
    } catch {
      // 保留原始写错误，绝不盲目重试。
    }
    throw error;
  }
  try {
    assertCollectionWriteTarget(input, anchor);
    const verified = await recheckCollectionWriteTarget(input, anchor);
    assertCollectionWriteTarget(input, anchor);
    if (Number(verified.info.status) !== input.expectedStatus) throw new Error('status mismatch');
  } catch {
    throw new CliError(
      `${input.action}后状态或身份读回无法核验；请先核对原环境结果，勿重发`,
      'COLLECTION_SHELF_VERIFY_FAILED',
    );
  }
  return { resourceId: anchor.resourceId, status: input.expectedStatus, changed: true };
}

/** 上架必须已有发布快照和合集自身启用策略；不会代替用户创建或启用策略。 */
export async function onlineCollection(
  input: InteractionOptions & {
    cwd: string;
    selector?: string;
    homeDir?: string;
    yes?: boolean;
    visibility?: ResourceVisibility;
    apis?: CollectionShelfApis;
  },
): Promise<{ resourceId: string; status: 1 | 8; changed: boolean }> {
  const expectedStatus = resourceVisibilityStatus(input.visibility);
  return writeAndVerifyStatus({ ...input, expectedStatus, action: resourceVisibilityLabel(expectedStatus) });
}

/** 下架不要求策略或已发布目录；不删除可恢复数据。 */
export async function offlineCollection(
  input: InteractionOptions & {
    cwd: string;
    selector?: string;
    homeDir?: string;
    yes?: boolean;
    apis?: CollectionShelfApis;
  },
): Promise<{ resourceId: string; status: 4; changed: boolean }> {
  return writeAndVerifyStatus({ ...input, expectedStatus: 4, action: '下架' });
}

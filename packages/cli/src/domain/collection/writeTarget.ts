/** 固定写入主体；异步查询前后同步核账号、环境和实际磁盘身份，不宣称远端原子 CAS。 */
import { CliError } from '../../core/errors';
import { readCollectionIdentity } from '../../local/identity';
import type { CollectionIdentityRecord, FreelogEnv } from '../../local/types';
import { requireAuth } from '../account/requireAuth';
import { getEnv } from '../env';
import { resolveCollectionTarget, type ResolvedCollectionTarget } from './target';

type TargetInput = Parameters<typeof resolveCollectionTarget>[0];
type LocalAnchor = Pick<CollectionIdentityRecord, 'n' | 'resourceId' | 'resourceName' | 'name' | 'typeCode' | 'env'>;
export type CollectionWriteTarget = {
  resourceId: string;
  resourceName: string;
  typeCode: string;
  ownerId: unknown;
  env: FreelogEnv;
  local?: LocalAnchor;
};

/** 复制不变量，不持有可被调用方改动的详情或身份引用；标题不是身份。 */
export function captureCollectionWriteTarget(
  target: ResolvedCollectionTarget,
  env: FreelogEnv = getEnv(),
): CollectionWriteTarget {
  const local = target.local;
  return {
    resourceId: target.resourceId,
    resourceName: target.resourceName,
    typeCode: target.typeCode,
    ownerId: target.info.userId,
    env,
    ...(local
      ? {
          local: {
            n: local.n,
            resourceId: local.resourceId,
            resourceName: local.resourceName,
            name: local.name,
            typeCode: local.typeCode,
            env: local.env,
          },
        }
      : {}),
  };
}

/** 最后一个 await 后仍读实际原 n；读坏、删除或换绑均不能接手先前预览。 */
export function assertCollectionWriteTarget(
  input: Pick<TargetInput, 'cwd' | 'homeDir'>,
  anchor: CollectionWriteTarget,
  code: 'COLLECTION_TARGET_CHANGED' | 'COLLECTION_LISTING_LOCAL_CHANGED' = 'COLLECTION_TARGET_CHANGED',
): void {
  let unchanged: boolean;
  try {
    unchanged = getEnv() === anchor.env && requireAuth(input).userId === anchor.ownerId;
    if (unchanged && anchor.local) {
      const actual = readCollectionIdentity(input.cwd, anchor.local.n);
      unchanged =
        actual.resourceId === anchor.local.resourceId &&
        actual.resourceName === anchor.local.resourceName &&
        actual.name === anchor.local.name &&
        actual.typeCode === anchor.local.typeCode &&
        actual.env === anchor.local.env;
    }
  } catch {
    unchanged = false;
  }
  if (!unchanged) {
    if (code === 'COLLECTION_LISTING_LOCAL_CHANGED') {
      // i18n: cli.collection.listing_local_changed
      throw new CliError(
        '合集展示信息已写入并读回；本地身份或账号已变化，未更新标题缓存。请先核对线上结果，勿直接重发。',
        code,
      );
    }
    // i18n: cli.collection.target_changed
    throw new CliError('合集身份、账号或环境已变化，未提交本次修改', code);
  }
}

/** 只重读原始 ID，不再次默认选择；具体冻结/RSS规则仍由各用例负责。 */
export async function recheckCollectionWriteTarget(
  input: TargetInput,
  anchor: CollectionWriteTarget,
): Promise<ResolvedCollectionTarget> {
  assertCollectionWriteTarget(input, anchor);
  const fresh = await resolveCollectionTarget({ ...input, selector: `id:${anchor.resourceId}` });
  assertCollectionWriteTarget(input, anchor);
  if (
    fresh.resourceId !== anchor.resourceId ||
    fresh.resourceName !== anchor.resourceName ||
    fresh.typeCode !== anchor.typeCode ||
    fresh.info.userId !== anchor.ownerId
  ) {
    // i18n: cli.collection.target_changed
    throw new CliError('合集主体或归属已变化，未提交本次修改', 'COLLECTION_TARGET_CHANGED');
  }
  return fresh;
}

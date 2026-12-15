/** 目录添加的读DTO：分组来自服务端，目录回读只核验，不能反推新增成功。 */
import { CliError } from '../../core/errors';
import { safePlatformMessage } from '../../core/platformError';
import { classifyApiResponse } from '../../platform/api';
import type { CollectionCatalogueItem } from './catalogue';
import type { ItemAddOutcome } from '../../local/remoteOperationPlans';

export type CollectionItemAddResult = {
  added: string[];
  unchanged: string[];
  failed: Array<{ resourceId: string; reason: string }>;
  /** Completed signing stages survive later catalogue failures; not all of these contracts were newly created. */
  retainedContractIds?: string[];
};

/** POST已经可能发生；不暴露原始响应/异常，也不引导直接重发。 */
export function collectionItemAddUnknown(): CliError {
  return new CliError(
    '目录添加结果无法确认；请先用 collection item list 及网页核对实际结果，勿直接重复执行。',
    'COLLECTION_ITEM_RESULT_UNKNOWN',
  );
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 完整成功信封中的三个数组必须是本次POST来源ID的精确分区。 */
export function parseCollectionItemAddResult(
  response: unknown,
  requested: readonly string[],
): {
  added: Set<string>;
  ignored: Map<string, string>;
  failed: Map<string, string>;
  outcome: ItemAddOutcome;
} {
  if (!record(response) || classifyApiResponse(response).kind !== 'success' || !record(response.data))
    throw collectionItemAddUnknown();
  const { addSuccessfulItems, addFailedItems, ignoreItems } = response.data;
  if (!Array.isArray(addSuccessfulItems) || !Array.isArray(addFailedItems) || !Array.isArray(ignoreItems))
    throw collectionItemAddUnknown();
  const expected = new Set(requested),
    seen = new Set<string>();
  const added = new Set<string>(),
    ignored = new Map<string, string>(),
    failed = new Map<string, string>();
  const outcome: ItemAddOutcome = { added: [], unchanged: [], failed: [] };
  for (const [kind, rows] of [
    ['added', addSuccessfulItems],
    ['failed', addFailedItems],
    ['ignored', ignoreItems],
  ] as const) {
    for (const row of rows) {
      if (
        !record(row) ||
        typeof row.resourceId !== 'string' ||
        !expected.has(row.resourceId) ||
        seen.has(row.resourceId)
      )
        throw collectionItemAddUnknown();
      seen.add(row.resourceId);
      if (kind === 'failed') {
        if (typeof row.reason !== 'string') throw collectionItemAddUnknown();
        const reason = safePlatformMessage(row.reason) ?? '平台拒绝添加该单品';
        failed.set(row.resourceId, reason);
        outcome.failed.push({ resourceId: row.resourceId, reason });
      } else {
        if (typeof row.itemTitle !== 'string') throw collectionItemAddUnknown();
        if (kind === 'added') {
          added.add(row.resourceId);
          outcome.added.push({ resourceId: row.resourceId, itemTitle: row.itemTitle });
        } else {
          if (typeof row.itemId !== 'string' || !row.itemId.trim() || /[\s\p{Cc}\p{Cf}]/u.test(row.itemId))
            throw collectionItemAddUnknown();
          ignored.set(row.resourceId, row.itemId);
          outcome.unchanged.push({ resourceId: row.resourceId, itemId: row.itemId, itemTitle: row.itemTitle });
        }
      }
    }
  }
  if (seen.size !== expected.size) throw collectionItemAddUnknown();
  return { added, ignored, failed, outcome };
}

/** 同一来源重复出现或任一分组与回读矛盾，整批未知，不猜并发写入的归属。 */
export function reconcileCollectionItemAddResult(
  groups: ReturnType<typeof parseCollectionItemAddResult>,
  requested: readonly string[],
  after: readonly CollectionCatalogueItem[],
  unchanged: readonly string[],
  sourceOrder: readonly string[],
): CollectionItemAddResult {
  const bySource = new Map<string, CollectionCatalogueItem[]>();
  for (const item of after) bySource.set(item.resourceId, [...(bySource.get(item.resourceId) ?? []), item]);
  for (const id of requested) {
    const matches = bySource.get(id) ?? [];
    if (groups.failed.has(id) ? matches.length !== 0 : matches.length !== 1) throw collectionItemAddUnknown();
    if (groups.ignored.has(id) && matches[0]?.itemId !== groups.ignored.get(id)) throw collectionItemAddUnknown();
  }
  return {
    added: requested.filter((id) => groups.added.has(id)),
    unchanged: sourceOrder.filter((id) => unchanged.includes(id) || groups.ignored.has(id)),
    failed: requested
      .filter((id) => groups.failed.has(id))
      .map((resourceId) => ({ resourceId, reason: groups.failed.get(resourceId)! })),
  };
}

/** 失败原因是数据而非终端指令；JSON转义C0后补齐C1/方向及分隔控制。 */
export function collectionItemAddSummary(result: CollectionItemAddResult): string {
  const summary = `已添加：${result.added.join('、') || '无'}；未变更：${result.unchanged.join('、') || '无'}${result.retainedContractIds?.length ? `；已建立/复用合同仍保留：${result.retainedContractIds.join('、')}（不表示已获得授权）` : ''}`;
  if (!result.failed.length) return summary;
  const failures = result.failed.map(
    ({ resourceId, reason }) =>
      `${resourceId} ${JSON.stringify(reason || '平台未提供失败原因').replace(
        /[\p{Cc}\p{Cf}\u2028\u2029]/gu,
        (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
      )}`,
  );
  return `${summary}；失败：${failures.join('、')}`;
}

/** 仅携带已由添加用例完整确认的分组；未知结果继续使用普通受控错误。 */
export class CollectionItemAddPartialFailure extends CliError {
  constructor(readonly result: CollectionItemAddResult) {
    super(collectionItemAddSummary(result), 'COLLECTION_ITEM_ADD_PARTIAL');
  }
}

/** 添加命令的局部批量协议；白名单投影不展开响应、正文或异常对象。 */
export function collectionItemAddJson(result: CollectionItemAddResult): string {
  const hasFailed = result.failed.length > 0;
  return JSON.stringify({
    schemaVersion: 1,
    outcome: hasFailed ? (result.added.length || result.unchanged.length ? 'partial' : 'failed') : 'completed',
    added: result.added.map((id) => id),
    unchanged: result.unchanged.map((id) => id),
    failed: result.failed.map(({ resourceId, reason }) => ({ resourceId, reason })),
    ...(result.retainedContractIds !== undefined
      ? { retainedContractIds: result.retainedContractIds.map((id) => id) }
      : {}),
    ...(hasFailed ? { code: 'COLLECTION_ITEM_ADD_PARTIAL', message: collectionItemAddSummary(result) } : {}),
  }).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, (char) =>
    char
      .split('')
      .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`)
      .join(''),
  );
}

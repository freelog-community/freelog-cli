/**
 * 节点自建合集的成员关系与节点侧授权观察。只操作本节点普通展品，不签约、不发行资源。
 * 完整目录用于写前重核及恢复；关键词分页只用于展示，不能充当写入快照。
 */
import { CliError } from '../../../core/errors';
import { pageNumber } from '../../../core/pagination';
import { FServiceAPI } from '../../../platform/api';
import { pageData } from '../../../platform/pagination';
import { object, request } from '../../../platform/response';
import { exactId, operationScope, parseExhibit } from '../access';
import { assertNodeAccount } from '../../node/service';
import { readCollection, withCollectionActor, type CollectionInput } from './access';
import { collectionMutation } from './mutation';
import { isResourceStatus } from '../../resource/visibility';

export type CollectionItem = {
  itemId: string;
  itemTitle: string;
  sortId: number;
  exhibitId: string;
  presentableName: string;
  resourceId: string;
  resourceType: string[];
  createDate?: string;
  resourceFirstVersionReleaseDate?: string;
};
export type MembershipState = { collectionId: string; nodeId: number; exhibitIds: string[] };
export type RemovalState = {
  collectionId: string;
  nodeId: number;
  items: { itemId: string; exhibitId: string }[];
};
export type Directory = { collectionId: string; nodeId: number; items: CollectionItem[] };
const INVALID = 'EXHIBIT_COLLECTION_ITEMS_INVALID';
const MAX_ITEMS = 3000;

function invalid(): never {
  throw new CliError('展品合集目录不完整或身份、排序键不可信', INVALID);
}

function parseItem(value: unknown, node: number): CollectionItem {
  if (!object(value) || !object(value.mountPresentableInfo)) invalid();
  const mount = value.mountPresentableInfo;
  if (!object(mount.resourceInfo)) invalid();
  const source = mount.resourceInfo;
  if (
    typeof value.itemTitle !== 'string' ||
    typeof value.sortId !== 'number' ||
    !Number.isFinite(value.sortId) ||
    typeof mount.presentableName !== 'string' ||
    !mount.presentableName ||
    (mount.nodeId !== undefined && mount.nodeId !== node) ||
    !Array.isArray(source.resourceType) ||
    !source.resourceType.length ||
    source.resourceType.some((part) => typeof part !== 'string' || !part)
  )
    invalid();
  const result: CollectionItem = {
    itemId: exactId(value.itemId, INVALID),
    itemTitle: value.itemTitle,
    sortId: value.sortId,
    exhibitId: exactId(mount.presentableId, INVALID),
    presentableName: mount.presentableName,
    resourceId: exactId(source.resourceId, INVALID),
    resourceType: [...source.resourceType] as string[],
  };
  for (const key of ['createDate', 'resourceFirstVersionReleaseDate'] as const) {
    if (value[key] !== undefined) {
      if (typeof value[key] !== 'string') invalid();
      result[key] = value[key];
    }
  }
  return result;
}

function uniqueItems(items: CollectionItem[]): void {
  for (const key of ['itemId', 'exhibitId', 'sortId'] as const)
    if (new Set(items.map((item) => item[key])).size !== items.length) invalid();
}

async function itemPage(
  input: CollectionInput,
  id: string,
  node: number,
  page: number,
  keywords?: string,
  sortType: 1 | -1 = 1,
) {
  const data = await request(
    input.apis?.collectionItems ?? ((params) => FServiceAPI.Exhibit.getItemsFromPresentableCollection(params as never)),
    {
      presentableId: id,
      skip: (page - 1) * 50,
      limit: 50,
      sortField: 'sortId',
      sortType,
      isLoadLatestVersionInfo: 1,
      ...(keywords ? { keywords } : {}),
    },
    INVALID,
  );
  const { rows, total } = pageData(data, page, INVALID);
  if (total > MAX_ITEMS) throw new CliError('展品合集目录超出3000项边界，未继续写入', INVALID);
  const items = rows.map((row) => parseItem(row, node));
  uniqueItems(items);
  return { items, total };
}

/** 有界读取未过滤的完整目录；跨页总数变化或重复时停止，不把它当原子服务器快照。 */
export async function readCollectionDirectory(input: CollectionInput, collectionId: string): Promise<Directory> {
  const scope = operationScope(input);
  try {
    const { exhibit } = await readCollection(input, collectionId);
    const first = await itemPage(input, collectionId, exhibit.nodeId, 1);
    const items = [...first.items];
    for (let page = 2; items.length < first.total; page++) {
      const next = await itemPage(input, collectionId, exhibit.nodeId, page);
      if (next.total !== first.total) invalid();
      items.push(...next.items);
    }
    if (items.length !== first.total) invalid();
    uniqueItems(items);
    return { collectionId, nodeId: exhibit.nodeId, items: items.sort((a, b) => a.sortId - b.sortId) };
  } finally {
    assertNodeAccount(input, scope.userId, scope.env);
  }
}

/** 收录只比较展品集合；此旧投影也用于未标记的历史移除日志，不能替代新移除证明。 */
export async function readCollectionMembershipState(
  input: CollectionInput,
  collectionId: string,
): Promise<MembershipState> {
  return membershipState(await readCollectionDirectory(input, collectionId));
}

function membershipState(directory: Directory): MembershipState {
  return {
    collectionId: directory.collectionId,
    nodeId: directory.nodeId,
    exhibitIds: directory.items.map((item) => item.exhibitId).sort(),
  };
}

/** 移除须保留完整关系身份；标题和排序不改变删除目标，不进入证明。 */
export async function readCollectionRemovalState(input: CollectionInput, collectionId: string): Promise<RemovalState> {
  return removalState(await readCollectionDirectory(input, collectionId));
}

function removalState(directory: Directory): RemovalState {
  return {
    collectionId: directory.collectionId,
    nodeId: directory.nodeId,
    items: directory.items
      .map(({ itemId, exhibitId }) => ({ itemId, exhibitId }))
      .sort((a, b) => (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0)),
  };
}

/** 仅输出节点对成员展品的授权观察；缺行、错身份和非布尔状态都不能补成已授权。 */
export async function listCollectionItems(
  input: CollectionInput & { collectionId: string; page?: number; keywords?: string },
) {
  const scope = operationScope(input);
  try {
    const { exhibit, sortDirection } = await readCollection(input, input.collectionId);
    const page = pageNumber(input.page);
    const { items, total } = await itemPage(
      input,
      input.collectionId,
      exhibit.nodeId,
      page,
      input.keywords?.trim(),
      sortDirection === 'descending' ? -1 : 1,
    );
    let auth = new Map<string, { isAuth: boolean; error?: string }>();
    if (items.length) {
      const data = await request(
        input.apis?.batchAuth ?? ((params) => FServiceAPI.Exhibit.batchAuth(params as never)),
        { nodeId: exhibit.nodeId, authType: 3, presentableIds: items.map((item) => item.exhibitId).join(',') },
        'EXHIBIT_COLLECTION_AUTH_INVALID',
      );
      if (!Array.isArray(data) || data.length !== items.length) invalid();
      const expected = new Set(items.map((item) => item.exhibitId));
      auth = new Map(
        data.map((row) => {
          if (
            !object(row) ||
            typeof row.presentableId !== 'string' ||
            !expected.has(row.presentableId) ||
            typeof row.isAuth !== 'boolean' ||
            (row.nodeId !== undefined && row.nodeId !== exhibit.nodeId) ||
            (row.error !== undefined && typeof row.error !== 'string')
          )
            invalid();
          return [
            row.presentableId,
            { isAuth: row.isAuth, ...(row.error === undefined ? {} : { error: row.error as string }) },
          ];
        }),
      );
      if (auth.size !== items.length) invalid();
    }
    return {
      collectionId: input.collectionId,
      nodeId: exhibit.nodeId,
      sortDirection,
      page,
      pageSize: 50 as const,
      total,
      hasPrevious: page > 1,
      hasNext: page * 50 < total,
      data: items.map((item) => ({ ...item, authorization: auth.get(item.exhibitId)! })),
    };
  } finally {
    assertNodeAccount(input, scope.userId, scope.env);
  }
}

/** 本轮选择必须明确且无重复；所有成员资格先完成，任何坏项都不会留下半批写入。 */
export function collectionSelection(ids: string[], code: string): string[] {
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 || new Set(ids).size !== ids.length)
    throw new CliError('一次须明确选择1至100个不重复的ID', code);
  return ids.map((id) => exactId(id, code));
}

async function assertMember(input: CollectionInput, id: string, node: number): Promise<void> {
  const raw = await request(
    input.apis?.presentableDetails ?? ((params) => FServiceAPI.Exhibit.presentableDetails(params as never)),
    { presentableId: id, isLoadPolicyInfo: 1, isLoadResourceDetailInfo: 1 },
    'EXHIBIT_COLLECTION_MEMBER_INVALID',
  );
  const member = parseExhibit(raw, id);
  if (
    !object(raw) ||
    !object(raw.resourceInfo) ||
    !isResourceStatus(raw.resourceInfo.status) ||
    member.nodeId !== node ||
    member.subjectType !== 1 ||
    !member.resourceType?.length ||
    member.resourceType.includes('主题') ||
    raw.resourceInfo.status === 2
  )
    throw new CliError('只能收录本节点未冻结的普通展品，不能收录主题或嵌套合集', 'EXHIBIT_COLLECTION_MEMBER_INVALID');
}

/** 每块最多4个只读请求；先等已发读取全部结束，再报告失败，不能让悬空读取跨过写入阶段。 */
async function assertMembers(
  input: CollectionInput,
  ids: string[],
  node: number,
  assertActor: () => void,
): Promise<void> {
  for (let offset = 0; offset < ids.length; offset += 4) {
    assertActor();
    const results = await Promise.allSettled(ids.slice(offset, offset + 4).map((id) => assertMember(input, id, node)));
    assertActor();
    const rejected = results.find((result) => result.status === 'rejected');
    if (rejected?.status === 'rejected') {
      if (rejected.reason instanceof CliError) throw rejected.reason;
      throw new CliError('成员资格读取失败，未继续收录', 'EXHIBIT_COLLECTION_MEMBER_INVALID');
    }
  }
}

/** 批量收录只写展品关系；合同与支付既不查询也不执行，部分失败不自动补发。 */
export async function addCollectionItems(input: CollectionInput & { collectionId: string; exhibitIds: string[] }) {
  return withCollectionActor(input, async (assertActor) => {
    const selected = collectionSelection(input.exhibitIds, 'EXHIBIT_COLLECTION_MEMBER_INVALID');
    const directory = await readCollectionDirectory(input, input.collectionId);
    await assertMembers(input, selected, directory.nodeId, assertActor);
    const before = membershipState(directory);
    const added = selected.filter((id) => !before.exhibitIds.includes(id));
    if (before.exhibitIds.length + added.length > MAX_ITEMS)
      throw new CliError('每个展品合集最多3000个成员', 'EXHIBIT_COLLECTION_LIMIT');
    assertActor();
    const result = await collectionMutation(input, {
      collectionId: input.collectionId,
      action: 'add',
      before,
      expected: { ...before, exhibitIds: [...before.exhibitIds, ...added].sort() },
      read: () => readCollectionMembershipState(input, input.collectionId),
      beforeSend: async () => {
        // 确认期间来源可能被冻结或移到其他上下文；资格须在日志武装前重核。
        await assertMembers(input, selected, directory.nodeId, assertActor);
      },
      send:
        input.apis?.addCollectionItems ??
        ((params) => FServiceAPI.Exhibit.addItemsToPresentableCollection(params as never)),
      body: {
        presentableId: input.collectionId,
        addCollectionItems: added.map((presentableId) => ({ presentableId })),
      },
      resolveOutcome: (data) => {
        if (!object(data) || !Array.isArray(data.addFailedItems)) invalid();
        const failedIds = data.addFailedItems.map((row) => {
          if (
            !object(row) ||
            typeof row.presentableId !== 'string' ||
            !added.includes(row.presentableId) ||
            typeof row.reason !== 'string'
          )
            invalid();
          return row.presentableId;
        });
        if (new Set(failedIds).size !== failedIds.length) invalid();
        return {
          failedIds,
          expected: {
            ...before,
            exhibitIds: [...before.exhibitIds, ...added.filter((id) => !failedIds.includes(id))].sort(),
          },
        };
      },
    });
    return {
      ...result,
      status: result.failedIds.length
        ? result.failedIds.length === added.length
          ? ('failed' as const)
          : ('partial' as const)
        : ('complete' as const),
    };
  });
}

/** 仅删除本合集内的精确item关系；不会发送展品、资源或合同删除请求。 */
export async function removeCollectionItems(input: CollectionInput & { collectionId: string; itemIds: string[] }) {
  return withCollectionActor(input, async (assertActor) => {
    const selected = collectionSelection(input.itemIds, 'EXHIBIT_COLLECTION_ITEM_INVALID');
    const directory = await readCollectionDirectory(input, input.collectionId);
    if (selected.some((id) => !directory.items.some((item) => item.itemId === id)))
      throw new CliError('所选itemId不属于当前展品合集', 'EXHIBIT_COLLECTION_ITEM_INVALID');
    const before = removalState(directory);
    assertActor();
    return collectionMutation(input, {
      collectionId: input.collectionId,
      action: 'remove',
      proof: 'item-relations-v1',
      before,
      expected: { ...before, items: before.items.filter((item) => !selected.includes(item.itemId)) },
      read: () => readCollectionRemovalState(input, input.collectionId),
      send:
        input.apis?.removeCollectionItems ??
        ((params) => FServiceAPI.Exhibit.removeItemsFromPresentableCollection(params as never)),
      body: { presentableId: input.collectionId, removeIds: selected.join(','), idType: 'itemId' },
    });
  });
}

/** 节点合集的成员编排和目录展示方向；不改变成员授权，也不复制资源合集排序用例。 */
import { CliError } from '../../../core/errors';
import { FServiceAPI } from '../../../platform/api';
import { readCollection, withCollectionActor, type CollectionInput } from './access';
import { collectionMutation } from './mutation';
import { collectionSelection, readCollectionDirectory, readCollectionMembershipState } from './items';

/** 排序投影按真实有限排序键排列，只固定条目ID序列而不把稀疏键当展示位置。 */
export async function readCollectionOrderState(input: CollectionInput, collectionId: string) {
  const { nodeId, items } = await readCollectionDirectory(input, collectionId);
  return { collectionId, nodeId, itemIds: items.map((item) => item.itemId) };
}

/** 快捷排序只核关系守恒与有效序位；中文及同名顺序由平台负责，恢复另要求可信ACK。 */
export async function readCollectionQuickState(input: CollectionInput, collectionId: string) {
  return readCollectionMembershipState(input, collectionId);
}

/** 把选定条目作为一个块移到最终位置，块内保持原目录顺序；越界不会静默夹值。 */
export async function moveCollectionItems(
  input: CollectionInput & { collectionId: string; itemIds: string[]; position: number },
) {
  return withCollectionActor(input, async (assertActor) => {
    const selected = collectionSelection(input.itemIds, 'EXHIBIT_COLLECTION_ITEM_INVALID');
    const before = await readCollectionOrderState(input, input.collectionId);
    if (!Number.isSafeInteger(input.position) || input.position < 1 || input.position > before.itemIds.length)
      throw new CliError('目标位置须为1至当前成员总数的整数', 'EXHIBIT_COLLECTION_POSITION_INVALID');
    if (selected.some((id) => !before.itemIds.includes(id)))
      throw new CliError('所选itemId不属于当前展品合集', 'EXHIBIT_COLLECTION_ITEM_INVALID');
    const moving = before.itemIds.filter((id) => selected.includes(id));
    const rest = before.itemIds.filter((id) => !selected.includes(id));
    const itemIds = [...rest];
    itemIds.splice(Math.min(input.position - 1, itemIds.length), 0, ...moving);
    assertActor();
    return collectionMutation(input, {
      collectionId: input.collectionId,
      action: 'move',
      before,
      expected: { ...before, itemIds },
      read: () => readCollectionOrderState(input, input.collectionId),
      send:
        input.apis?.manualSort ??
        ((params) => FServiceAPI.Exhibit.setItemsSortFromPresentableCollectionManual(params as never)),
      body: { presentableId: input.collectionId, itemIds: moving, targetSortId: input.position },
    });
  });
}

/** 发送平台的快捷排序规则，确认ACK后返回实际序列，不在CLI猜测中文比较或相同值次序。 */
export async function quickSortCollectionItems(
  input: CollectionInput & { collectionId: string; by: 'added' | 'title' | 'released'; descending?: boolean },
) {
  return withCollectionActor(input, async (assertActor) => {
    const fields = { added: 'createDate', title: 'itemTitle', released: 'resourceFirstVersionReleaseDate' } as const;
    if (!Object.hasOwn(fields, input.by))
      throw new CliError('快捷排序仅支持added/title/released', 'EXHIBIT_COLLECTION_SORT_INVALID');
    const directory = await readCollectionDirectory(input, input.collectionId);
    const field = fields[input.by];
    if (
      directory.items.some(
        (item) =>
          typeof item[field] !== 'string' ||
          !item[field] ||
          (field !== 'itemTitle' && !Number.isFinite(Date.parse(item[field]!))),
      )
    )
      throw new CliError('当前目录缺少排序需要的标题或日期，未提交排序', 'EXHIBIT_COLLECTION_SORT_INVALID');
    const before = {
      collectionId: input.collectionId,
      nodeId: directory.nodeId,
      exhibitIds: directory.items.map((item) => item.exhibitId).sort(),
    };
    let observedOrder: string[] = [];
    assertActor();
    const result = await collectionMutation(input, {
      collectionId: input.collectionId,
      action: 'quick',
      before,
      expected: before,
      force: true,
      read: async () => {
        const observed = await readCollectionDirectory(input, input.collectionId);
        observedOrder = observed.items.map((item) => item.itemId);
        return {
          collectionId: input.collectionId,
          nodeId: observed.nodeId,
          exhibitIds: observed.items.map((item) => item.exhibitId).sort(),
        };
      },
      send:
        input.apis?.quickSort ??
        ((params) => FServiceAPI.Exhibit.setItemsSortFromPresentableCollectionQuick(params as never)),
      body: {
        presentableId: input.collectionId,
        sortField: field,
        sortType: input.descending || input.by !== 'title' ? -1 : 1,
      },
    });
    return { ...result, order: observedOrder };
  });
}

/** 展示方向与成员排序分别存储；它不反转或重写sortId。 */
export async function readCollectionDirectionState(input: CollectionInput, collectionId: string) {
  const { exhibit, sortDirection } = await readCollection(input, collectionId);
  return { collectionId, nodeId: exhibit.nodeId, direction: sortDirection };
}

/** 仅更新catalogueProperty中的目录显示方向，保留所有成员与其他展品资料。 */
export async function setCollectionDirection(
  input: CollectionInput & { collectionId: string; direction: 'ascending' | 'descending' },
) {
  return withCollectionActor(input, async (assertActor) => {
    if (!['ascending', 'descending'].includes(input.direction))
      throw new CliError('展示方向须为ascending或descending', 'EXHIBIT_COLLECTION_DIRECTION_INVALID');
    const before = await readCollectionDirectionState(input, input.collectionId);
    assertActor();
    return collectionMutation(input, {
      collectionId: input.collectionId,
      action: 'direction',
      before,
      expected: { ...before, direction: input.direction },
      read: () => readCollectionDirectionState(input, input.collectionId),
      send:
        input.apis?.updateCollection ?? ((params) => FServiceAPI.Exhibit.updatePresentableCollection(params as never)),
      body: {
        presentableId: input.collectionId,
        catalogueProperty: { collection_sort_list: `collection_sort_${input.direction}` },
      },
    });
  });
}

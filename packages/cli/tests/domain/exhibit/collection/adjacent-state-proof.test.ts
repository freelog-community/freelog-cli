/** EC-R3：相邻动作按自身意图核验，防止把remove的关系证明误用于全部写操作。 */
import { expect, it } from 'vitest';
import { headlessPrompts } from '../../../../src/core/headlessInteraction';
import { listRemoteOperations } from '../../../../src/local/remoteOperations';
import { addCollectionItems } from '../../../../src/domain/exhibit/collection/items';
import { moveCollectionItems, setCollectionDirection } from '../../../../src/domain/exhibit/collection/sort';
import { toggleAutoCollectRule } from '../../../../src/domain/exhibit/collection/autoCollect';
import { useExhibitEditWorkspace, editOk } from '../exhibit-edit-fixture';
import { exhibit, featuresFixture, member } from './collection-features-fixture';

let cwd: string, homeDir: string;
useExhibitEditWorkspace((value) => ({ cwd, homeDir } = value));
const input = () => ({ cwd, homeDir, collectionId: 'collection', yes: true });
const duringConfirmation = (change: () => void) => ({
  ...headlessPrompts,
  confirmWrite: async () => {
    change();
    return '';
  },
});

it('add只新增缺少的展品关系，已有关系换itemId不应被当成remove身份冲突', async () => {
  const f = featuresFixture([member('a')]);
  const result = await addCollectionItems({
    ...input(),
    apis: f.apis,
    exhibitIds: ['a', 'b'],
    prompts: duringConfirmation(() => f.setRows([{ ...member('a', -10), itemId: 'recreated-a' }])),
  });
  expect(f.addCollectionItems).toHaveBeenCalledExactlyOnceWith({
    presentableId: 'collection',
    addCollectionItems: [{ presentableId: 'b' }],
  });
  expect(result).toEqual({
    status: 'complete',
    changed: true,
    failedIds: [],
    state: { collectionId: 'collection', nodeId: 12, exhibitIds: ['a', 'b'] },
  });
  expect(f.rows().map((row) => row.itemId)).toEqual(['recreated-a', 'item-b']);
});

it.each([false, true])('move核item序列：确认期间%s改变顺序，稀疏键同序允许、异序零PUT', async (changedOrder) => {
  const f = featuresFixture([member('a'), member('b', 2), member('c', 3)]);
  f.manualSort.mockImplementationOnce(async () => {
    f.setRows([member('c', -50), member('a', -5), member('b', 800)]);
    return editOk(null);
  });
  const request = moveCollectionItems({
    ...input(),
    apis: f.apis,
    itemIds: ['item-c'],
    position: 1,
    prompts: duringConfirmation(() =>
      f.setRows(
        changedOrder
          ? [member('b', -50), member('a', -5), member('c', 800)]
          : [member('a', -50), member('b', -5), member('c', 800)],
      ),
    ),
  });
  if (changedOrder) {
    await expect(request).rejects.toMatchObject({ code: 'EXHIBIT_COLLECTION_CHANGED' });
    expect(f.manualSort).not.toHaveBeenCalled();
  } else {
    expect((await request).state.itemIds).toEqual(['item-c', 'item-a', 'item-b']);
    expect(f.manualSort).toHaveBeenCalledExactlyOnceWith({
      presentableId: 'collection',
      itemIds: ['item-c'],
      targetSortId: 1,
    });
  }
  expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
});

it('direction只核方向与身份，确认时标题/成员变化不阻止独立方向更新', async () => {
  const f = featuresFixture([member('a')]);
  const result = await setCollectionDirection({
    ...input(),
    apis: f.apis,
    direction: 'descending',
    prompts: duringConfirmation(() => {
      f.setCollection(exhibit('collection', { presentableTitle: '另行修改标题' }));
      f.setRows([member('b', 88)]);
    }),
  });
  expect(result.state).toEqual({ collectionId: 'collection', nodeId: 12, direction: 'descending' });
  expect(f.updateCollection).toHaveBeenCalledExactlyOnceWith({
    presentableId: 'collection',
    catalogueProperty: { collection_sort_list: 'collection_sort_descending' },
  });
  expect(f.rows()).toEqual([member('b', 88)]);
  expect(f.addCollectionItems).not.toHaveBeenCalled();
  expect(f.removeCollectionItems).not.toHaveBeenCalled();
});

it('rules剥离平台元数据但保留完整业务条件，不因服务器补ID阻止停用', async () => {
  const f = featuresFixture();
  const rule = {
    status: 1,
    conditionType: 2,
    filterConditions: [{ key: 'presentableTitle', limitOperatorType: 'INCLUDES', value: '游戏' }],
  };
  f.setRule(rule);
  const result = await toggleAutoCollectRule({
    ...input(),
    apis: f.apis,
    enabled: false,
    prompts: duringConfirmation(() =>
      f.setRule({
        ...rule,
        _id: 'new-platform-id',
        updateDate: '2026-11-15T00:00:00Z',
        filterConditions: [{ ...rule.filterConditions[0], _id: 'platform-condition' }],
      }),
    ),
  });
  expect(f.setCollectRule).toHaveBeenCalledExactlyOnceWith({ presentableId: 'collection', ...rule, status: 0 });
  expect(result.state).toEqual({ collectionId: 'collection', nodeId: 12, rule: { ...rule, status: 0 } });
});

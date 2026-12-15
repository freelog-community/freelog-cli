import { describe, expect, it } from 'vitest';
import {
  moveCollectionItems,
  quickSortCollectionItems,
  readCollectionDirectionState,
  setCollectionDirection,
} from '../../../../src/domain/exhibit/collection/sort';
import { useExhibitEditWorkspace, editOk } from '../exhibit-edit-fixture';
import { featuresFixture, member } from './collection-features-fixture';

let cwd: string, homeDir: string;
useExhibitEditWorkspace((value) => {
  ({ cwd, homeDir } = value);
});
const input = () => ({ cwd, homeDir, yes: true, collectionId: 'collection' });

describe('EC05 节点合集编排', () => {
  it('多选移至末尾保持原相对顺序，位置不是稀疏sortId', async () => {
    const f = featuresFixture([member('a', -1.5), member('b', 10), member('c', 300), member('d', 900)]);
    f.manualSort.mockImplementationOnce(async () => {
      f.setRows([member('c', 1), member('d', 2), member('a', 3), member('b', 4)]);
      return editOk(null);
    });
    const result = await moveCollectionItems({ ...input(), apis: f.apis, itemIds: ['item-b', 'item-a'], position: 4 });
    expect(result.state.itemIds).toEqual(['item-c', 'item-d', 'item-a', 'item-b']);
    expect(f.manualSort).toHaveBeenCalledExactlyOnceWith({
      presentableId: 'collection',
      itemIds: ['item-a', 'item-b'],
      targetSortId: 4,
    });
  });
  it('中间位置及首位有独立预期，无效和非整数位置零PUT', async () => {
    const f = featuresFixture([member('a'), member('b', 2), member('c', 3)]);
    await expect(
      moveCollectionItems({ ...input(), apis: f.apis, itemIds: ['item-a'], position: 0 }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_COLLECTION_POSITION_INVALID' });
    await expect(
      moveCollectionItems({ ...input(), apis: f.apis, itemIds: ['item-a'], position: 1.5 }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_COLLECTION_POSITION_INVALID' });
    expect(f.manualSort).not.toHaveBeenCalled();
    f.manualSort.mockImplementationOnce(async () => {
      f.setRows([member('a'), member('c', 2), member('b', 3)]);
      return editOk(null);
    });
    expect(
      (await moveCollectionItems({ ...input(), apis: f.apis, itemIds: ['item-c'], position: 2 })).state.itemIds,
    ).toEqual(['item-a', 'item-c', 'item-b']);
  });
  it('快捷标题排序只发平台规则，实际同名/中文序列不由CLI重算', async () => {
    const f = featuresFixture([member('a'), member('b', 2)]);
    f.quickSort.mockImplementationOnce(async () => {
      f.setRows([member('b', -0.5), member('a', 30)]);
      return editOk(null);
    });
    const result = await quickSortCollectionItems({ ...input(), apis: f.apis, by: 'title' });
    expect(f.quickSort).toHaveBeenCalledExactlyOnceWith({
      presentableId: 'collection',
      sortField: 'itemTitle',
      sortType: 1,
    });
    expect(result.order).toEqual(['item-b', 'item-a']);
  });
  it.each([
    ['added', 'createDate'],
    ['released', 'resourceFirstVersionReleaseDate'],
  ] as const)('%s快捷默认最近在前', async (by, sortField) => {
    const f = featuresFixture([member('a')]);
    await quickSortCollectionItems({ ...input(), apis: f.apis, by });
    expect(f.quickSort).toHaveBeenCalledExactlyOnceWith({ presentableId: 'collection', sortField, sortType: -1 });
  });
  it('快捷缺日期不猜默认值，成员集合被改动不能报成功', async () => {
    const f = featuresFixture([member('a')]);
    const row = member('a');
    row.createDate = '';
    f.setRows([row]);
    await expect(quickSortCollectionItems({ ...input(), apis: f.apis, by: 'added' })).rejects.toMatchObject({
      code: 'EXHIBIT_COLLECTION_SORT_INVALID',
    });
    expect(f.quickSort).not.toHaveBeenCalled();
    f.setRows([member('a')]);
    f.quickSort.mockImplementationOnce(async () => {
      f.setRows([]);
      return editOk(null);
    });
    await expect(
      quickSortCollectionItems({ ...input(), apis: f.apis, by: 'released', descending: true }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_COLLECTION_WRITE_UNKNOWN' });
  });
  it('展示方向独立保存，成员及排序不变，同值不重复写', async () => {
    const f = featuresFixture([member('a', -1.5)]);
    await setCollectionDirection({ ...input(), apis: f.apis, direction: 'descending' });
    expect(await readCollectionDirectionState({ ...input(), apis: f.apis }, 'collection')).toEqual({
      collectionId: 'collection',
      nodeId: 12,
      direction: 'descending',
    });
    await setCollectionDirection({ ...input(), apis: f.apis, direction: 'descending' });
    expect(f.updateCollection).toHaveBeenCalledTimes(1);
    expect(f.rows()).toEqual([member('a', -1.5)]);
  });
});

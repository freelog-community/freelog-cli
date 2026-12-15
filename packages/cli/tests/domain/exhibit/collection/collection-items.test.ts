import { describe, expect, it } from 'vitest';
import {
  addCollectionItems,
  listCollectionItems,
  readCollectionDirectory,
  removeCollectionItems,
} from '../../../../src/domain/exhibit/collection/items';
import { listRemoteOperations } from '../../../../src/local/remoteOperations';
import { headlessPrompts } from '../../../../src/core/headlessInteraction';
import { useExhibitEditWorkspace, editOk } from '../exhibit-edit-fixture';
import { exhibit, featuresFixture, member } from './collection-features-fixture';

let cwd: string, homeDir: string;
useExhibitEditWorkspace((value) => {
  ({ cwd, homeDir } = value);
});
const input = () => ({ cwd, homeDir, yes: true, collectionId: 'collection' });

describe('EC02–04 节点合集成员', () => {
  it('已有普通展品的来源变非公开上架，仍可加入节点自建展品合集', async () => {
    const f = featuresFixture();
    f.setMember(
      'a',
      exhibit('a', {
        resourceInfo: { resourceId: 'resource-a', resourceTypeCode: 'RT006', resourceType: ['图片'], status: 8 },
      }),
    );
    const result = await addCollectionItems({ ...input(), apis: f.apis, exhibitIds: ['a'] });
    expect(result.status).toBe('complete');
    expect(result.state.exhibitIds).toEqual(['a']);
    expect(f.addCollectionItems).toHaveBeenCalledTimes(1);
  });

  it('两阶段资格读取最多4并发；任一失败须等本块已发读取结束才零写退出', async () => {
    const f = featuresFixture();
    const original = f.apis.presentableDetails!;
    let active = 0,
      peak = 0;
    const visits = new Map<string, number>();
    f.apis.presentableDetails = async (params) => {
      const id = String(params.presentableId);
      if (!id.startsWith('m')) return original(params);
      active++;
      peak = Math.max(peak, active);
      visits.set(id, (visits.get(id) ?? 0) + 1);
      try {
        await new Promise((resolve) => setTimeout(resolve, 2));
        return original(params);
      } finally {
        active--;
      }
    };
    const result = await addCollectionItems({
      ...input(),
      apis: f.apis,
      exhibitIds: Array.from({ length: 9 }, (_, i) => `m${i}`),
    });
    expect(result.status).toBe('complete');
    expect(peak).toBe(4);
    expect(active).toBe(0);
    expect([...visits.values()]).toEqual(Array(9).fill(2));

    const bad = featuresFixture();
    const read = bad.apis.presentableDetails!;
    let pending = 0;
    const started: string[] = [],
      finished: string[] = [];
    bad.apis.presentableDetails = async (params) => {
      const id = String(params.presentableId);
      if (!id.startsWith('m')) return read(params);
      started.push(id);
      pending++;
      try {
        await new Promise((resolve) => setTimeout(resolve, id === 'm0' ? 1 : 8));
        return editOk(exhibit(id, id === 'm0' ? { nodeId: 13 } : {}));
      } finally {
        finished.push(id);
        pending--;
      }
    };
    await expect(
      addCollectionItems({ ...input(), apis: bad.apis, exhibitIds: ['m0', 'm1', 'm2', 'm3', 'm4'] }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_COLLECTION_MEMBER_INVALID' });
    expect(started).toEqual(['m0', 'm1', 'm2', 'm3']);
    expect(finished.sort()).toEqual(['m0', 'm1', 'm2', 'm3']);
    expect(pending).toBe(0);
    expect(bad.addCollectionItems).not.toHaveBeenCalled();
    expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
  });

  it('50/51分页保留不同身份，授权false不能被缺省true覆盖；关键词只用于展示', async () => {
    const f = featuresFixture(Array.from({ length: 51 }, (_, i) => member(`m${i}`, i - 1.5)));
    const second = await listCollectionItems({ ...input(), apis: f.apis, page: 2 });
    expect(second).toMatchObject({
      total: 51,
      hasPrevious: true,
      hasNext: false,
      data: [{ itemId: 'item-m50', exhibitId: 'm50', resourceId: 'resource-m50', authorization: { isAuth: false } }],
    });
    expect(f.batchAuth).toHaveBeenCalledWith({ nodeId: 12, authType: 3, presentableIds: 'm50' });
    const whole = await readCollectionDirectory({ ...input(), apis: f.apis }, 'collection');
    expect(whole.items).toHaveLength(51);
    expect(f.collectionItems.mock.calls.every(([params]) => params.keywords === undefined)).toBe(true);
  });
  it('展示分页遵守已保存倒序，写入快照仍使用完整正序且不带关键词', async () => {
    const f = featuresFixture([member('a'), member('b', 2)]);
    f.setCollection(
      exhibit('collection', {
        versionProperty: { catalogueProperty: { collection_sort_list: 'collection_sort_descending' } },
      }),
    );
    const page = await listCollectionItems({ ...input(), apis: f.apis });
    expect(page.data.map((r) => r.exhibitId)).toEqual(['b', 'a']);
    expect(f.collectionItems.mock.calls[0][0]).toMatchObject({ sortType: -1 });
    expect(
      (await readCollectionDirectory({ ...input(), apis: f.apis }, 'collection')).items.map((r) => r.exhibitId),
    ).toEqual(['a', 'b']);
    expect(f.collectionItems.mock.calls.at(-1)![0]).toMatchObject({ sortType: 1 });
  });

  it('授权响应缺项/重复或坏信封都拒绝，不把目录成功当授权成功', async () => {
    const f = featuresFixture([member('a'), member('b', 2)]);
    f.batchAuth.mockResolvedValueOnce(editOk([{ presentableId: 'a', isAuth: true }]));
    await expect(listCollectionItems({ ...input(), apis: f.apis })).rejects.toMatchObject({
      code: 'EXHIBIT_COLLECTION_ITEMS_INVALID',
    });
    f.collectionItems.mockResolvedValueOnce({ ret: 1, errCode: 0, data: { totalItem: 0, dataList: [] } });
    await expect(readCollectionDirectory({ ...input(), apis: f.apis }, 'collection')).rejects.toMatchObject({
      code: 'EXHIBIT_COLLECTION_ITEMS_INVALID',
    });
  });

  it('部分成功按失败分区读回，保留原成员，重复已收录成员不会重发', async () => {
    const f = featuresFixture([member('old')]);
    f.setFailed(['b']);
    const result = await addCollectionItems({ ...input(), apis: f.apis, exhibitIds: ['old', 'a', 'b'] });
    expect(result).toMatchObject({
      status: 'partial',
      failedIds: ['b'],
      state: { collectionId: 'collection', nodeId: 12, exhibitIds: ['a', 'old'] },
    });
    expect(f.addCollectionItems).toHaveBeenCalledExactlyOnceWith({
      presentableId: 'collection',
      addCollectionItems: [{ presentableId: 'a' }, { presentableId: 'b' }],
    });
    expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
  });

  it('整批被拒绝与已收录复用有不同结果，均不会误报新增成功', async () => {
    const f = featuresFixture([member('old')]);
    const reused = await addCollectionItems({ ...input(), apis: f.apis, exhibitIds: ['old'] });
    expect(reused).toMatchObject({ changed: false, status: 'complete' });
    expect(f.addCollectionItems).not.toHaveBeenCalled();
    f.setFailed(['a', 'b']);
    const denied = await addCollectionItems({ ...input(), apis: f.apis, exhibitIds: ['a', 'b'] });
    expect(denied).toMatchObject({ failedIds: ['a', 'b'], status: 'failed', state: { exhibitIds: ['old'] } });
    expect(f.addCollectionItems).toHaveBeenCalledTimes(1);
  });

  it('确认期间成员被冻结时阻止整批写入且没有发送日志', async () => {
    const f = featuresFixture();
    await expect(
      addCollectionItems({
        ...input(),
        apis: f.apis,
        exhibitIds: ['a'],
        prompts: {
          ...headlessPrompts,
          confirmWrite: async () => {
            f.setMember(
              'a',
              exhibit('a', {
                resourceInfo: {
                  resourceId: 'resource-a',
                  resourceType: ['图片'],
                  resourceTypeCode: 'RT006',
                  status: 2,
                },
              }),
            );
            return '';
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_COLLECTION_MEMBER_INVALID' });
    expect(f.addCollectionItems).not.toHaveBeenCalled();
    expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
  });

  it.each([
    ['跨节点', { nodeId: 13 }],
    ['来源合集', { subjectType: 4 }],
    ['节点合集', { subjectType: 5 }],
    [
      '主题',
      { resourceInfo: { resourceId: 'resource-b', resourceTypeCode: 'RT001', resourceType: ['主题'], status: 1 } },
    ],
    [
      '冻结',
      { resourceInfo: { resourceId: 'resource-b', resourceTypeCode: 'RT006', resourceType: ['图片'], status: 2 } },
    ],
  ])('%s成员使整批零写入；普通离线且未授权不是拒绝条件', async (_name, overrides) => {
    const f = featuresFixture();
    f.setMember('b', exhibit('b', overrides));
    await expect(addCollectionItems({ ...input(), apis: f.apis, exhibitIds: ['a', 'b'] })).rejects.toMatchObject({
      code: 'EXHIBIT_COLLECTION_MEMBER_INVALID',
    });
    expect(f.addCollectionItems).not.toHaveBeenCalled();
    expect(f.batchAuth).not.toHaveBeenCalled();
  });

  it('100可收录、101和重复ID零写；3000上限不截断用户选择', async () => {
    const f = featuresFixture();
    await expect(
      addCollectionItems({ ...input(), apis: f.apis, exhibitIds: Array.from({ length: 101 }, (_, i) => `e${i}`) }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_COLLECTION_MEMBER_INVALID' });
    await expect(addCollectionItems({ ...input(), apis: f.apis, exhibitIds: ['a', 'a'] })).rejects.toMatchObject({
      code: 'EXHIBIT_COLLECTION_MEMBER_INVALID',
    });
    expect(f.addCollectionItems).not.toHaveBeenCalled();
    const result = await addCollectionItems({
      ...input(),
      apis: f.apis,
      exhibitIds: Array.from({ length: 100 }, (_, i) => `e${i}`),
    });
    expect(result.state.exhibitIds).toHaveLength(100);
    const full = featuresFixture(Array.from({ length: 3000 }, (_, i) => member(`e${i}`, i)));
    await expect(addCollectionItems({ ...input(), apis: full.apis, exhibitIds: ['new'] })).rejects.toMatchObject({
      code: 'EXHIBIT_COLLECTION_LIMIT',
    });
    expect(full.addCollectionItems).not.toHaveBeenCalled();
  });

  it('目录跨页总数变化或排序键重复零写，稀疏负数排序键合法', async () => {
    const f = featuresFixture([member('a', -1.5), member('b', 800)]);
    expect(
      (await readCollectionDirectory({ ...input(), apis: f.apis }, 'collection')).items.map((r) => r.exhibitId),
    ).toEqual(['a', 'b']);
    f.setRows([member('a', 1), member('b', 1)]);
    await expect(addCollectionItems({ ...input(), apis: f.apis, exhibitIds: ['c'] })).rejects.toMatchObject({
      code: 'EXHIBIT_COLLECTION_ITEMS_INVALID',
    });
    expect(f.addCollectionItems).not.toHaveBeenCalled();
    const many = featuresFixture(Array.from({ length: 51 }, (_, i) => member(`m${i}`, i)));
    many.collectionItems.mockResolvedValueOnce(
      editOk({ totalItem: 51, dataList: Array.from({ length: 50 }, (_, i) => member(`m${i}`, i)) }),
    );
    many.collectionItems.mockResolvedValueOnce(
      editOk({ totalItem: 52, dataList: [member('m50', 50), member('m51', 51)] }),
    );
    await expect(readCollectionDirectory({ ...input(), apis: many.apis }, 'collection')).rejects.toMatchObject({
      code: 'EXHIBIT_COLLECTION_ITEMS_INVALID',
    });
  });

  it('按itemId只移本合集关系，未知item不会误删展品', async () => {
    const f = featuresFixture([member('a'), member('b', 2)]);
    await expect(removeCollectionItems({ ...input(), apis: f.apis, itemIds: ['a'] })).rejects.toMatchObject({
      code: 'EXHIBIT_COLLECTION_ITEM_INVALID',
    });
    await removeCollectionItems({ ...input(), apis: f.apis, itemIds: ['item-a'] });
    expect(f.removeCollectionItems).toHaveBeenCalledExactlyOnceWith({
      presentableId: 'collection',
      removeIds: 'item-a',
      idType: 'itemId',
    });
    expect(f.rows().map((r) => r.mountPresentableInfo.presentableId)).toEqual(['b']);
  });

  it.each([
    { label: '缺少失败分区', ack: {} },
    { label: '外来失败ID', ack: { addFailedItems: [{ presentableId: 'not-selected', reason: 'bad' }] } },
    {
      label: '重复失败ID',
      ack: {
        addFailedItems: [
          { presentableId: 'a', reason: 'bad' },
          { presentableId: 'a', reason: 'bad again' },
        ],
      },
    },
  ])('$label不能成为可信ACK；保留原未决且不自动补发', async ({ ack }) => {
    const f = featuresFixture([member('old')]);
    f.addCollectionItems.mockResolvedValueOnce(editOk(ack));
    await expect(addCollectionItems({ ...input(), apis: f.apis, exhibitIds: ['a'] })).rejects.toMatchObject({
      code: 'EXHIBIT_COLLECTION_WRITE_UNKNOWN',
    });
    expect(f.addCollectionItems).toHaveBeenCalledTimes(1);
    const records = listRemoteOperations({ env: 'test', userId: 7, homeDir });
    expect(records).toHaveLength(1);
    expect(records[0].operation.state).toBe('sending');
    expect(records[0].operation.collectionOutcome).toBeUndefined();
    expect(f.rows()).toEqual([member('old')]);
  });

  it('ACK声称添加成功但读回丢失旧成员会保留未决', async () => {
    const f = featuresFixture([member('old')]);
    f.addCollectionItems.mockImplementationOnce(async () => {
      f.setRows([member('a')]);
      return editOk({ addFailedItems: [] });
    });
    await expect(addCollectionItems({ ...input(), apis: f.apis, exhibitIds: ['a'] })).rejects.toMatchObject({
      code: 'EXHIBIT_COLLECTION_WRITE_UNKNOWN',
    });
    expect(f.addCollectionItems).toHaveBeenCalledTimes(1);
    expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toHaveLength(1);
  });
});

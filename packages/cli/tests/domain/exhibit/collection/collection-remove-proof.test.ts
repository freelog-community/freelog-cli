import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { headlessPrompts } from '../../../../src/core/headlessInteraction';
import { readCollectionRemovalState, removeCollectionItems } from '../../../../src/domain/exhibit/collection/items';
import { listRemoteOperations } from '../../../../src/local/remoteOperations';
import { editOk, useExhibitEditWorkspace } from '../exhibit-edit-fixture';
import { featuresFixture, member } from './collection-features-fixture';

let cwd: string, homeDir: string;
useExhibitEditWorkspace((value) => {
  ({ cwd, homeDir } = value);
});
const input = () => ({ cwd, homeDir, yes: true, collectionId: 'collection' });

describe('EC-R1 移除关系的完整身份核验', () => {
  it.each([
    ['选中的关系', 'a'],
    ['未选中的关系', 'b'],
  ])('确认期间%s重收录，即使展品ID未变也须零DELETE且不建日志', async (_label, changedId) => {
    const f = featuresFixture([member('a'), member('b', 2)]);
    const error = await removeCollectionItems({
      ...input(),
      apis: f.apis,
      itemIds: ['item-a'],
      prompts: {
        ...headlessPrompts,
        confirmWrite: async () => {
          f.setRows(
            f
              .rows()
              .map((row) =>
                row.mountPresentableInfo.presentableId === changedId
                  ? { ...row, itemId: `replacement-${changedId}` }
                  : row,
              ),
          );
          return '';
        },
      },
    }).catch((error: unknown) => error);

    // 同展品重新收录已经是另一条关系；旧快照不能成为删除或恢复的依据。
    expect.soft(error).toMatchObject({ code: 'EXHIBIT_COLLECTION_CHANGED' });
    expect.soft(f.removeCollectionItems).not.toHaveBeenCalled();
    expect.soft(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
    expect
      .soft(f.rows().map((row) => row.itemId))
      .toEqual(changedId === 'a' ? ['replacement-a', 'item-b'] : ['item-a', 'replacement-b']);
  });

  it('确认期间仅标题和排序改变仍允许按原itemId移除，保留未选关系', async () => {
    const f = featuresFixture([member('a'), member('b', 2)]);
    const result = await removeCollectionItems({
      ...input(),
      apis: f.apis,
      itemIds: ['item-a'],
      prompts: {
        ...headlessPrompts,
        confirmWrite: async () => {
          f.setRows([
            { ...member('b', -2), itemTitle: '新的展示标题' },
            { ...member('a', 10), itemTitle: '另一标题' },
          ]);
          return '';
        },
      },
    });

    expect(result.changed).toBe(true);
    expect(f.removeCollectionItems).toHaveBeenCalledExactlyOnceWith({
      presentableId: 'collection',
      removeIds: 'item-a',
      idType: 'itemId',
    });
    expect(f.rows()).toEqual([{ ...member('b', -2), itemTitle: '新的展示标题' }]);
    expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
  });

  it('新日志绑定完整且按itemId排序的关系证明，预期仅剔除选中关系', async () => {
    const f = featuresFixture([member('b', -1), member('a', 50)]);
    const before = {
      collectionId: 'collection',
      nodeId: 12,
      items: [
        { itemId: 'item-a', exhibitId: 'a' },
        { itemId: 'item-b', exhibitId: 'b' },
      ],
    };
    const expected = {
      collectionId: 'collection',
      nodeId: 12,
      items: [{ itemId: 'item-b', exhibitId: 'b' }],
    };
    expect(await readCollectionRemovalState({ ...input(), apis: f.apis }, 'collection')).toEqual(before);
    let journal: ReturnType<typeof listRemoteOperations> = [];
    f.removeCollectionItems.mockImplementationOnce(async () => {
      journal = listRemoteOperations({ env: 'test', userId: 7, homeDir });
      f.setRows([member('b', -1)]);
      return editOk(null);
    });
    const result = await removeCollectionItems({ ...input(), apis: f.apis, itemIds: ['item-a'] });
    const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
    expect(journal).toHaveLength(1);
    expect(journal[0].operation).toMatchObject({
      kind: 'exhibit-collection-edit',
      collectionAction: 'remove',
      collectionProof: 'item-relations-v1',
      state: 'sending',
      previousStateSha256: digest(before),
      desiredStateSha256: digest(expected),
    });
    expect(result.state).toEqual(expected);
    expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
  });
});

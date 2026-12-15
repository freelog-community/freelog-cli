import { describe, expect, it } from 'vitest';
import { addCollectionItems, removeCollectionItems } from '../../../../src/domain/exhibit/collection/items';
import { recoverExhibit } from '../../../../src/domain/exhibit/manage';
import { digest } from '../../../../src/domain/exhibit/access';
import {
  createRemoteOperation,
  listRemoteOperations,
  markRemoteOperationSending,
} from '../../../../src/local/remoteOperations';
import { useExhibitEditWorkspace } from '../exhibit-edit-fixture';
import { featuresFixture, member } from './collection-features-fixture';

let cwd: string, homeDir: string;
useExhibitEditWorkspace((workspace) => ({ cwd, homeDir } = workspace));
const scope = () => ({ env: 'test' as const, userId: 7, homeDir });
const input = () => ({ cwd, homeDir, yes: true, collectionId: 'collection' });

/** 在真实添加路径得到ACK后只破坏首次读回，保留可供recover消费的原始请求和失败分区。 */
async function acknowledgedAdd(failedIds: string[]) {
  const f = featuresFixture([member('old')]);
  f.setFailed(failedIds);
  const read = f.apis.collectionItems!;
  let failReadback = true;
  f.apis.collectionItems = async (params) => {
    if (failReadback && f.addCollectionItems.mock.calls.length) {
      failReadback = false;
      throw new Error('synthetic first readback failure');
    }
    return read(params);
  };
  await expect(addCollectionItems({ ...input(), apis: f.apis, exhibitIds: ['old', 'a', 'b'] })).rejects.toMatchObject({
    code: 'EXHIBIT_COLLECTION_WRITE_UNKNOWN',
  });
  const [record] = listRemoteOperations(scope());
  expect(record.operation).toMatchObject({
    state: 'sending',
    collectionSelectionIds: ['a', 'b'],
    collectionOutcome: { failedIds },
  });
  return { f, record, recovery: { ...input(), apis: f.apis, operationId: record.operation.operationId } };
}

describe('EC-R2 批量添加未知写入的完整恢复结果', () => {
  it.each([
    { failedIds: ['b'], status: 'partial', members: ['a', 'old'] },
    { failedIds: ['a', 'b'], status: 'failed', members: ['old'] },
    { failedIds: [], status: 'complete', members: ['a', 'b', 'old'] },
  ] as const)('可信ACK $status：只读及收尾均保留业务结果，不把关日志当全成功', async (sample) => {
    const { f, record, recovery } = await acknowledgedAdd([...sample.failedIds]);
    const expected = {
      operationId: record.operation.operationId,
      confirmed: true,
      exhibitId: 'collection',
      action: 'add',
      businessResult: {
        status: sample.status,
        failedIds: [...sample.failedIds],
        state: { collectionId: 'collection', nodeId: 12, exhibitIds: [...sample.members] },
      },
    };
    expect.soft(await recoverExhibit(recovery)).toEqual({ ...expected, closed: false });
    expect(listRemoteOperations(scope())).toHaveLength(1);
    expect.soft(await recoverExhibit({ ...recovery, apply: true })).toEqual({ ...expected, closed: true });
    expect(listRemoteOperations(scope())).toEqual([]);
    expect(f.addCollectionItems).toHaveBeenCalledTimes(1);
    expect(f.removeCollectionItems).not.toHaveBeenCalled();
    expect(f.batchAuth).not.toHaveBeenCalled();
  });

  it('当前目录后来变化：不能收尾，但仍展示已知失败分区和本次实际读到的成员', async () => {
    const { f, record, recovery } = await acknowledgedAdd(['b']);
    f.setRows([member('old'), member('a', 2), member('other', 3)]);
    const expected = {
      operationId: record.operation.operationId,
      confirmed: false,
      exhibitId: 'collection',
      closed: false,
      action: 'add',
      businessResult: {
        status: 'partial',
        failedIds: ['b'],
        state: { collectionId: 'collection', nodeId: 12, exhibitIds: ['a', 'old', 'other'] },
      },
    };
    expect.soft(await recoverExhibit(recovery)).toEqual(expected);
    expect.soft(await recoverExhibit({ ...recovery, apply: true })).toEqual(expected);
    expect(listRemoteOperations(scope())).toHaveLength(1);
    expect(f.addCollectionItems).toHaveBeenCalledTimes(1);
    expect(f.batchAuth).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    '无ACK，完整目标是否已确认=%s：只按完整目标证明complete，否则unknown/null',
    async (completed) => {
      const f = featuresFixture([member('old')]);
      f.addCollectionItems.mockImplementationOnce(async () => {
        f.setRows(completed ? [member('old'), member('a', 2), member('b', 3)] : [member('old'), member('a', 2)]);
        throw new Error('synthetic acknowledgement loss');
      });
      await expect(addCollectionItems({ ...input(), apis: f.apis, exhibitIds: ['a', 'b'] })).rejects.toMatchObject({
        code: 'EXHIBIT_COLLECTION_WRITE_UNKNOWN',
      });
      const [record] = listRemoteOperations(scope());
      expect(record.operation.collectionOutcome).toBeUndefined();
      const recovery = { ...input(), apis: f.apis, operationId: record.operation.operationId };
      const expected = {
        operationId: record.operation.operationId,
        confirmed: completed,
        exhibitId: 'collection',
        action: 'add',
        businessResult: {
          status: completed ? 'complete' : 'unknown',
          failedIds: completed ? [] : null,
          state: { collectionId: 'collection', nodeId: 12, exhibitIds: completed ? ['a', 'b', 'old'] : ['a', 'old'] },
        },
      };
      expect.soft(await recoverExhibit(recovery)).toEqual({ ...expected, closed: false });
      expect.soft(await recoverExhibit({ ...recovery, apply: true })).toEqual({ ...expected, closed: completed });
      expect(listRemoteOperations(scope())).toHaveLength(completed ? 0 : 1);
      expect(f.addCollectionItems).toHaveBeenCalledTimes(1);
      expect(f.batchAuth).not.toHaveBeenCalled();
    },
  );

  it('prepared add未发送：维持原恢复shape，不伪装添加完成', async () => {
    const f = featuresFixture([member('old')]);
    const record = createRemoteOperation(scope(), {
      kind: 'exhibit-collection-edit',
      targetType: 2,
      targetId: 'collection',
      sourceId: '12',
      policyIds: [],
      previousIds: [],
      requestSha256: 'a'.repeat(64),
      previousStateSha256: digest({ collectionId: 'collection', nodeId: 12, exhibitIds: ['old'] }),
      desiredStateSha256: digest({ collectionId: 'collection', nodeId: 12, exhibitIds: ['a', 'old'] }),
      collectionAction: 'add',
      collectionSelectionIds: ['a'],
    });
    const recovery = { ...input(), apis: f.apis, operationId: record.operation.operationId };
    await expect(recoverExhibit(recovery)).resolves.toEqual({
      operationId: record.operation.operationId,
      confirmed: true,
      exhibitId: 'collection',
      closed: false,
    });
    expect(listRemoteOperations(scope())).toHaveLength(1);
    await expect(recoverExhibit({ ...recovery, apply: true })).resolves.toEqual({
      operationId: record.operation.operationId,
      confirmed: true,
      exhibitId: 'collection',
      closed: true,
    });
    expect(f.collectionItems).not.toHaveBeenCalled();
    expect(f.addCollectionItems).not.toHaveBeenCalled();
    expect(listRemoteOperations(scope())).toEqual([]);
  });

  it('明确拒绝add：旧快照未变才收尾，不生成complete或失败分区', async () => {
    const f = featuresFixture([member('old')]);
    f.addCollectionItems.mockResolvedValueOnce({ ret: 1, errCode: 900, data: null });
    await expect(addCollectionItems({ ...input(), apis: f.apis, exhibitIds: ['a'] })).rejects.toMatchObject({
      code: 'EXHIBIT_COLLECTION_WRITE_REJECTED',
    });
    const [record] = listRemoteOperations(scope());
    expect(record.operation.state).toBe('rejected');
    const recovery = { ...input(), apis: f.apis, operationId: record.operation.operationId };
    await expect(recoverExhibit(recovery)).resolves.toEqual({
      operationId: record.operation.operationId,
      confirmed: true,
      exhibitId: 'collection',
      closed: false,
    });
    expect(listRemoteOperations(scope())).toHaveLength(1);
    await expect(recoverExhibit({ ...recovery, apply: true })).resolves.toEqual({
      operationId: record.operation.operationId,
      confirmed: true,
      exhibitId: 'collection',
      closed: true,
    });
    expect(f.addCollectionItems).toHaveBeenCalledTimes(1);
    expect(listRemoteOperations(scope())).toEqual([]);
  });

  it('普通展品prepared恢复不新增合集业务结果字段', async () => {
    const f = featuresFixture();
    const record = createRemoteOperation(scope(), {
      kind: 'exhibit-shelf',
      targetType: 2,
      targetId: 'ordinary',
      sourceId: '12',
      policyIds: [],
      previousIds: [],
      requestSha256: 'a'.repeat(64),
      onlineStatus: 1,
    });
    await expect(
      recoverExhibit({ ...input(), apis: f.apis, operationId: record.operation.operationId, apply: true }),
    ).resolves.toEqual({ operationId: record.operation.operationId, confirmed: true, closed: true });
    expect(f.apis.presentableDetails).not.toHaveBeenCalled();
  });

  it('非add的sending核验维持原shape，不生成添加业务结果', async () => {
    const f = featuresFixture();
    // 快捷排序ACK丢失即使成员完全相同仍保持未知，这是另一动作的既有保证。
    const { collectionMutation } = await import('../../../../src/domain/exhibit/collection/mutation');
    await expect(
      collectionMutation(
        { ...input(), apis: f.apis },
        {
          collectionId: 'collection',
          action: 'quick',
          before: {},
          expected: {},
          read: async () => ({}),
          send: async () => {
            throw new Error('synthetic lost ACK');
          },
          body: { presentableId: 'collection', sortField: 'itemTitle', sortType: 1 },
          force: true,
        },
      ),
    ).rejects.toMatchObject({ code: 'EXHIBIT_COLLECTION_WRITE_UNKNOWN' });
    const [record] = listRemoteOperations(scope());
    await expect(
      recoverExhibit({ ...input(), apis: f.apis, operationId: record.operation.operationId, apply: true }),
    ).resolves.toEqual({
      operationId: record.operation.operationId,
      confirmed: false,
      exhibitId: 'collection',
      closed: false,
    });
    expect(listRemoteOperations(scope())).toHaveLength(1);
  });
});

describe('EC-R1 新旧移除证明的完整恢复链路', () => {
  it.each([false, true])('新关系证明写后读回故障，剩余关系是否重建=%s：精确核验且不重发', async (rebuilt) => {
    const f = featuresFixture([member('a'), member('b', 2)]);
    const read = f.apis.collectionItems!;
    let firstReadback = true;
    f.apis.collectionItems = async (params) => {
      if (firstReadback && f.removeCollectionItems.mock.calls.length) {
        firstReadback = false;
        throw new Error('synthetic removal readback failure');
      }
      return read(params);
    };
    await expect(removeCollectionItems({ ...input(), apis: f.apis, itemIds: ['item-a'] })).rejects.toMatchObject({
      code: 'EXHIBIT_COLLECTION_WRITE_UNKNOWN',
    });
    const [record] = listRemoteOperations(scope());
    expect(record.operation).toMatchObject({
      state: 'sending',
      collectionAction: 'remove',
      collectionProof: 'item-relations-v1',
      collectionOutcome: { failedIds: [] },
    });
    if (rebuilt) f.setRows([{ ...member('b'), itemId: 'replacement-item-b' }]);
    const recovery = { ...input(), apis: f.apis, operationId: record.operation.operationId };
    const expected = { operationId: record.operation.operationId, confirmed: !rebuilt, exhibitId: 'collection' };
    await expect(recoverExhibit(recovery)).resolves.toEqual({ ...expected, closed: false });
    expect(listRemoteOperations(scope())).toHaveLength(1);
    await expect(recoverExhibit({ ...recovery, apply: true })).resolves.toEqual({ ...expected, closed: !rebuilt });
    expect(listRemoteOperations(scope())).toHaveLength(rebuilt ? 1 : 0);
    expect(f.removeCollectionItems).toHaveBeenCalledExactlyOnceWith({
      presentableId: 'collection',
      removeIds: 'item-a',
      idType: 'itemId',
    });
    expect(f.addCollectionItems).not.toHaveBeenCalled();
    expect(f.batchAuth).not.toHaveBeenCalled();
  });

  it.each([undefined, 'item-relations-v1'] as const)(
    'marker=%s：旧membership摘要仅允许无标记记录恢复',
    async (proof) => {
      const f = featuresFixture([member('b')]);
      const before = { collectionId: 'collection', nodeId: 12, exhibitIds: ['a', 'b'] };
      const expected = { collectionId: 'collection', nodeId: 12, exhibitIds: ['b'] };
      const intent = {
        kind: 'exhibit-collection-edit' as const,
        targetType: 2 as const,
        targetId: 'collection',
        sourceId: '12',
        policyIds: [],
        previousIds: [],
        requestSha256: digest({ presentableId: 'collection', removeIds: 'item-a', idType: 'itemId' }),
        previousStateSha256: digest(before),
        desiredStateSha256: digest(expected),
        collectionAction: 'remove' as const,
        collectionSelectionIds: [],
      };
      const prepared = createRemoteOperation(scope(), proof ? { ...intent, collectionProof: proof } : intent);
      const record = markRemoteOperationSending(scope(), prepared);
      const recovery = { ...input(), apis: f.apis, operationId: record.operation.operationId };
      const confirmed = proof === undefined;
      const result = { operationId: record.operation.operationId, confirmed, exhibitId: 'collection' };
      await expect(recoverExhibit(recovery)).resolves.toEqual({ ...result, closed: false });
      await expect(recoverExhibit({ ...recovery, apply: true })).resolves.toEqual({ ...result, closed: confirmed });
      expect(listRemoteOperations(scope())).toHaveLength(confirmed ? 0 : 1);
      expect(f.removeCollectionItems).not.toHaveBeenCalled();
      expect(f.addCollectionItems).not.toHaveBeenCalled();
    },
  );

  it('明确拒绝的新remove按原关系证明收尾，不使用membership或添加结果', async () => {
    const f = featuresFixture([member('a'), member('b', 2)]);
    f.removeCollectionItems.mockResolvedValueOnce({ ret: 1, errCode: 900, data: null });
    await expect(removeCollectionItems({ ...input(), apis: f.apis, itemIds: ['item-a'] })).rejects.toMatchObject({
      code: 'EXHIBIT_COLLECTION_WRITE_REJECTED',
    });
    const [record] = listRemoteOperations(scope());
    expect(record.operation).toMatchObject({ state: 'rejected', collectionProof: 'item-relations-v1' });
    await expect(
      recoverExhibit({ ...input(), apis: f.apis, operationId: record.operation.operationId, apply: true }),
    ).resolves.toEqual({
      operationId: record.operation.operationId,
      confirmed: true,
      exhibitId: 'collection',
      closed: true,
    });
    expect(listRemoteOperations(scope())).toEqual([]);
    expect(f.removeCollectionItems).toHaveBeenCalledTimes(1);
  });
});

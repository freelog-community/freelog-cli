/** 自建合集只读恢复装配；各功能拥有自己的状态投影，不借恢复重发平台修改或授权请求。 */
import { CliError } from '../../../core/errors';
import type { RemoteOperationSnapshot } from '../../../local/remoteOperations';
import { assertNodeAccount } from '../../node/service';
import { digest, operationScope } from '../access';
import { readCollection, type CollectionInput } from './access';
import { verifyExhibitCollectionCreation } from './create';
import type { MembershipState } from './items';

/** 恢复确认与批量添加结果分开：已知失败分区不因目录后来变化或日志收尾丢失。 */
export type CollectionOperationVerification = {
  confirmed: boolean;
  exhibitId?: string;
  action?: 'add';
  businessResult?: {
    status: 'complete' | 'partial' | 'failed' | 'unknown';
    failedIds: string[] | null;
    state: MembershipState;
  };
};

/** 仅精确目标、节点和动作状态匹配才确认；quick没有成功ACK时即使目录相同也保持未知。 */
export async function verifyExhibitCollectionOperation(
  input: CollectionInput,
  record: RemoteOperationSnapshot,
): Promise<CollectionOperationVerification> {
  const op = record.operation;
  if (op.kind === 'exhibit-collection-create') return verifyExhibitCollectionCreation(input, record);
  if (op.kind !== 'exhibit-collection-edit' || !op.collectionAction)
    throw new CliError('不是节点自建合集编辑记录', 'EXHIBIT_COLLECTION_RECOVERY_INVALID');
  const scope = operationScope(input);
  try {
    const collection = await readCollection(input, op.targetId);
    if (String(collection.exhibit.nodeId) !== op.sourceId)
      throw new CliError('恢复记录与展品合集节点不一致', 'EXHIBIT_COLLECTION_RECOVERY_CONFLICT');
    if (op.state === 'prepared') return { confirmed: true, exhibitId: op.targetId };
    if (op.state === 'sending' && op.collectionAction === 'add') {
      const state = await (await import('./items')).readCollectionMembershipState(input, op.targetId);
      const confirmed = digest(state) === (op.collectionOutcome?.expectedStateSha256 ?? op.desiredStateSha256);
      // ACK决定原请求的失败分区；没有ACK时只有完整目标匹配才能证明全部完成。
      const failedIds = op.collectionOutcome?.failedIds ?? (confirmed ? [] : null);
      const status =
        failedIds === null
          ? 'unknown'
          : failedIds.length === 0
            ? 'complete'
            : failedIds.length === op.collectionSelectionIds?.length
              ? 'failed'
              : 'partial';
      return { confirmed, exhibitId: op.targetId, action: 'add', businessResult: { status, failedIds, state } };
    }
    const current = await readState(input, op.targetId, op);
    if (op.state === 'rejected')
      return { confirmed: digest(current) === op.previousStateSha256, exhibitId: op.targetId };
    if (op.collectionAction === 'quick' && !op.collectionOutcome) return { confirmed: false, exhibitId: op.targetId };
    const expected = op.collectionOutcome?.expectedStateSha256 ?? op.desiredStateSha256;
    return { confirmed: digest(current) === expected, exhibitId: op.targetId };
  } finally {
    assertNodeAccount(input, scope.userId, scope.env);
  }
}

async function readState(
  input: CollectionInput,
  id: string,
  operation: RemoteOperationSnapshot['operation'],
): Promise<unknown> {
  const action = operation.collectionAction;
  // 新移除记录绑定实际item关系身份；旧无标记记录只沿用原membership摘要，绝不弱化新证明。
  if (action === 'remove' && operation.collectionProof === 'item-relations-v1')
    return (await import('./items')).readCollectionRemovalState(input, id);
  if (action === 'add' || action === 'remove')
    return (await import('./items')).readCollectionMembershipState(input, id);
  if (action === 'move') return (await import('./sort')).readCollectionOrderState(input, id);
  if (action === 'quick') return (await import('./sort')).readCollectionQuickState(input, id);
  if (action === 'direction') return (await import('./sort')).readCollectionDirectionState(input, id);
  if (action === 'rules') return (await import('./autoCollect')).readCollectionRuleState(input, id);
  throw new CliError('合集编辑动作没有恢复核验器', 'EXHIBIT_COLLECTION_RECOVERY_INVALID');
}

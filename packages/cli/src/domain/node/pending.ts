/**
 * 节点整体的未决操作边界：节点资料/访问/删除与同节点展品写入共用一个安全范围。
 * 本模块只分类持久事实并阻止新写入；各业务恢复仍核验自己的远端结果，不互相代发请求。
 */
import { CliError } from '../../core/errors';
import { listRemoteOperations, type RemoteOperation, type RemoteOperationScope } from '../../local/remoteOperations';

const nodeRecoveryKinds = ['node-create', 'node-info', 'node-access', 'node-delete'] as const;
export type NodeRecoveryKind = (typeof nodeRecoveryKinds)[number];

/** node recover拥有的操作类型；创建尚无nodeId，不能拿目标ID猜节点范围。 */
export function isNodeRecoveryKind(kind: RemoteOperation['kind']): kind is NodeRecoveryKind {
  return (nodeRecoveryKinds as readonly string[]).includes(kind);
}

/** 保持原展品恢复范围：节点主体中排除依赖签约和node recover负责的四类操作。 */
export function isExhibitRecoveryOperation(operation: RemoteOperation): boolean {
  return (
    operation.targetType === 2 &&
    !['dependency-sign', 'exhibit-create'].includes(operation.kind) &&
    !isNodeRecoveryKind(operation.kind)
  );
}

/** 读取持久化操作中的真实节点范围；账号级创建尚未对应节点。 */
export function operationNodeId(operation: RemoteOperation): number | null {
  if (operation.targetType !== 2 || operation.kind === 'node-create' || operation.kind === 'exhibit-create')
    return null;
  const value =
    operation.kind === 'exhibit-collection-create' ||
    operation.kind === 'node-source-sign' ||
    operation.kind === 'exhibit-source-sign'
      ? operation.targetId
      : operation.sourceId;
  if (!/^[1-9]\d*$/u.test(value) || !Number.isSafeInteger(Number(value)))
    throw new CliError('未决操作的节点范围不可信，已保留记录，请先恢复核验', 'REMOTE_OPERATION_INVALID');
  return Number(value);
}

/** 迟到的节点/展品写入未查明前，整个节点不开始另一笔可能冲突的写入。 */
export function assertNoNodePending(scope: RemoteOperationScope, nodeId: number): void {
  const found = listRemoteOperations(scope).find(({ operation }) => operationNodeId(operation) === nodeId);
  if (found)
    throw new CliError(
      `节点 ${nodeId} 已有未决操作 ${found.operation.operationId}，请先 ${isNodeRecoveryKind(found.operation.kind) ? 'node' : 'exhibit'} recover ${found.operation.operationId}`,
      'REMOTE_OPERATION_PENDING',
    );
}

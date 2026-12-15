/**
 * node recover 的分派入口：创建、资料、访问、删除分别调用自己的远端判据，不串用快照。
 * 默认仅列出/核验；apply+yes只在confirmed时删除精确摘要匹配的本次记录，不重放业务请求。
 * 记录来自账号/环境命名空间，换cwd仍可恢复；平台读取后再次核账号，不能替另一身份收尾。
 * 维护时先读各verify函数的confirmed/outcome语义；confirmed可能是“明确未发/已拒绝”，不总是成功。
 */
import { CliError } from '../../core/errors';
import { closeRemoteOperation, listRemoteOperations, withRemoteOperationsLock } from '../../local/remoteOperations';
import { recoverNodeCreation, type NodeCreationInput } from './create';
import { assertNodeAccount, nodeOperationScope } from './service';
import { verifyNodeInfoOperation } from './update';
import { verifyNodeAccessOperation } from './access';
import { verifyNodeDeleteOperation, type NodeDeletionApis } from './delete';
import { isNodeRecoveryKind } from './pending';

/** 分派节点四种精确意图；apply仅核验后按原记录摘要收尾，不重发业务请求。 */
export async function recoverNode(
  input: Omit<NodeCreationInput, 'apis'> & {
    apis?: NodeCreationInput['apis'] & NodeDeletionApis;
    operationId?: string;
    apply?: boolean;
  },
) {
  const scope = nodeOperationScope(input);
  if (input.apply && (!input.operationId || !input.yes))
    throw new CliError('恢复收尾必须提供操作ID及 --apply --yes', 'NODE_RECOVERY_CONFIRM_REQUIRED');
  const records = listRemoteOperations(scope).filter(({ operation }) => isNodeRecoveryKind(operation.kind));
  if (!input.operationId)
    return {
      operations: records.map(({ operation }) => ({
        operationId: operation.operationId,
        kind: operation.kind,
        state: operation.state,
        targetId: operation.targetId,
      })),
    };
  const record = records.find(({ operation }) => operation.operationId === input.operationId);
  if (!record) throw new CliError('本账号及环境找不到此节点操作', 'NODE_RECOVERY_NOT_FOUND');
  if (record.operation.kind === 'node-create') return recoverNodeCreation(input);
  const recover = async () => {
    const result = await (record.operation.kind === 'node-access'
      ? verifyNodeAccessOperation(input, record)
      : record.operation.kind === 'node-delete'
        ? verifyNodeDeleteOperation(input, record)
        : verifyNodeInfoOperation(input, record));
    assertNodeAccount(input, scope.userId, scope.env);
    if (input.apply && result.confirmed) closeRemoteOperation(scope, record);
    return {
      operationId: record.operation.operationId,
      state: record.operation.state,
      ...result,
      closed: Boolean(input.apply && result.confirmed),
    };
  };
  return input.apply ? withRemoteOperationsLock(scope, recover) : recover();
}

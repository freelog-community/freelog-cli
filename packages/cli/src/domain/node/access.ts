/**
 * 节点访问设置用例：显式public/private/paused与公告，不兼任删除、展品上下架或资金处理。
 * 账号日志锁内按“读快照→确认→复读→记意图→一次保存→完整读回”执行，未传公告保持原值。
 * 请求结果或本地收尾无法确认时保留操作ID，由 node recover 核验，不再次保存。
 * 依据：engineering/产品设计/节点与展品/节点访问与删除.md；日志形状由 local/nodeOperationPlans.ts 约束。
 */
import { CliError } from '../../core/errors';
import { platformFailureMessage, platformResponseMessage, safePlatformMessage } from '../../core/platformError';
import type { InteractionOptions } from '../../ports/interaction';
import type { NodeInput } from './service';
import type { PlatformRead } from '../../platform/response';
import { assertNodeAccount, nodeOperationScope } from './service';
import { responseData } from '../../platform/response';
import { FServiceAPI } from '../../platform/api';
import { headlessPrompts } from '../../core/headlessInteraction';
import { readNodeInfo, sameNodeIdentity } from './details';
import { assertNoNodePending } from './pending';
import { authorizationPlanDigest as digest } from '../../local/remoteOperationPlans';
import {
  createRemoteOperation,
  markRemoteOperationSending,
  markRemoteOperationRejected,
  closeRemoteOperation,
  withRemoteOperationsLock,
  type RemoteOperationSnapshot,
} from '../../local/remoteOperations';
import { nodeWriteRejection } from './write';

export type NodeAccessInput = Omit<NodeInput, 'apis'> &
  InteractionOptions & {
    node: number;
    mode: 'public' | 'private' | 'paused';
    message?: string;
    yes?: boolean;
    apis?: NodeInput['apis'] & { setNodeInfo?: PlatformRead };
  };

/** 只提交显式访问字段；确认后复查完整节点快照，防止覆盖等待期间的跨端变更。 */
export async function setNodeAccess(input: NodeAccessInput) {
  if (!['public', 'private', 'paused'].includes(input.mode))
    throw new CliError('请明确public/private/paused访问模式', 'NODE_ACCESS_MODE_INVALID');
  const status = ({ public: 1, private: 2, paused: 8 } as const)[input.mode];
  if (input.message !== undefined && (typeof input.message !== 'string' || input.message.length > 100))
    throw new CliError('节点暂停公告最多100字符', 'NODE_ACCESS_MESSAGE_INVALID');
  const scope = nodeOperationScope(input);
  return withRemoteOperationsLock(scope, async () => {
    assertNodeAccount(input, scope.userId, scope.env);
    assertNoNodePending(scope, input.node);
    const before = await readNodeInfo(input);
    if (![1, 2, 8].includes(before.status))
      throw new CliError('当前节点状态不能修改访问模式', 'NODE_ACCESS_STATE_INVALID');
    const request = {
      nodeId: before.nodeId,
      status,
      ...(input.message === undefined ? {} : { nodeSuspendInfo: input.message.trim() }),
    };
    const desired = {
      ...before,
      status,
      accessMode: input.mode,
      ...(input.message === undefined ? {} : { nodeSuspendInfo: input.message.trim() }),
    };
    const recheck = async () => {
      const fresh = await readNodeInfo(input);
      assertNodeAccount(input, scope.userId, scope.env);
      assertNoNodePending(scope, input.node);
      if (digest(fresh) !== digest(before)) throw new CliError('确认期间节点资料或状态已变化', 'NODE_CHANGED');
    };
    if (digest(before) === digest(desired)) {
      await recheck();
      return { nodeId: before.nodeId, changed: false, node: before };
    }
    await (input.prompts ?? headlessPrompts).confirmWrite(
      JSON.stringify({ before, desired, request }, null, 2),
      input.yes,
      'stderr',
    );
    await recheck();
    // 本地日志必须先于请求持久化；即使进程在发送/读回之间退出，后续也会阻止盲目重发。
    let record = createRemoteOperation(scope, {
      kind: 'node-access',
      targetId: String(before.nodeId),
      sourceId: String(before.nodeId),
      targetType: 2,
      policyIds: [],
      previousIds: [],
      requestSha256: digest(request),
      previousStateSha256: digest(before),
      desiredStateSha256: digest(desired),
      nodeAccessPlan: { before, desired, request },
    });
    record = markRemoteOperationSending(scope, record);
    const unknown = (cause?: unknown) => {
      const reason = cause instanceof CliError ? safePlatformMessage(cause.message) : platformFailureMessage(cause, '');
      return new CliError(
        `节点访问设置结果未确认${reason ? `：${reason}` : ''}；操作ID ${record.operation.operationId}，请 node recover ${record.operation.operationId}，不要重复保存`,
        'NODE_ACCESS_UNKNOWN',
      );
    };
    let acknowledged = false,
      rejection: ReturnType<typeof nodeWriteRejection>,
      rejectionMessage: string | undefined;
    try {
      const response = await (input.apis?.setNodeInfo ?? ((params) => FServiceAPI.Node.setNodeInfo(params as never)))(
        request,
      );
      assertNodeAccount(input, scope.userId, scope.env);
      rejection = nodeWriteRejection(response, 'response');
      rejectionMessage = platformResponseMessage(response);
      if (rejection) throw new CliError('平台明确拒绝访问修改', 'NODE_ACCESS_REJECTION');
      responseData(response, 'NODE_ACCESS_UNKNOWN');
      acknowledged = true;
      const after = await readNodeInfo(input);
      assertNodeAccount(input, scope.userId, scope.env);
      if (digest(after) !== digest(desired)) throw new CliError('节点访问设置读回不符', 'NODE_ACCESS_UNKNOWN');
      closeRemoteOperation(scope, record);
      return { nodeId: before.nodeId, changed: true, node: after };
    } catch (error) {
      const rejected = nodeWriteRejection(error, 'error') ?? rejection;
      // 只有发送阶段的可信拒绝能标为rejected；已获成功ACK后的读回失败仍是待核验，不能降级。
      if (!acknowledged && rejected) {
        try {
          assertNodeAccount(input, scope.userId, scope.env);
          record = markRemoteOperationRejected(scope, record, rejected);
        } catch {
          throw unknown(error);
        }
        throw new CliError(
          `节点访问设置失败：${platformFailureMessage(error, rejectionMessage ?? '平台明确拒绝本次设置')}；操作ID ${record.operation.operationId}，请 node recover ${record.operation.operationId}`,
          'NODE_ACCESS_REJECTED',
        );
      }
      throw unknown(error);
    }
  });
}

/** 仅比较保存的计划与现状：prepared证明未发、rejected比原值、sending比目标值；不重发。 */
export async function verifyNodeAccessOperation(input: NodeInput, record: RemoteOperationSnapshot) {
  const plan = record.operation.nodeAccessPlan;
  if (record.operation.kind !== 'node-access' || !plan) throw new CliError('不是节点访问记录', 'NODE_RECOVERY_INVALID');
  const current = await readNodeInfo({ ...input, node: plan.before.nodeId });
  if (!sameNodeIdentity(current, plan.before)) return { confirmed: false };
  const state = record.operation.state;
  return {
    confirmed: state === 'prepared' || digest(current) === digest(state === 'rejected' ? plan.before : plan.desired),
    outcome: state === 'prepared' ? 'not-sent' : state === 'rejected' ? 'rejected' : 'applied',
    node: current,
  };
}

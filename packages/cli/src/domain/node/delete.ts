/**
 * 本人节点的不可恢复删除；暂停由独立access命令明确完成，本用例不提现、解约或清理展品。
 * 删除前核身份、暂停、明确无金融账户或三项零余额及全量展品清单；专用nodeName确认后重读。
 * 一次DELETE前持久化日志，只有精确nodeId/owner/status=-1墓碑才确认删除，404或列表缺席不足。
 * 远端/本地收尾未知时保留日志走 node recover，不能删记录重发或用新建节点验证额度。
 * 依据：engineering/产品设计/节点与展品/节点访问与删除.md；请求和快照契约见 local/nodeOperationPlans.ts。
 */
import { CliError } from '../../core/errors';
import { platformFailureMessage, platformResponseMessage } from '../../core/platformError';
import type { InteractionOptions } from '../../ports/interaction';
import type { NodeInput } from './service';
import type { PlatformRead } from '../../platform/response';
import { assertNodeAccount, nodeOperationScope, nodeId } from './service';
import { object, request } from '../../platform/response';
import { pageData } from '../../platform/pagination';
import { parseNodeInfo, sameNodeIdentity, type NodeInfo } from './details';
import { FServiceAPI } from '../../platform/api';
import { headlessPrompts } from '../../core/headlessInteraction';
import { isContractId } from '../authorization/contracts/facts';
import { assertNoNodePending, operationNodeId } from './pending';
import { authorizationPlanDigest as digest } from '../../local/remoteOperationPlans';
import {
  nodeDeleteRequest,
  nodeDeleteBefore,
  type NodeDeletePlan,
  type NodeDeleteAccount,
} from '../../local/nodeOperationPlans';
import {
  listRemoteOperations,
  withRemoteOperationsLock,
  createRemoteOperation,
  markRemoteOperationSending,
  markRemoteOperationRejected,
  closeRemoteOperation,
  type RemoteOperationScope,
  type RemoteOperationSnapshot,
} from '../../local/remoteOperations';
import { nodeWriteRejection } from './write';

export type NodeDeletionApis = NonNullable<NodeInput['apis']> & {
  financialAccountInfo?: PlatformRead;
  presentableList?: PlatformRead;
  deleteNode?: PlatformRead;
};
export type NodeDeletionInput = Omit<NodeInput, 'apis'> &
  InteractionOptions & {
    node: number;
    confirmDelete?: string;
    yes?: boolean;
    apis?: NodeDeletionApis;
  };
type Base = Omit<NodeDeletionInput, 'node'>;
type Balance = {
  accountType: 2;
  ownerId: number;
  ownerUserId: number;
  status: 1;
  totalBalance: number;
  availableBalance: number;
  freezeBalance: number;
};
type DeletionState =
  { deleted: true; nodeId: number; ownerUserId: number; status: -1 } | { deleted: false; node: NodeInfo };

async function readDeletionState(input: Base, node: number, scope: RemoteOperationScope): Promise<DeletionState> {
  const id = nodeId(node);
  const raw = await request(
    input.apis?.nodeDetails ?? ((params) => FServiceAPI.Node.details(params)),
    { nodeId: id },
    'NODE_DELETE_DETAIL_INVALID',
  );
  assertNodeAccount(input, scope.userId, scope.env);
  if (!object(raw) || raw.nodeId !== id || raw.ownerUserId !== scope.userId || !Number.isInteger(raw.status))
    throw new CliError('删除目标的精确身份或归属不可信', 'NODE_DELETE_IDENTITY_INVALID');
  if (raw.status === -1) return { deleted: true, nodeId: id, ownerUserId: scope.userId, status: -1 };
  return { deleted: false, node: parseNodeInfo(raw, scope.userId) };
}
async function readFinancialAccount(input: Base, node: number, scope: RemoteOperationScope): Promise<Balance | null> {
  const raw = await request(
    input.apis?.financialAccountInfo ?? ((params) => FServiceAPI.Payment.queryFinancialAccountInfo(params as never)),
    { accountType: 2, ownerId: node },
    'NODE_DELETE_ACCOUNT_INVALID',
  );
  assertNodeAccount(input, scope.userId, scope.env);
  // 只有成功信封中的显式null表示无账户；缺字段/读取失败不能借此放行，也不伪造零余额对象。
  if (raw === null) return null;
  if (
    !object(raw) ||
    raw.accountType !== 2 ||
    raw.ownerId !== node ||
    raw.ownerUserId !== scope.userId ||
    raw.status !== 1 ||
    ['totalBalance', 'availableBalance', 'freezeBalance'].some(
      (key) => typeof raw[key] !== 'number' || !Number.isFinite(raw[key]) || (raw[key] as number) < 0,
    )
  )
    throw new CliError('节点金融账户、归属或余额不可信，未删除', 'NODE_DELETE_ACCOUNT_INVALID');
  return {
    accountType: 2,
    ownerId: node,
    ownerUserId: scope.userId,
    status: 1,
    totalBalance: raw.totalBalance as number,
    availableBalance: raw.availableBalance as number,
    freezeBalance: raw.freezeBalance as number,
  };
}
async function readExhibitIds(input: Base, node: number, scope: RemoteOperationScope): Promise<string[]> {
  const ids: string[] = [];
  let total: number | undefined;
  for (let page = 1; total === undefined || ids.length < total; page++) {
    const raw = await request(
      input.apis?.presentableList ?? ((params) => FServiceAPI.Exhibit.presentables(params as never)),
      { nodeId: node, skip: (page - 1) * 50, limit: 50, onlineStatus: 2 },
      'NODE_DELETE_EXHIBITS_INVALID',
    );
    assertNodeAccount(input, scope.userId, scope.env);
    const parsed = pageData(raw, page, 'NODE_DELETE_EXHIBITS_INVALID', { sequential: true });
    if (total !== undefined && total !== parsed.total)
      throw new CliError('节点展品总量在读取期间变化', 'NODE_DELETE_EXHIBITS_CHANGED');
    total = parsed.total;
    for (const row of parsed.rows) {
      if (!object(row) || row.nodeId !== node || !isContractId(row.presentableId) || ids.includes(row.presentableId))
        throw new CliError('节点展品清单存在异节点、重复或无效身份', 'NODE_DELETE_EXHIBITS_INVALID');
      ids.push(row.presentableId);
    }
  }
  return ids.sort();
}
const pendingFor = (scope: RemoteOperationScope, node: number) =>
  listRemoteOperations(scope).filter(
    (record) => record.operation.kind === 'node-create' || operationNodeId(record.operation) === node,
  );
const accountAllowsDeletion = (account: Balance | null) =>
  account === null || (account.totalBalance === 0 && account.availableBalance === 0 && account.freezeBalance === 0);
async function readContext(input: Base, node: number, scope: RemoteOperationScope) {
  const current = await readDeletionState(input, node, scope);
  if (current.deleted) return current;
  const account = await readFinancialAccount(input, node, scope);
  const exhibitIds = await readExhibitIds(input, node, scope);
  assertNodeAccount(input, scope.userId, scope.env);
  return { ...current, account, exhibitIds };
}
function preview(context: Awaited<ReturnType<typeof readContext>>, scope: RemoteOperationScope) {
  return context.deleted
    ? { env: scope.env, userId: scope.userId, nodeId: context.nodeId, status: -1 }
    : {
        env: scope.env,
        userId: scope.userId,
        node: context.node,
        exhibitCount: context.exhibitIds.length,
        warning: '不可恢复；节点及其展品原访问和管理将受影响。CLI不自动解除相关合约、退款或处理资金，不承诺名额返还。',
      };
}

/** 纯只读预检，不持写锁/建日志/提问；预览不是删除批准，真正删除须重新核验全部条件。 */
export async function previewNodeDeletion(input: NodeDeletionInput) {
  if (input.confirmDelete !== undefined)
    throw new CliError('预检不能与专用删除确认混用', 'NODE_DELETE_PREVIEW_CONFLICT');
  const scope = nodeOperationScope(input),
    id = nodeId(input.node);
  const context = await readContext(input, id, scope),
    pending = pendingFor(scope, id);
  const reasons: string[] = [];
  if (pending.length) reasons.push(`有未决操作 ${pending[0]!.operation.operationId}，请先恢复核验`);
  if (context.deleted) reasons.push('节点已删除，本次未发送');
  else {
    if (context.node.status !== 8) reasons.push('必须先独立明确暂停节点');
    if (!accountAllowsDeletion(context.account))
      reasons.push('节点总余额、可用余额和冻结余额必须全部为0；请在网页处理资金');
  }
  assertNodeAccount(input, scope.userId, scope.env);
  return {
    dryRun: true,
    nodeId: id,
    canDelete: reasons.length === 0,
    reasons,
    alreadyDeleted: context.deleted,
    preview: preview(context, scope),
  };
}

/** 专用标识确认后复核同一上下文，一次DELETE；所有无法核实的发送结果均留日志。 */
export async function deleteOwnedNode(input: NodeDeletionInput) {
  const scope = nodeOperationScope(input),
    id = nodeId(input.node),
    prompts = input.prompts ?? headlessPrompts;
  if (!prompts.isInteractive() && (input.confirmDelete === undefined || !input.yes))
    throw new CliError('非交互删除必须明确 --confirm-delete <精确nodeName> --yes', 'NODE_DELETE_CONFIRM_REQUIRED');
  return withRemoteOperationsLock(scope, async () => {
    const guard = () => {
      assertNodeAccount(input, scope.userId, scope.env);
      const creation = listRemoteOperations(scope).find((record) => record.operation.kind === 'node-create');
      if (creation)
        throw new CliError(
          `节点创建未决 ${creation.operation.operationId}，请先 node recover ${creation.operation.operationId}`,
          'REMOTE_OPERATION_PENDING',
        );
      assertNoNodePending(scope, id);
    };
    guard();
    const before = await readContext(input, id, scope);
    guard();
    if (before.deleted) return { nodeId: id, deleted: true, alreadyDeleted: true, deleteSent: false };
    if (before.node.status !== 8) throw new CliError('必须先独立暂停当前节点，未发送删除', 'NODE_DELETE_NOT_PAUSED');
    if (!accountAllowsDeletion(before.account))
      throw new CliError('节点余额未全部归零；请在网页处理资金，未删除', 'NODE_DELETE_BALANCE_NOT_ZERO');
    const text = JSON.stringify(preview(before, scope), null, 2);
    input.reporter?.warn(text);
    const confirmation =
      input.confirmDelete ??
      (await prompts.askInput(`${text}\n请输入完全一致的节点标识 ${before.node.nodeName}`, 'stderr'));
    if (confirmation !== before.node.nodeName)
      throw new CliError('删除确认必须与节点标识完全一致', 'NODE_DELETE_CONFIRM_REQUIRED');
    if (
      !(input.confirmDelete !== undefined && input.yes) &&
      !(await prompts.confirmQuestion(`${text}\n确认不可恢复地删除？`, false, 'stderr'))
    )
      throw new CliError('已取消删除节点', 'CANCELLED');
    // 用户确认可能停留很久；不能把旧余额、旧展品清单或旧账号当作当前删除依据。
    const fresh = await readContext(input, id, scope);
    guard();
    if (fresh.deleted || digest(fresh) !== digest(before))
      throw new CliError('确认期间节点、账户或完整展品集合已变化，未删除', 'NODE_DELETE_CHANGED');
    const plan: NodeDeletePlan = {
      before: before.node,
      account: before.account as NodeDeleteAccount,
      exhibitIds: before.exhibitIds,
      desired: { nodeId: id, ownerUserId: scope.userId, status: -1 },
    };
    // 先prepared再sending，随后才调用DELETE；日志中的计划只用来核验，恢复不会重放它。
    let record = createRemoteOperation(scope, {
      kind: 'node-delete',
      targetId: String(id),
      sourceId: String(id),
      targetType: 2,
      policyIds: [],
      previousIds: [],
      requestSha256: digest(nodeDeleteRequest(id)),
      previousStateSha256: digest(nodeDeleteBefore(plan)),
      desiredStateSha256: digest(plan.desired),
      nodeDeletePlan: plan,
    });
    record = markRemoteOperationSending(scope, record);
    let rejected: ReturnType<typeof nodeWriteRejection>,
      writeReason: string | undefined,
      remoteDeleted = false;
    const unknown = (cause?: unknown) => {
      const reason = writeReason || platformFailureMessage(cause, '');
      return new CliError(
        `${remoteDeleted ? '远端删除已确认但本地收尾未完成' : '节点删除结果未确认'}${reason ? `：${reason}` : ''}；操作ID ${record.operation.operationId}，请 node recover ${record.operation.operationId}，不要重复DELETE`,
        'NODE_DELETE_UNKNOWN',
      );
    };
    // 明确拒绝与“没拿到可信结果”分开。异常不能证明DELETE没执行，后者继续一次只读墓碑核验。
    try {
      const response = await (input.apis?.deleteNode ?? ((params) => FServiceAPI.Node.deleteNode(params as never)))({
        nodeId: id,
      });
      rejected = nodeWriteRejection(response, 'response');
      writeReason = platformResponseMessage(response);
    } catch (error) {
      rejected = nodeWriteRejection(error, 'error');
      writeReason = platformFailureMessage(error, '');
    }
    if (rejected) {
      try {
        assertNodeAccount(input, scope.userId, scope.env);
        record = markRemoteOperationRejected(scope, record, rejected);
      } catch {
        throw unknown();
      }
      throw new CliError(
        `删除节点失败：${writeReason || '平台明确拒绝删除'}；操作ID ${record.operation.operationId}，请 node recover ${record.operation.operationId}`,
        'NODE_DELETE_REJECTED',
      );
    }
    try {
      assertNodeAccount(input, scope.userId, scope.env);
      const after = await readDeletionState(input, id, scope);
      assertNodeAccount(input, scope.userId, scope.env);
      if (!after.deleted) throw unknown();
      remoteDeleted = true;
      closeRemoteOperation(scope, record);
      return { nodeId: id, deleted: true, alreadyDeleted: false, deleteSent: true };
    } catch (error) {
      throw unknown(error);
    }
  });
}

/** 只核验本次计划：sending需精确墓碑，rejected需原节点/账户/展品全匹配；不重复DELETE。 */
export async function verifyNodeDeleteOperation(input: Base, record: RemoteOperationSnapshot) {
  const plan = record.operation.nodeDeletePlan;
  if (record.operation.kind !== 'node-delete' || !plan) throw new CliError('不是节点删除记录', 'NODE_RECOVERY_INVALID');
  const scope = nodeOperationScope(input),
    current = await readDeletionState(input, plan.before.nodeId, scope);
  assertNodeAccount(input, scope.userId, scope.env);
  if (record.operation.state === 'prepared')
    return {
      confirmed: current.deleted || sameNodeIdentity(current.node, plan.before),
      outcome: 'not-sent',
      nodeId: plan.before.nodeId,
    };
  // 仍看到原节点不证明旧请求不会迟到，因此sending不按“节点尚在”释放重发资格。
  if (record.operation.state === 'sending')
    return { confirmed: current.deleted, outcome: current.deleted ? 'deleted' : 'unknown', nodeId: plan.before.nodeId };
  if (current.deleted) return { confirmed: false, outcome: 'unknown', nodeId: plan.before.nodeId };
  const context = await readContext(input, plan.before.nodeId, scope);
  assertNodeAccount(input, scope.userId, scope.env);
  return {
    confirmed:
      !context.deleted &&
      digest({ node: context.node, account: context.account, exhibitIds: context.exhibitIds }) ===
        digest(nodeDeleteBefore(plan)),
    outcome: 'rejected',
    nodeId: plan.before.nodeId,
  };
}

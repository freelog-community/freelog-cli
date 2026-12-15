/** Explicit, quota-sensitive node creation. Recovery verifies facts; it never repeats POST. */
import { createHash } from 'node:crypto';
import { CliError } from '../../core/errors';
import { platformFailureMessage } from '../../core/platformError';
import { headlessPrompts } from '../../core/headlessInteraction';
import type { InteractionOptions } from '../../ports/interaction';
import { nodeWriteRejection } from './write';
import { FServiceAPI, FUtil, ApiResponseError } from '../../platform/api';
import { requireAuth } from '../account/requireAuth';
import { getEnv } from '../env';
import {
  listRemoteOperations,
  createRemoteOperation,
  markRemoteOperationSending,
  markRemoteOperationRejected,
  closeRemoteOperation,
  withRemoteOperationsLock,
  type RemoteOperationScope,
  type RemoteOperationSnapshot,
} from '../../local/remoteOperations';
import { assertNodeAccount, listOwnedNodes, nodeId, type NodeInput, type OwnedNode } from './service';
import { object, request, responseData, type PlatformRead } from '../../platform/response';

type NodePlan = { nodeTitle: string; nodeName: string; nodeDomain: string };
export type NodeCreationInput = Omit<NodeInput, 'apis'> &
  InteractionOptions & {
    apis?: NodeInput['apis'] & { nodeCreate?: PlatformRead };
    title?: string;
    name?: string;
    domain?: string;
    confirmCreate?: string;
    yes?: boolean;
  };
export type CreatedNode = OwnedNode & { nodeDomain: string };
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function scopeFor(input: NodeCreationInput): RemoteOperationScope {
  const env = getEnv();
  return { env, userId: requireAuth(input).userId, homeDir: input.homeDir };
}

/** Use the shared Console SDK validators; do not invent random replacements for chosen identities. */
function validate(plan: NodePlan): NodePlan {
  if (!plan.nodeTitle || plan.nodeTitle.length > 100 || plan.nodeTitle !== plan.nodeTitle.trim())
    throw new CliError('节点标题不能为空且不超过100个字符', 'NODE_TITLE_INVALID');
  if (!FUtil.Regexp.NODE_NAME.test(plan.nodeName) || plan.nodeName.includes('|'))
    throw new CliError('节点标识须为2至24位中文、字母或数字，请修改 --name', 'NODE_NAME_INVALID');
  if (!FUtil.Regexp.NODE_DOMAIN.test(plan.nodeDomain))
    throw new CliError('节点域名前缀须为4至24位小写字母、数字或短横线，首尾须为字母或数字', 'NODE_DOMAIN_INVALID');
  return plan;
}

async function readPlan(input: NodeCreationInput): Promise<NodePlan> {
  const prompts = input.prompts ?? headlessPrompts;
  const field = async (value: string | undefined, label: string) => {
    if (value !== undefined) return value;
    if (!prompts.isInteractive())
      throw new CliError('非交互创建节点需显式提供 --title、--name、--domain', 'NODE_FIELDS_REQUIRED');
    return prompts.askInput(label, 'stderr');
  };
  return validate({
    nodeTitle: (await field(input.title, '节点标题')).trim(),
    nodeName: (await field(input.name, '节点标识')).trim(),
    nodeDomain: (await field(input.domain, '节点域名前缀')).trim().toLowerCase(),
  });
}

async function lookup(input: NodeCreationInput, params: Record<string, unknown>): Promise<unknown> {
  return request(input.apis?.nodeDetails ?? ((p) => FServiceAPI.Node.details(p)), params, 'NODE_LOOKUP_INVALID');
}

/** Explicit null in a successful envelope proves availability; errors and undefined never do. */
async function assertAvailable(input: NodeCreationInput, plan: NodePlan): Promise<void> {
  for (const query of [{ nodeName: plan.nodeName }, { nodeDomain: plan.nodeDomain }]) {
    const raw = await lookup(input, query);
    if (raw !== null) {
      if (!object(raw)) throw new CliError('节点查重结果不可信', 'NODE_LOOKUP_INVALID');
      const key = 'nodeName' in query ? 'nodeName' : 'nodeDomain';
      if (raw[key] !== query[key]) throw new CliError('节点查重返回了其他身份', 'NODE_LOOKUP_INVALID');
      throw new CliError(
        `${key === 'nodeName' ? '节点标识' : '节点域名前缀'}已被使用，请明确修改后重试`,
        'NODE_IDENTITY_TAKEN',
      );
    }
  }
}

function parseCreated(raw: unknown, plan: NodePlan, userId: number, previousIds: string[]): CreatedNode {
  if (
    !object(raw) ||
    raw.ownerUserId !== userId ||
    !Number.isInteger(raw.status) ||
    raw.nodeTitle !== plan.nodeTitle ||
    raw.nodeName !== plan.nodeName ||
    raw.nodeDomain !== plan.nodeDomain
  )
    throw new CliError('新节点身份、所有者或字段读回不符', 'NODE_CREATE_UNCONFIRMED');
  const id = nodeId(raw.nodeId);
  if (previousIds.includes(String(id)))
    throw new CliError('返回的是创建前已有节点，不能认作本次创建', 'NODE_CREATE_UNCONFIRMED');
  return { nodeId: id, ownerUserId: userId, status: Number(raw.status), ...plan };
}

async function verifyCreated(
  input: NodeCreationInput,
  plan: NodePlan,
  userId: number,
  previousIds: string[],
): Promise<CreatedNode | undefined> {
  const byName = await lookup(input, { nodeName: plan.nodeName });
  const byDomain = await lookup(input, { nodeDomain: plan.nodeDomain });
  if (byName === null && byDomain === null) return undefined;
  const node = parseCreated(byName, plan, userId, previousIds);
  const domainNode = parseCreated(byDomain, plan, userId, previousIds);
  if (node.nodeId !== domainNode.nodeId)
    throw new CliError('标识和域名前缀查询指向不同节点', 'NODE_CREATE_UNCONFIRMED');
  return node;
}

const sortedIds = (rows: { nodeId: number }[]) => rows.map((row) => String(row.nodeId)).sort();
const creationRecords = (scope: RemoteOperationScope) =>
  listRemoteOperations(scope).filter((r) => r.operation.kind === 'node-create');

/** Creation's quota snapshot cannot overlap any unresolved deletion; creation recovery remains kind-specific. */
function assertNoPendingDeletion(scope: RemoteOperationScope): void {
  const deletion = listRemoteOperations(scope).find((record) => record.operation.kind === 'node-delete');
  if (deletion)
    throw new CliError(
      `节点删除未决 ${deletion.operation.operationId}，请先 node recover ${deletion.operation.operationId}`,
      'REMOTE_OPERATION_PENDING',
    );
}

/** A dedicated confirmation is mandatory even when generic --yes is supplied. */
export async function createNode(input: NodeCreationInput): Promise<CreatedNode> {
  const scope = scopeFor(input);
  return withRemoteOperationsLock(scope, async () => {
    const pending = creationRecords(scope)[0];
    if (pending)
      throw new CliError(
        `节点创建已有未决操作 ${pending.operation.operationId}，请先 node recover`,
        'REMOTE_OPERATION_PENDING',
      );
    assertNoPendingDeletion(scope);
    const before = await listOwnedNodes(input);
    assertNodeAccount(input, scope.userId, scope.env);
    if (before.total >= 3) throw new CliError('每人最多3个节点，请使用已有节点', 'NODE_QUOTA_EXCEEDED');
    const plan = await readPlan(input);
    await assertAvailable(input, plan);
    assertNodeAccount(input, scope.userId, scope.env);
    const preview = `每人最多3个节点，本次创建会占用名额；删除不可恢复且不承诺名额返还，请确认确实需要新建。\n${JSON.stringify({ env: scope.env, userId: scope.userId, existingNodes: before.data, create: plan }, null, 2)}`;
    input.reporter?.warn(preview);
    if (input.confirmCreate !== undefined) {
      if (input.confirmCreate !== plan.nodeName)
        throw new CliError('--confirm-create 必须与本次节点标识完全一致', 'NODE_CREATE_CONFIRM_REQUIRED');
    } else {
      const prompts = input.prompts ?? headlessPrompts;
      if (!prompts.isInteractive())
        throw new CliError(
          '请确认节点名额和信息后显式提供 --confirm-create <name>；--yes不能替代',
          'NODE_CREATE_CONFIRM_REQUIRED',
        );
      if (!(await prompts.confirmQuestion(`${preview}\n确认创建这个节点？`, false, 'stderr')))
        throw new CliError('已取消创建节点', 'CANCELLED');
    }
    assertNodeAccount(input, scope.userId, scope.env);
    const fresh = await listOwnedNodes(input);
    await assertAvailable(input, plan);
    assertNodeAccount(input, scope.userId, scope.env);
    assertNoPendingDeletion(scope);
    if (fresh.total >= 3 || digest(sortedIds(fresh.data)) !== digest(sortedIds(before.data)))
      throw new CliError('确认期间节点列表或名额发生变化，请重新确认', 'NODE_QUOTA_CHANGED');
    let record = createRemoteOperation(scope, {
      kind: 'node-create',
      targetType: 2,
      targetId: 'node-create',
      sourceId: String(scope.userId),
      nodePlan: plan,
      previousIds: sortedIds(before.data),
      policyIds: [],
      requestSha256: digest(plan),
    });
    record = markRemoteOperationSending(scope, record);
    let acknowledged = false;
    try {
      const raw = await (input.apis?.nodeCreate ?? ((p) => FServiceAPI.Node.create(p as NodePlan)))(plan);
      const rejection = nodeWriteRejection(raw, 'response');
      if (rejection) throw new ApiResponseError('平台明确拒绝创建节点', raw, rejection.errCode);
      const data = responseData(raw, 'NODE_CREATE_UNCONFIRMED');
      acknowledged = true;
      if (
        !object(data) ||
        data.nodeTitle !== plan.nodeTitle ||
        data.nodeName !== plan.nodeName ||
        data.nodeDomain !== plan.nodeDomain
      )
        throw new CliError('创建响应字段不符', 'NODE_CREATE_UNCONFIRMED');
      const result = await verifyCreated(input, plan, scope.userId, record.operation.previousIds);
      assertNodeAccount(input, scope.userId, scope.env);
      if (!result || result.nodeId !== nodeId(data.nodeId))
        throw new CliError('创建响应和查询结果不一致', 'NODE_CREATE_UNCONFIRMED');
      closeRemoteOperation(scope, record);
      return result;
    } catch (error) {
      const rejected = nodeWriteRejection(error, 'error');
      const unknown = () => {
        const reason = platformFailureMessage(error, '');
        return new CliError(
          `节点创建结果待核验${reason ? `：${reason}` : ''}，操作ID ${record.operation.operationId}；请 node recover，不要重复创建`,
          'NODE_CREATE_UNKNOWN',
        );
      };
      if (!acknowledged && rejected) {
        try {
          assertNodeAccount(input, scope.userId, scope.env);
          markRemoteOperationRejected(scope, record, rejected);
        } catch {
          throw unknown();
        }
        throw new CliError(
          `创建节点失败：${platformFailureMessage(error, '平台明确拒绝创建节点')}；操作ID ${record.operation.operationId}，请 node recover 核验收尾`,
          'NODE_CREATE_REJECTED',
        );
      }
      throw unknown();
    }
  });
}

/** No recovery branch sends a platform write, including late-success and rejection cleanup. */
export async function recoverNodeCreation(input: NodeCreationInput & { operationId?: string; apply?: boolean }) {
  const scope = scopeFor(input);
  const recover = async () => {
    if (input.apply && (!input.operationId || !input.yes))
      throw new CliError('恢复收尾必须提供操作ID及 --apply --yes', 'NODE_RECOVERY_CONFIRM_REQUIRED');
    const records = creationRecords(scope);
    if (!input.operationId)
      return {
        operations: records.map(({ operation: op }) => ({
          operationId: op.operationId,
          kind: op.kind,
          state: op.state,
        })),
      };
    const record = records.find((r) => r.operation.operationId === input.operationId);
    if (!record) throw new CliError('本账号及环境找不到此节点创建操作', 'NODE_RECOVERY_NOT_FOUND');
    const result = await recoveryFact(input, scope, record);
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

async function recoveryFact(
  input: NodeCreationInput,
  scope: RemoteOperationScope,
  record: RemoteOperationSnapshot,
): Promise<{ confirmed: boolean; node?: CreatedNode }> {
  const op = record.operation;
  if (op.state === 'prepared') return { confirmed: true };
  const plan = validate(op.nodePlan!);
  const node = await verifyCreated(input, plan, scope.userId, op.previousIds);
  if (op.state === 'sending') return { confirmed: Boolean(node), ...(node ? { node } : {}) };
  if (node) return { confirmed: false };
  const current = await listOwnedNodes(input);
  return { confirmed: digest(sortedIds(current.data)) === digest([...op.previousIds].sort()) };
}

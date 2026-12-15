/**
 * 本人节点的读取、精确归属及账号上下文边界，不关联作者工程的资源身份。
 * 信封和完整分页规则由platform共用；本模块仅解释节点行及其可管理状态。
 */
import { CliError } from '../../core/errors';
import { FServiceAPI } from '../../platform/api';
import { object, request, type PlatformRead } from '../../platform/response';
import { pageData } from '../../platform/pagination';
import { pageNumber } from '../../core/pagination';
import { requireAuth } from '../account/requireAuth';
import { getEnv } from '../env';
import type { RemoteOperationScope } from '../../local/remoteOperations';

export type NodeApis = { nodeList?: PlatformRead; nodeDetails?: PlatformRead };
export type NodeInput = { cwd: string; homeDir?: string; apis?: NodeApis };
export type OwnedNode = { nodeId: number; ownerUserId: number; status: number; nodeTitle: string; nodeName: string };

/** Accept only an exact positive safe-integer node identity, never a title or a lossy numeric conversion. */
export function nodeId(raw: unknown): number {
  const value = typeof raw === 'string' && /^[1-9]\d*$/u.test(raw) ? Number(raw) : raw;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0)
    throw new CliError('节点ID须为正整数', 'NODE_ID_INVALID');
  return value;
}
/** 严格核本人、节点ID与状态后投影最小归属事实，不从展示字段推断所有权。 */
export function parseOwnedNode(raw: unknown, userId: number): OwnedNode {
  if (
    !object(raw) ||
    !Number.isSafeInteger(raw.nodeId) ||
    Number(raw.nodeId) <= 0 ||
    raw.ownerUserId !== userId ||
    !Number.isInteger(raw.status)
  )
    throw new CliError('节点身份、所有者或状态不可信，不能操作', 'NODE_NOT_OWNED');
  return {
    nodeId: Number(raw.nodeId),
    ownerUserId: userId,
    status: Number(raw.status),
    nodeTitle: typeof raw.nodeTitle === 'string' ? raw.nodeTitle : '',
    nodeName: typeof raw.nodeName === 'string' ? raw.nodeName : '',
  };
}
/** Project one complete page of owned nodes and reject duplicate or foreign identities. */
export async function listOwnedNodes(input: NodeInput & { page?: number }): Promise<{
  page: number;
  pageSize: 50;
  total: number;
  hasPrevious: boolean;
  hasNext: boolean;
  data: OwnedNode[];
}> {
  const userId = requireAuth(input).userId;
  const page = pageNumber(input.page);
  const raw = await request(
    input.apis?.nodeList ?? ((params) => FServiceAPI.Node.nodes(params)),
    { skip: (page - 1) * 50, limit: 50 },
    'NODE_LIST_INVALID',
  );
  const { rows, total } = pageData(raw, page, 'NODE_LIST_INVALID');
  const data = rows.map((row) => parseOwnedNode(row, userId));
  if (new Set(data.map((row) => row.nodeId)).size !== data.length)
    throw new CliError('节点列表包含重复ID', 'NODE_LIST_INVALID');
  return { page, pageSize: 50, total, hasPrevious: page > 1, hasNext: page * 50 < total, data };
}
/** Recheck ownership and the current deleted/frozen bits before allowing node operations. */
export async function loadOwnedNode(input: NodeInput & { node: number }): Promise<OwnedNode> {
  const userId = requireAuth(input).userId,
    id = nodeId(input.node);
  const raw = await request(
    input.apis?.nodeDetails ?? ((params) => FServiceAPI.Node.details(params)),
    { nodeId: id },
    'NODE_DETAIL_INVALID',
  );
  const node = parseOwnedNode(raw, userId);
  if (node.nodeId !== id) throw new CliError('平台返回了另一个节点', 'NODE_IDENTITY_MISMATCH');
  if (node.status === -1 || (node.status & 4) === 4)
    throw new CliError('节点已删除或冻结，不能继续操作', 'NODE_UNWRITABLE');
  return node;
}

/** Node writes share the same account/environment journal namespace as exhibit writes. */
export function nodeOperationScope(input: NodeInput): RemoteOperationScope {
  return { env: getEnv(), userId: requireAuth(input).userId, homeDir: input.homeDir };
}
/** Detect an account or environment switch after awaited platform work and before local or remote mutation. */
export function assertNodeAccount(input: NodeInput, ownerId: number, env: ReturnType<typeof getEnv>): void {
  if (getEnv() !== env || requireAuth(input).userId !== ownerId)
    throw new CliError('节点操作期间账号或环境已变化', 'NODE_CONTEXT_CHANGED');
}

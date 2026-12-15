/** Stable node information is separate from minimal ownership facts used by exhibit consumers. */
import { CliError } from '../../core/errors';
import { FServiceAPI } from '../../platform/api';
import {
  assertNodeAccount,
  nodeId,
  nodeOperationScope,
  parseOwnedNode,
  type NodeInput,
  type OwnedNode,
} from './service';
import { object, request } from '../../platform/response';

export type NodeInfo = OwnedNode & {
  nodeDomain: string;
  nodeShortDescription: string | null;
  nodeLogo: string | null;
  coverImage: string | null;
  nodeThemeId: string | null;
  nodeSuspendInfo: string | null;
  exhibitMatchTags: string[] | null;
  accessMode: 'public' | 'private' | 'paused' | null;
};

/** Mutable title and settings cannot substitute for the exact node/owner/name/domain identity. */
export function sameNodeIdentity(a: NodeInfo, b: NodeInfo): boolean {
  return (
    a.nodeId === b.nodeId &&
    a.ownerUserId === b.ownerUserId &&
    a.nodeName === b.nodeName &&
    a.nodeDomain === b.nodeDomain
  );
}

/** Keep unset node images as null and validate the remaining detail fields independently. */
export function parseNodeInfo(raw: unknown, userId: number): NodeInfo {
  const base = parseOwnedNode(raw, userId);
  if (!object(raw)) throw new CliError('节点资料不完整', 'NODE_DETAIL_INVALID');
  for (const key of ['nodeName', 'nodeDomain', 'nodeTitle']) {
    if (typeof raw[key] !== 'string' || !raw[key])
      throw new CliError('节点标识、域名或标题不完整', 'NODE_DETAIL_INVALID');
  }
  const optional = (key: string) => {
    if (raw[key] === undefined) return null;
    if (typeof raw[key] !== 'string') throw new CliError('节点可选资料格式不可信', 'NODE_DETAIL_INVALID');
    return raw[key] as string;
  };
  return {
    ...base,
    nodeDomain: raw.nodeDomain as string,
    nodeShortDescription: optional('nodeShortDescription'),
    nodeLogo: raw.nodeLogo == null ? null : optional('nodeLogo'),
    coverImage: raw.coverImage == null ? null : optional('coverImage'),
    nodeThemeId: optional('nodeThemeId'),
    nodeSuspendInfo: raw.nodeSuspendInfo == null ? null : optional('nodeSuspendInfo'),
    exhibitMatchTags:
      raw.exhibitMatchTags == null
        ? null
        : (() => {
            if (!Array.isArray(raw.exhibitMatchTags) || raw.exhibitMatchTags.some((value) => typeof value !== 'string'))
              throw new CliError('节点筛选标签格式不可信', 'NODE_DETAIL_INVALID');
            return [...raw.exhibitMatchTags] as string[];
          })(),
    accessMode: base.status === 1 ? 'public' : base.status === 2 ? 'private' : base.status === 8 ? 'paused' : null,
  };
}

/** Read only an exact manageable owned node and pin the actor across the asynchronous request. */
export async function readNodeInfo(input: NodeInput & { node: number }): Promise<NodeInfo> {
  const scope = nodeOperationScope(input);
  const id = nodeId(input.node);
  const raw = await request(
    input.apis?.nodeDetails ?? ((params) => FServiceAPI.Node.details(params)),
    { nodeId: id },
    'NODE_DETAIL_INVALID',
  );
  assertNodeAccount(input, scope.userId, scope.env);
  const result = parseNodeInfo(raw, scope.userId);
  if (result.nodeId !== id) throw new CliError('平台返回了另一个节点', 'NODE_IDENTITY_MISMATCH');
  if (result.status === -1 || (result.status & 4) === 4)
    throw new CliError('节点已删除或冻结，不能继续操作', 'NODE_UNWRITABLE');
  return result;
}

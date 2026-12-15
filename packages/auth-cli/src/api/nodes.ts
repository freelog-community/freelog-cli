/** nodes 端点：请求路径及响应适配由本文件维护。 */
import { AuthCliError } from '../errors.js';
import type { HttpClient } from '../http/client.js';
import { asObject } from '../http/object.js';
import { platformRequest, type RequestControls } from '../http/request.js';

/** 本人节点分页，保留平台成功信封交由业务层校验。 */
export function getNodes(params: Record<string, unknown>, controls?: RequestControls): Promise<unknown> {
  return platformRequest({ method: 'GET', url: '/v2/nodes', params, ...controls });
}

/** 按已校验的精确节点 ID 读取；ID 不进入查询参数。 */
export function getNode({ nodeId }: Record<string, unknown>, controls?: RequestControls): Promise<unknown> {
  return platformRequest({ method: 'GET', url: `/v2/nodes/${nodeId}`, ...controls });
}

export interface NodeInfo {
  nodeId: number;
  nodeName: string;
  nodeTitle: string;
}

export async function fetchNodeInfo(http: HttpClient, nodeId: number): Promise<NodeInfo> {
  const detail = await http.get<unknown>(`/v2/nodes/${nodeId}`);
  const row = asObject(detail);
  const id = typeof row?.nodeId === 'number' ? row.nodeId : Number(row?.nodeId);
  if (!row || !Number.isFinite(id) || id !== nodeId) {
    throw new AuthCliError(`节点不存在: ${nodeId}`, 'NODE_NOT_FOUND');
  }
  return {
    nodeId: id,
    nodeName: typeof row.nodeName === 'string' ? row.nodeName : '',
    nodeTitle: typeof row.nodeTitle === 'string' ? row.nodeTitle : '',
  };
}

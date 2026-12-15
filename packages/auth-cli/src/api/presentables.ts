/** presentables 端点：请求路径及响应适配由本文件维护。 */
import { AuthCliError } from '../errors.js';
import type { CreatePresentableBody } from '../types.js';
import type { HttpClient } from '../http/client.js';
import { asObject } from '../http/object.js';
import { platformRequest, type RequestControls } from '../http/request.js';

/** 名称查询与精确 ID 查询保留各自的路径及参数投影。 */
export function getPresentable(params: Record<string, unknown>, controls?: RequestControls): Promise<unknown> {
  if (params.nodeId) return platformRequest({ method: 'GET', url: '/v2/presentables/detail', params, ...controls });
  const { presentableId, ...query } = params;
  return platformRequest({ method: 'GET', url: `/v2/presentables/${presentableId}`, params: query, ...controls });
}

/** 节点同源展品查询，保留完整列表供业务核身份和重复。 */
export function getPresentables(params: Record<string, unknown>, controls?: RequestControls): Promise<unknown> {
  return platformRequest({ method: 'GET', url: '/v2/presentables/list', params, ...controls });
}

/** 唯一创建请求；不重试、不解包、不捕获真实 SDK 拒绝类型。 */
export function postPresentable(data: Record<string, unknown>, controls?: RequestControls): Promise<unknown> {
  return platformRequest({ method: 'POST', url: '/v2/presentables', data, ...controls });
}

export async function listPresentablesByResource(
  http: HttpClient,
  resourceId: string,
  nodeId: number,
): Promise<Array<{ presentableId: string; nodeId: number }>> {
  const list = await http.get<unknown[]>(`/v2/presentables/resolveResources/${encodeURIComponent(resourceId)}`, {
    nodeId,
    isLoadPolicyInfo: 1,
    isTranslate: 1,
  });
  if (!Array.isArray(list)) throw new AuthCliError('同源展品查询结果无效', 'API_ERROR');
  const out: Array<{ presentableId: string; nodeId: number }> = [];
  for (const item of list) {
    const row = asObject(item);
    if (!row || typeof row.presentableId !== 'string' || !row.presentableId)
      throw new AuthCliError('同源展品身份无效', 'API_ERROR');
    const rowNodeId = typeof row.nodeId === 'number' ? row.nodeId : Number(row.nodeId);
    if (!Number.isSafeInteger(rowNodeId) || rowNodeId <= 0) throw new AuthCliError('同源展品节点无效', 'API_ERROR');
    out.push({ presentableId: row.presentableId, nodeId: rowNodeId });
  }
  return out;
}

/**
 * 授权标识查重。
 * 仅明确成功信封解包后 data 为 null 可放行；缺data和其它坏值不代表名称可用。
 * HTTP 404、其它业务码、权限失败、参数错误、网络错误一律上抛，不得当作名称可用。
 */
export async function findPresentableByName(
  http: HttpClient,
  nodeId: number,
  presentableName: string,
): Promise<unknown | null> {
  try {
    const detail = await http.get<unknown>('/v2/presentables/detail', {
      nodeId: String(nodeId),
      presentableName,
      isLoadAuthContract: 1,
    });
    if (
      detail !== null &&
      (!asObject(detail) || typeof asObject(detail)?.presentableId !== 'string' || !asObject(detail)?.presentableId)
    )
      throw new AuthCliError('查重响应缺少明确结果', 'API_ERROR');
    return detail;
  } catch (error) {
    if (error instanceof AuthCliError) {
      throw new AuthCliError('授权标识查重失败，已中止创建', 'EXHIBIT_NAME_QUERY_INVALID', {
        causeCode: error.code,
        nodeId,
        presentableName,
      });
    }
    throw new AuthCliError('授权标识查重失败，已中止创建', 'EXHIBIT_NAME_QUERY_INVALID', {
      nodeId,
      presentableName,
    });
  }
}

function isClearBusinessRejection(error: AuthCliError): boolean {
  if (error.code !== 'API_ERROR') return false;
  const details = asObject(error.details);
  return (
    Number.isInteger(details?.ret) &&
    Number.isInteger(details?.errCode) &&
    (details?.ret !== 0 || details?.errCode !== 0)
  );
}

/**
 * 成功：返回 presentableId / nodeId。
 * 明确业务拒绝：CREATE_FAILED。
 * 网络/传输等未收到可用响应：原样抛出 HTTP_ERROR（或底层错误），本包不核验、不重试；由宿主决定后续。
 * 本函数对创建接口只请求一次，从不自动重试 POST。
 */
export async function createPresentable(
  http: HttpClient,
  body: CreatePresentableBody,
): Promise<{ presentableId: string; nodeId: number }> {
  let created: unknown;
  try {
    created = await http.post<unknown>('/v2/presentables', body);
  } catch (error) {
    if (error instanceof AuthCliError && isClearBusinessRejection(error)) {
      throw new AuthCliError('平台明确拒绝创建展品', 'CREATE_FAILED', {
        intent: {
          nodeId: body.nodeId,
          resourceId: body.resourceId,
          presentableName: body.presentableName,
          version: body.version,
        },
        causeCode: error.code,
      });
    }
    if (error instanceof AuthCliError && error.code === 'HTTP_ERROR') {
      throw new AuthCliError('创建展品时网络/传输失败，未收到可用响应；请宿主核验，勿重试', 'HTTP_ERROR', {
        intent: {
          nodeId: body.nodeId,
          resourceId: body.resourceId,
          presentableName: body.presentableName,
          version: body.version,
        },
      });
    }
    throw error;
  }

  const row = asObject(created);
  if (!row || typeof row.presentableId !== 'string') {
    throw new AuthCliError('创建结果未确认，响应缺少 presentableId；请宿主核验，勿重试', 'CREATE_RESULT_UNKNOWN');
  }
  const nodeId = typeof row.nodeId === 'number' ? row.nodeId : Number(row.nodeId);
  if (!row.presentableId.trim() || !Number.isSafeInteger(nodeId) || nodeId !== body.nodeId) {
    throw new AuthCliError('创建结果未确认，展品或节点身份不匹配；请宿主核验，勿重试', 'CREATE_RESULT_UNKNOWN');
  }
  return { presentableId: row.presentableId, nodeId };
}

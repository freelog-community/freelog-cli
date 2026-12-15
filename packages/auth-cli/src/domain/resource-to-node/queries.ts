/** 创建流程实际需要的平台查询。访问权限和业务写入规则由后端裁决。 */
import { classifyApiResponse } from '@freelog-cli/tools-lib2/node';
import { getNodes, getNode } from '../../api/nodes.js';
import { getResource, getResourceVersions } from '../../api/resources.js';
import { getPresentable, getPresentables } from '../../api/presentables.js';
import { AuthCommandError } from '../../module/error.js';
import type { ExhibitFact, NodeSigningInput, OwnedNode, PlatformRead, Source } from './types.js';

export const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export async function request(api: PlatformRead, params: Record<string, unknown>, code: string): Promise<unknown> {
  const response = await api(params);
  if (classifyApiResponse(response).kind !== 'success' || !object(response) || !Object.hasOwn(response, 'data'))
    throw new AuthCommandError('平台查询未返回有效结果', code, { category: 'other' });
  return response.data;
}

export function nodeId(raw: unknown): number {
  const id = typeof raw === 'string' && /^[1-9]\d*$/u.test(raw) ? Number(raw) : raw;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0)
    throw new AuthCommandError('节点ID无效', 'NODE_ID_INVALID', { category: 'input' });
  return id;
}

export async function listNodes(input: NodeSigningInput & { page?: number }) {
  const page = input.page ?? 1;
  if (!Number.isSafeInteger(page) || page < 1)
    throw new AuthCommandError('页码无效', 'NODE_PAGE_INVALID', { category: 'input' });
  const raw = await request(
    input.apis?.nodeList ?? getNodes,
    { skip: (page - 1) * 50, limit: 50 },
    'NODE_LIST_INVALID',
  );
  if (!object(raw) || !Array.isArray(raw.dataList))
    throw new AuthCommandError('节点列表不可用', 'NODE_LIST_INVALID', { category: 'other' });
  const data = raw.dataList
    .filter(object)
    .filter((row) => Number.isSafeInteger(row.nodeId) && Number(row.nodeId) > 0)
    .map((row) => ({
      nodeId: Number(row.nodeId),
      nodeTitle: String(row.nodeTitle ?? ''),
      nodeName: String(row.nodeName ?? ''),
    }));
  const total = typeof raw.totalItem === 'number' ? raw.totalItem : data.length;
  return { page, data, hasPrevious: page > 1, hasNext: page * 50 < total };
}

/** 只检查节点确实可读取；权限不足由平台请求拒绝。 */
export async function loadNode(input: NodeSigningInput & { node: number }): Promise<OwnedNode> {
  const id = nodeId(input.node);
  const raw = await request(input.apis?.nodeDetails ?? getNode, { nodeId: id }, 'NODE_DETAIL_INVALID');
  if (!object(raw) || raw.nodeId !== id)
    throw new AuthCommandError('节点不存在或无法读取', 'NODE_DETAIL_INVALID', { category: 'other' });
  return {
    nodeId: id,
    nodeTitle: typeof raw.nodeTitle === 'string' ? raw.nodeTitle : '',
    nodeName: typeof raw.nodeName === 'string' ? raw.nodeName : '',
  };
}

/** 资源详情存在且包含创建所需字段。 */
export async function showResource(input: NodeSigningInput & { source: string }): Promise<Source> {
  const source = typeof input.source === 'string' ? input.source.replace(/^(id:|name:)/u, '') : '';
  if (!source.trim() || ['undefined', 'null'].includes(source.trim()))
    throw new AuthCommandError('请提供有效的资源ID或完整名称', 'RESOURCE_ID_INVALID', { category: 'input' });
  const raw = await request(
    input.apis?.resourceInfo ?? getResource,
    { resourceIdOrName: source, isLoadLatestVersionInfo: 1, isLoadPolicyInfo: 1 },
    'MARKET_RESOURCE_INVALID',
  );
  if (raw === null)
    throw new AuthCommandError('资源不存在，请检查资源ID或名称', 'RESOURCE_NOT_FOUND', { category: 'not_found' });
  if (
    !object(raw) ||
    typeof raw.resourceId !== 'string' ||
    !raw.resourceId ||
    (raw.subjectType !== 1 && raw.subjectType !== 4) ||
    typeof raw.resourceTypeCode !== 'string' ||
    !raw.resourceTypeCode ||
    !Array.isArray(raw.policies)
  )
    throw new AuthCommandError('资源不存在或缺少创建所需信息', 'MARKET_RESOURCE_INVALID', { category: 'other' });
  return {
    resourceId: raw.resourceId,
    resourceName: typeof raw.resourceName === 'string' ? raw.resourceName : source,
    resourceTitle: typeof raw.resourceTitle === 'string' ? raw.resourceTitle : '',
    subjectType: raw.subjectType,
    resourceTypeCode: raw.resourceTypeCode,
    latestVersion: typeof raw.latestVersion === 'string' ? raw.latestVersion : '',
    status: typeof raw.status === 'number' ? raw.status : 0,
    policies: raw.policies,
    baseUpcastResources: Array.isArray(raw.baseUpcastResources) ? raw.baseUpcastResources : [],
  };
}

export async function publishedVersions(
  input: Pick<NodeSigningInput, 'apis'> & { resource: Source },
): Promise<string[]> {
  if (input.resource.subjectType === 4) return ['1.0.0'];
  const raw = await request(
    input.apis?.resourceVersions ?? getResourceVersions,
    { resourceId: input.resource.resourceId },
    'MARKET_VERSIONS_INVALID',
  );
  if (!Array.isArray(raw))
    throw new AuthCommandError('已发行版本列表不可用', 'MARKET_VERSIONS_INVALID', { category: 'other' });
  return raw
    .filter(object)
    .filter((row) => row.resourceId === input.resource.resourceId && typeof row.version === 'string')
    .map((row) => row.version as string);
}

export function resourcePolicies(source: Source) {
  return source.policies
    .filter(object)
    .filter((row) => typeof row.policyId === 'string')
    .map((row) => ({
      policyId: row.policyId as string,
      policyName: typeof row.policyName === 'string' ? row.policyName : String(row.policyId),
      policyText: typeof row.policyText === 'string' ? decodePolicyText(row.policyText) : '',
      status: row.status === 1 ? 1 : 0,
    }));
}
function decodePolicyText(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function exhibit(raw: unknown): ExhibitFact | undefined {
  if (!object(raw) || typeof raw.presentableId !== 'string' || typeof raw.nodeId !== 'number') return;
  const resource = object(raw.resourceInfo) ? raw.resourceInfo : {};
  return {
    presentableId: raw.presentableId,
    nodeId: raw.nodeId,
    presentableName: typeof raw.presentableName === 'string' ? raw.presentableName : '',
    onlineStatus: raw.onlineStatus === 1 ? 1 : 0,
    resourceId: typeof resource.resourceId === 'string' ? resource.resourceId : '',
  };
}
export async function nameLookup(
  input: NodeSigningInput,
  node: number,
  name: string,
): Promise<ExhibitFact | undefined> {
  const raw = await request(
    input.apis?.presentableDetails ?? getPresentable,
    { nodeId: node, presentableName: name, isLoadPolicyInfo: 1, isLoadAuthContract: 1 },
    'EXHIBIT_NAME_QUERY_INVALID',
  );
  if (raw === null) return;
  const found = exhibit(raw);
  if (!found || found.nodeId !== node || found.presentableName !== name)
    throw new AuthCommandError('授权标识查询结果不可用', 'EXHIBIT_NAME_QUERY_INVALID', { category: 'other' });
  return found;
}
export async function nodeExhibitLookup(input: NodeSigningInput, node: number, source: string): Promise<ExhibitFact[]> {
  const raw = await request(
    input.apis?.presentableList ?? getPresentables,
    { nodeId: node, resourceIds: source, isLoadPolicyInfo: 1 },
    'EXHIBIT_DUPLICATE_QUERY_INVALID',
  );
  if (!Array.isArray(raw))
    throw new AuthCommandError('同源展品查询结果不可用', 'EXHIBIT_DUPLICATE_QUERY_INVALID', { category: 'other' });
  return raw.map((row) => {
    const found = exhibit(row);
    if (!found || found.nodeId !== node || found.resourceId !== source)
      throw new AuthCommandError('同源展品查询结果不可用', 'EXHIBIT_DUPLICATE_QUERY_INVALID', { category: 'other' });
    return found;
  });
}

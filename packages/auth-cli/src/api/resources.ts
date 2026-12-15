/** resources 端点：请求路径及响应适配由本文件维护。 */
import { AuthCliError } from '../errors.js';
import type { ResourceInfo, ResourcePolicy } from '../types.js';
import type { HttpClient } from '../http/client.js';
import { asObject } from '../http/object.js';
import { platformRequest, type RequestControls } from '../http/request.js';

/** 按资源 ID 或完整名称读取，名称中的斜线必须编码。 */
export function getResource(
  { resourceIdOrName, ...params }: Record<string, unknown>,
  controls?: RequestControls,
): Promise<unknown> {
  if (
    typeof resourceIdOrName !== 'string' ||
    !resourceIdOrName.trim() ||
    ['undefined', 'null'].includes(resourceIdOrName.trim())
  )
    throw new AuthCliError('请提供有效的资源ID或完整名称', 'INVALID_SCENE_PARAMS');
  return platformRequest({
    method: 'GET',
    url: `/v2/resources/${encodeURIComponent(String(resourceIdOrName))}`,
    params,
    ...controls,
  });
}

/** 精确资源的已发行版本；不在此排序或解释版本。 */
export function getResourceVersions(
  { resourceId, ...params }: Record<string, unknown>,
  controls?: RequestControls,
): Promise<unknown> {
  return platformRequest({ method: 'GET', url: `/v2/resources/${resourceId}/versions`, params, ...controls });
}

/** 类型配置属于 resources 路径，不能按 SDK 的 ResourceType 名另拆文件。 */
export function getResourceType(params: Record<string, unknown>, controls?: RequestControls): Promise<unknown> {
  return platformRequest({ method: 'GET', url: '/v2/resources/types/getInfoByCode', params, ...controls });
}

function mapPolicies(raw: unknown): ResourcePolicy[] {
  if (!Array.isArray(raw)) throw new AuthCliError('资源策略列表无效', 'POLICY_INVALID');
  const out: ResourcePolicy[] = [];
  for (const item of raw) {
    const row = asObject(item);
    if (
      !row ||
      typeof row.policyId !== 'string' ||
      !row.policyId ||
      typeof row.status !== 'number' ||
      (row.status === 1 &&
        (typeof row.policyName !== 'string' ||
          !row.policyName ||
          typeof row.policyText !== 'string' ||
          !row.policyText))
    ) {
      throw new AuthCliError('启用策略缺少身份、名称或完整条款', 'POLICY_INVALID');
    }
    out.push({
      policyId: row.policyId,
      policyName: typeof row.policyName === 'string' ? row.policyName : row.policyId,
      policyText: typeof row.policyText === 'string' ? row.policyText : '',
      status: typeof row.status === 'number' ? row.status : 0,
    });
  }
  if (new Set(out.map((policy) => policy.policyId)).size !== out.length)
    throw new AuthCliError('资源策略身份重复', 'POLICY_INVALID');
  return out;
}

export async function fetchResourceInfo(http: HttpClient, resourceId: string): Promise<ResourceInfo> {
  const list = await http.get<unknown[]>('/v2/resources/list', {
    resourceIds: resourceId,
    isLoadPolicyInfo: 1,
    isTranslate: 1,
  });
  const rows = Array.isArray(list) ? list : [];
  const row = rows.map(asObject).find((item) => item?.resourceId === resourceId);
  if (!row) {
    throw new AuthCliError(`资源不存在: ${resourceId}`, 'RESOURCE_NOT_FOUND');
  }
  if (typeof row.resourceTitle !== 'string' || typeof row.resourceName !== 'string') {
    throw new AuthCliError('资源缺少标题或名称', 'RESOURCE_NOT_FOUND');
  }
  if (typeof row.resourceTypeCode !== 'string') {
    throw new AuthCliError('资源缺少 resourceTypeCode', 'RESOURCE_NOT_FOUND');
  }
  if (row.subjectType !== 1 && row.subjectType !== 4) {
    throw new AuthCliError('资源缺少有效 subjectType', 'RESOURCE_NOT_FOUND');
  }
  return {
    resourceId,
    resourceTitle: row.resourceTitle,
    resourceName: row.resourceName,
    resourceTypeCode: row.resourceTypeCode,
    subjectType: row.subjectType,
    policies: mapPolicies(row.policies),
    ...(typeof row.latestVersion === 'string' ? { latestVersion: row.latestVersion } : {}),
  };
}

/** 内部表单缺省版本时核对真实已发行列表，不猜测列表顺序。 */
export async function fetchPublishedVersions(http: HttpClient, resourceId: string): Promise<unknown> {
  return http.get<unknown>(`/v2/resources/${resourceId}/versions`);
}

export async function fetchAutoUpdateStatus(http: HttpClient, resourceTypeCode: string): Promise<0 | 1> {
  const info = await http.get<unknown>('/v2/resources/types/getInfoByCode', { code: resourceTypeCode });
  const obj = asObject(info);
  const presentableConfig = asObject(obj?.presentableConfig);
  const mode = presentableConfig?.versionShowMode;
  if (mode !== 0 && mode !== 1) {
    throw new AuthCliError('类型缺少有效 presentableConfig.versionShowMode', 'TYPE_CONFIG_INVALID');
  }
  return mode;
}

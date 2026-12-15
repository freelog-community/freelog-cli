import { findPresentableByName, createPresentable } from '../../api/presentables.js';
import type { HttpClient } from '../../http/client.js';
import { AuthCliError } from '../../errors.js';
import type { CreatePresentableBody, ResourceInfo } from '../../types.js';
import { defaultExhibitNameFromResourceName, normalizeExhibitName, normalizeExhibitTitle } from './normalize.js';

export function buildFormDefaults(resource: ResourceInfo): {
  exhibitTitle: string;
  exhibitName: string;
} {
  return {
    exhibitTitle: resource.resourceTitle,
    exhibitName: defaultExhibitNameFromResourceName(resource.resourceName),
  };
}

/** 标题校验统一保留正式命令对全部首尾空白的trim及非空保证。 */
export function validateExhibitTitle(raw: string): string {
  const title = normalizeExhibitTitle(raw).trim();
  if (!title || title.length > 100) throw new AuthCliError('展品标题须 1 至 100 字', 'EXHIBIT_NAME_INVALID');
  return title;
}

export function validateExhibitFields(
  titleRaw: string,
  nameRaw: string,
): {
  presentableTitle: string;
  presentableName: string;
} {
  const presentableTitle = validateExhibitTitle(titleRaw);
  const presentableName = normalizeExhibitName(nameRaw);
  if (!presentableName || presentableName.length > 60) {
    throw new AuthCliError('展品授权标识须 1 至 60 字', 'EXHIBIT_NAME_INVALID');
  }
  return { presentableTitle, presentableName };
}

export async function assertPresentableNameAvailable(
  http: HttpClient | undefined,
  nodeId: number,
  presentableName: string,
  lookupName?: (name: string) => Promise<unknown | null>,
): Promise<void> {
  let existing: unknown;
  if (lookupName) existing = await lookupName(presentableName);
  else if (http) existing = await findPresentableByName(http, nodeId, presentableName);
  else throw new AuthCliError('缺少授权标识查询能力', 'EXHIBIT_NAME_QUERY_INVALID');
  if (existing) {
    throw new AuthCliError(`节点内授权标识已使用: ${presentableName}`, 'EXHIBIT_NAME_CONFLICT');
  }
}

export function resolvePolicyIds(enabledPolicyIds: readonly string[], selected: readonly string[]): string[] {
  if (!selected.length) {
    throw new AuthCliError('请至少选择一条启用策略', 'POLICY_REQUIRED');
  }
  const unique = [...new Set(selected)];
  for (const id of unique) {
    if (!enabledPolicyIds.includes(id)) {
      throw new AuthCliError(`策略不是启用策略: ${id}`, 'POLICY_INVALID');
    }
  }
  return unique;
}

export function buildCreatePresentableBody(input: {
  nodeId: number;
  version: string;
  resource: ResourceInfo;
  presentableTitle: string;
  presentableName: string;
  autoUpdateStatus: 0 | 1;
  policyIds: string[];
}): CreatePresentableBody {
  return {
    nodeId: input.nodeId,
    resourceId: input.resource.resourceId,
    version: input.version,
    presentableTitle: input.presentableTitle,
    presentableName: input.presentableName,
    autoUpdateStatus: input.autoUpdateStatus,
    batchSignContracts: [
      {
        resourceId: input.resource.resourceId,
        subjectType: input.resource.subjectType,
        policyIds: input.policyIds,
      },
    ],
    authExcludedItems: [],
  };
}

/** 内部表单调试提交；正式命令使用 submit.ts 的单次创建请求。 */
export async function submitResourceToNode(http: HttpClient, body: CreatePresentableBody) {
  return createPresentable(http, body);
}

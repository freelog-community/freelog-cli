import { fetchAutoUpdateStatus, fetchResourceInfo, fetchPublishedVersions } from '../../api/resources.js';
import { fetchNodeInfo } from '../../api/nodes.js';
import { listPresentablesByResource } from '../../api/presentables.js';
import type { HttpClient } from '../../http/client.js';
import { resolveConsoleBaseUrl } from '../../http/env.js';
import { AuthCliError } from '../../errors.js';
import type { ResourceInfo, ResourcePolicy } from '../../types.js';
import { AuthCommandError } from '../../module/error.js';
import { getResourceType } from '../../api/resources.js';
import {
  showResource,
  nodeExhibitLookup,
  publishedVersions,
  resourcePolicies,
  nameLookup,
  request,
  object,
} from './queries.js';
import type { OwnedNode, Source } from './types.js';
import type { ExhibitAddInput } from './run.js';

export interface SigningContext extends ResourceToNodeContext {
  node: OwnedNode;
  source: Source;
  selectedPolicyIds?: string[];
  lookupName(name: string): Promise<unknown | null>;
}

/** 读取真实类型配置；接口返回形状和业务取值在本层判断。 */
export async function loadSigningConfig(input: ExhibitAddInput, source: Source): Promise<{ autoUpdateStatus: 0 | 1 }> {
  input.runtime.assertAccount();
  const config = await request(
    input.apis?.typeInfo ?? getResourceType,
    { code: source.resourceTypeCode },
    'EXHIBIT_TYPE_CONFIG_INVALID',
  );
  input.runtime.assertAccount();
  if (
    !object(config) ||
    !object(config.presentableConfig) ||
    (config.presentableConfig.versionShowMode !== 0 && config.presentableConfig.versionShowMode !== 1)
  )
    throw new AuthCommandError('类型缺少展品版本配置', 'EXHIBIT_TYPE_CONFIG_INVALID', { category: 'other' });
  return { autoUpdateStatus: config.presentableConfig.versionShowMode };
}

/** 加载创建表单所需信息，省略版本时取资源的最新已发行版本。 */
export async function loadSigningContext(input: ExhibitAddInput, node: OwnedNode) {
  const source = await showResource(input);
  const duplicate = await nodeExhibitLookup(input, node.nodeId, source.resourceId);
  if (duplicate[0]) {
    if (input.signPolicies?.length)
      throw new AuthCommandError(
        '此节点已有同源展品；补签请在浏览器办理，CLI未执行所选策略',
        'EXHIBIT_ALREADY_EXISTS_SIGN_POLICY',
        { category: 'other' },
      );
    return {
      exhibitId: duplicate[0].presentableId,
      nodeId: node.nodeId,
      reused: true as const,
      onlineStatus: duplicate[0].onlineStatus,
    };
  }
  if (source.baseUpcastResources.length) {
    const consoleUrl = resolveConsoleBaseUrl(input.runtime.account.env);
    throw new AuthCommandError(
      `该来源需办理上游授权。请在 Freelog Console 将来源 ${source.resourceId} 签入节点 ${node.nodeId}（${consoleUrl}/node）。`,
      'AUTH_SCENE_BROWSER_REQUIRED',
      { category: 'other' },
    );
  }
  const version = input.version ?? (source.subjectType === 4 ? '1.0.0' : source.latestVersion);
  if (!(await publishedVersions({ ...input, resource: source })).includes(version))
    throw new AuthCommandError('来源版本不是有效的已发行版本', 'EXHIBIT_VERSION_INVALID', {
      category: input.version === undefined ? 'other' : 'input',
    });
  const policies = resourcePolicies(source);
  if (new Set(policies.map((row) => row.policyId)).size !== policies.length)
    throw new AuthCommandError('来源策略ID重复', 'CONTRACT_POLICY_RESPONSE_INVALID', { category: 'other' });
  if (!policies.some((policy) => policy.status === 1)) throw new AuthCliError('来源没有启用策略', 'NO_ENABLED_POLICY');
  const selectedPolicyIds = input.signPolicies?.length
    ? input.signPolicies.map((value) => {
        const parts = value.split('=');
        if (parts.length !== 2 || parts[0] !== source.resourceId || !parts[1])
          throw new AuthCommandError('签约策略须为本来源资源ID=策略ID', 'EXHIBIT_SIGN_POLICY_INVALID', {
            category: 'input',
          });
        return parts[1];
      })
    : undefined;
  if (
    selectedPolicyIds &&
    (new Set(selectedPolicyIds).size !== selectedPolicyIds.length ||
      selectedPolicyIds.some((id) => !policies.some((policy) => policy.policyId === id && policy.status === 1)))
  )
    throw new AuthCommandError('签约策略重复或不是来源的启用策略', 'EXHIBIT_SIGN_POLICY_INVALID', {
      category: 'input',
    });
  const { autoUpdateStatus } = await loadSigningConfig(input, source);
  const context: SigningContext = {
    node,
    source,
    version,
    autoUpdateStatus,
    selectedPolicyIds,
    resource: { ...source, policies },
    enabledPolicies: policies.filter((policy) => policy.status === 1),
    nodeId: node.nodeId,
    nodeLabel: node.nodeName || node.nodeTitle,
    lookupName: async (name) => (await nameLookup(input, node.nodeId, name)) ?? null,
  };
  return context;
}

export interface ResourceToNodeContext {
  resource: ResourceInfo;
  enabledPolicies: ResourcePolicy[];
  autoUpdateStatus: 0 | 1;
  nodeId: number;
  /** 展示用：优先 nodeName，缺则 nodeTitle */
  nodeLabel: string;
  version: string;
}

export async function loadResourceToNodeContext(
  http: HttpClient,
  input: { resourceId: string; nodeId: number; version?: string },
): Promise<ResourceToNodeContext> {
  if (!input.resourceId.trim()) {
    throw new AuthCliError('resourceId 不能为空', 'INVALID_SCENE_PARAMS');
  }
  if (!Number.isSafeInteger(input.nodeId) || input.nodeId <= 0) {
    throw new AuthCliError('nodeId 无效', 'INVALID_SCENE_PARAMS');
  }
  if (input.version !== undefined && !input.version.trim()) {
    throw new AuthCliError('version 不能为空', 'INVALID_SCENE_PARAMS');
  }

  const resource = await fetchResourceInfo(http, input.resourceId);
  const version = input.version ?? (resource.subjectType === 4 ? '1.0.0' : resource.latestVersion);
  if (!version) throw new AuthCliError('来源缺少最新已发行版本', 'INVALID_SCENE_PARAMS');
  if (input.version === undefined && resource.subjectType !== 4) {
    const published = await fetchPublishedVersions(http, resource.resourceId);
    if (
      !Array.isArray(published) ||
      !published.some((row) => object(row) && row.resourceId === resource.resourceId && row.version === version)
    )
      throw new AuthCliError('来源最新版本不在已发行列表', 'INVALID_SCENE_PARAMS');
  }
  const existing = await listPresentablesByResource(http, input.resourceId, input.nodeId);
  const sameNode = existing.filter((row) => row.nodeId === input.nodeId);
  if (sameNode.length) {
    throw new AuthCliError(`节点 ${input.nodeId} 已存在同源展品 ${sameNode[0]!.presentableId}`, 'EXHIBIT_EXISTS', {
      resourceId: input.resourceId,
      nodeId: input.nodeId,
      existingPresentables: sameNode,
    });
  }

  const autoUpdateStatus = await fetchAutoUpdateStatus(http, resource.resourceTypeCode);
  const enabledPolicies = resource.policies.filter((p) => p.status === 1);
  if (!enabledPolicies.length) {
    throw new AuthCliError('主资源没有可签约的启用策略', 'NO_ENABLED_POLICY', {
      resourceId: input.resourceId,
      nodeId: input.nodeId,
    });
  }

  const node = await fetchNodeInfo(http, input.nodeId);
  const nodeLabel = node.nodeName.trim() || node.nodeTitle.trim();

  return {
    resource,
    enabledPolicies,
    autoUpdateStatus,
    nodeId: input.nodeId,
    nodeLabel,
    version: version.trim(),
  };
}

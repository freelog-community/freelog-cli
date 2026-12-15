/** Node-owned exhibit facts and DTO projections; never resolves author N.json identities. */
import { createHash } from 'node:crypto';
import { CliError } from '../../core/errors';
import { FServiceAPI } from '../../platform/api';
import { requireAuth } from '../account/requireAuth';
import { getEnv } from '../env';
import { isContractId, type ContractQuery } from '../authorization/contracts/facts';
import { loadOwnedNode, assertNodeAccount, nodeId, type NodeApis } from '../node/service';
import { object, request, type PlatformRead } from '../../platform/response';
import { pageData } from '../../platform/pagination';
import { pageNumber } from '../../core/pagination';
import type { MarketApis } from '../market/service';
import type { InteractionOptions } from '../../ports/interaction';
import type { RemoteOperationScope } from '../../local/remoteOperations';

export type ExhibitApis = NodeApis &
  MarketApis & {
    presentableList?: PlatformRead;
    presentableDetails?: PlatformRead;
    createPresentable?: PlatformRead;
    updatePresentable?: PlatformRead;
    updateRewriteProperty?: PlatformRead;
    uploadImage?: (params: { file: Buffer }) => Promise<unknown>;
    setVersion?: PlatformRead;
    shelf?: PlatformRead;
    typeInfo?: PlatformRead;
    contracts?: ContractQuery;
    templates?: PlatformRead;
    reCompile?: PlatformRead;
    translate?: PlatformRead;
    withdrawStatus?: PlatformRead;
    batchAuth?: PlatformRead;
  };
export type ExhibitInput = InteractionOptions & {
  cwd: string;
  homeDir?: string;
  yes?: boolean;
  apis?: ExhibitApis;
};
export type ExhibitPolicy = { policyId: string; policyName: string; policyText?: string; status: 0 | 1 };
export type ExhibitFact = {
  presentableId: string;
  nodeId: number;
  presentableName: string;
  presentableTitle: string;
  version: string;
  onlineStatus: 0 | 1;
  resourceId: string;
  resourceTypeCode: string;
  resourceType?: string[];
  subjectType: 1 | 4 | 5;
  policies: ExhibitPolicy[];
  autoUpdateStatus?: number;
  authExcludedItems?: unknown[];
  resolveResourceContracts?: unknown[];
};
export const digest = (value: unknown): string =>
  createHash('sha256')
    .update(typeof value === 'string' ? value : JSON.stringify(value))
    .digest('hex');
/** Reject malformed remote IDs before they enter exhibit detail queries or journal lookups. */
export function exactId(value: unknown, code = 'EXHIBIT_ID_INVALID'): string {
  if (!isContractId(value)) throw new CliError('请提供精确且有效的远端ID', code);
  return value;
}
/** Pin exhibit journals to the authenticated account and active environment. */
export function operationScope(input: ExhibitInput): RemoteOperationScope {
  const env = getEnv();
  return { env, userId: requireAuth(input).userId, ...(input.homeDir ? { homeDir: input.homeDir } : {}) };
}
/** Project trusted exhibit identity, policy and source facts without resolving author N.json records. */
export function parseExhibit(value: unknown, expectedId?: string): ExhibitFact {
  if (
    !object(value) ||
    !isContractId(value.presentableId) ||
    (expectedId && value.presentableId !== expectedId) ||
    !Number.isSafeInteger(value.nodeId) ||
    Number(value.nodeId) <= 0 ||
    typeof value.presentableName !== 'string' ||
    !value.presentableName ||
    typeof value.presentableTitle !== 'string' ||
    typeof value.version !== 'string' ||
    ![0, 1].includes(value.onlineStatus as number) ||
    ![1, 4, 5].includes(value.subjectType as number) ||
    !Array.isArray(value.policies)
  )
    throw new CliError('展品详情的身份、状态或策略不完整', 'EXHIBIT_RESPONSE_INVALID');
  const policies: ExhibitPolicy[] = value.policies.map((row) => {
    if (
      !object(row) ||
      !isContractId(row.policyId) ||
      typeof row.policyName !== 'string' ||
      ![0, 1].includes(row.status as number)
    )
      throw new CliError('展品策略列表不可信', 'EXHIBIT_RESPONSE_INVALID');
    // Exhibit policies are raw text in both DTOs; decoding would change literal URL escapes.
    const text = typeof row.policyText === 'string' ? row.policyText : undefined;
    return {
      policyId: row.policyId,
      policyName: row.policyName,
      status: row.status as 0 | 1,
      ...(text === undefined ? {} : { policyText: text }),
    };
  });
  if (new Set(policies.map((p) => p.policyId)).size !== policies.length)
    throw new CliError('展品策略ID重复', 'EXHIBIT_RESPONSE_INVALID');
  const resource = object(value.resourceInfo) ? value.resourceInfo : {};
  if (
    resource.resourceType !== undefined &&
    (!Array.isArray(resource.resourceType) ||
      resource.resourceType.length === 0 ||
      resource.resourceType.some((type) => typeof type !== 'string' || !type))
  )
    throw new CliError('展品来源类型不可信', 'EXHIBIT_RESPONSE_INVALID');
  return {
    presentableId: value.presentableId,
    nodeId: Number(value.nodeId),
    presentableName: value.presentableName,
    presentableTitle: value.presentableTitle,
    version: value.version,
    onlineStatus: value.onlineStatus as 0 | 1,
    subjectType: value.subjectType as 1 | 4 | 5,
    resourceId: typeof resource.resourceId === 'string' ? resource.resourceId : '',
    resourceTypeCode: typeof resource.resourceTypeCode === 'string' ? resource.resourceTypeCode : '',
    ...(Array.isArray(resource.resourceType) ? { resourceType: resource.resourceType as string[] } : {}),
    policies,
    ...(typeof value.autoUpdateStatus === 'number' ? { autoUpdateStatus: value.autoUpdateStatus } : {}),
    ...(Array.isArray(value.authExcludedItems) ? { authExcludedItems: value.authExcludedItems } : {}),
    ...(Array.isArray(value.resolveResourceContracts)
      ? { resolveResourceContracts: value.resolveResourceContracts }
      : {}),
  };
}
/** Read an exact exhibit and prove its node is still owned and manageable by the current account. */
export async function readExhibit(input: ExhibitInput & { exhibitId: string }): Promise<ExhibitFact> {
  exactId(input.exhibitId);
  const scope = operationScope(input);
  try {
    const raw = await request(
      input.apis?.presentableDetails ?? ((params) => FServiceAPI.Exhibit.presentableDetails(params as never)),
      {
        presentableId: input.exhibitId,
        isLoadPolicyInfo: 1,
        isLoadAuthContract: 1,
        isTranslate: 1,
        isLoadResourceDetailInfo: 1,
      },
      'EXHIBIT_RESPONSE_INVALID',
    );
    assertNodeAccount(input, scope.userId, scope.env);
    const exhibit = parseExhibit(raw, input.exhibitId);
    await loadOwnedNode({ ...input, node: exhibit.nodeId });
    return exhibit;
  } finally {
    // 归属读取即使先抛了错误，也不能把等待中切换的账号当成本次发起人。
    assertNodeAccount(input, scope.userId, scope.env);
  }
}
/** After user decisions or network work, reject actor changes and any switched exhibit/source identity. */
export async function recheckExhibit(
  input: ExhibitInput,
  previous: ExhibitFact,
  scope: RemoteOperationScope,
): Promise<ExhibitFact> {
  assertNodeAccount(input, scope.userId, scope.env);
  const fresh = await readExhibit({ ...input, exhibitId: previous.presentableId });
  assertNodeAccount(input, scope.userId, scope.env);
  if (
    fresh.nodeId !== previous.nodeId ||
    fresh.resourceId !== previous.resourceId ||
    fresh.presentableName !== previous.presentableName ||
    fresh.version !== previous.version
  )
    throw new CliError('展品身份或来源版本已变化，请重新核对', 'EXHIBIT_CHANGED');
  return fresh;
}
/** Read one node-owned exhibit page and reject duplicate or cross-node rows. */
export async function listExhibits(
  input: ExhibitInput & { node: number; page?: number; status?: 'all' | 'online' | 'offline' },
) {
  const node = await loadOwnedNode(input),
    page = pageNumber(input.page),
    status = input.status ?? 'all';
  if (!['all', 'online', 'offline'].includes(status)) throw new CliError('展品状态筛选无效', 'EXHIBIT_STATUS_INVALID');
  const raw = await request(
    input.apis?.presentableList ?? ((params) => FServiceAPI.Exhibit.presentables(params as never)),
    {
      nodeId: node.nodeId,
      skip: (page - 1) * 50,
      limit: 50,
      isLoadPolicyInfo: 1,
      onlineStatus: status === 'all' ? 2 : status === 'online' ? 1 : 0,
    },
    'EXHIBIT_LIST_INVALID',
  );
  const { rows, total } = pageData(raw, page, 'EXHIBIT_LIST_INVALID');
  const data = rows.map((row) => parseExhibit(row));
  if (
    data.some((row) => row.nodeId !== node.nodeId) ||
    data.some((row) => status !== 'all' && row.onlineStatus !== (status === 'online' ? 1 : 0)) ||
    new Set(data.map((row) => row.presentableId)).size !== data.length
  )
    throw new CliError('展品分页含其他节点或重复身份', 'EXHIBIT_LIST_INVALID');
  return { page, pageSize: 50 as const, total, hasPrevious: page > 1, hasNext: page * 50 < total, data };
}
/** Check same-source exhibits separately from name uniqueness so retries do not create duplicates. */
export async function nodeExhibitLookup(input: ExhibitInput, node: number, source: string): Promise<ExhibitFact[]> {
  const raw = await request(
    input.apis?.presentableList ?? ((params) => FServiceAPI.Exhibit.presentableList(params as never)),
    {
      nodeId: node,
      resourceIds: source,
      isLoadPolicyInfo: 1,
    },
    'EXHIBIT_DUPLICATE_QUERY_INVALID',
  );
  if (!Array.isArray(raw)) throw new CliError('展品查重结果无效', 'EXHIBIT_DUPLICATE_QUERY_INVALID');
  const rows = raw.map((row) => parseExhibit(row));
  if (rows.some((row) => row.nodeId !== node || row.resourceId !== source) || rows.length > 1)
    throw new CliError('同源展品查重出现冲突', 'EXHIBIT_DUPLICATE_QUERY_INVALID');
  return rows;
}
/** Only an explicit null proves a free node-local name; failed or mismatched queries never mean absence. */
export async function nameLookup(input: ExhibitInput, node: number, name: string): Promise<ExhibitFact | undefined> {
  const raw = await request(
    input.apis?.presentableDetails ?? ((params) => FServiceAPI.Exhibit.presentableDetails(params as never)),
    {
      nodeId: node,
      presentableName: name,
      isLoadPolicyInfo: 1,
      isLoadAuthContract: 1,
    },
    'EXHIBIT_NAME_QUERY_INVALID',
  );
  if (raw === null) return undefined;
  const row = parseExhibit(raw);
  if (row.nodeId !== node || row.presentableName !== name)
    throw new CliError('授权标识查重返回了其他展品', 'EXHIBIT_NAME_QUERY_INVALID');
  return row;
}
export const requireNodeId = nodeId;

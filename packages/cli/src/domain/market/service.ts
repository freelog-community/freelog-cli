/** Public resource-market discovery; resource issuing is a separate business. */
import { CliError } from '../../core/errors';
import { FServiceAPI } from '../../platform/api';
import { isContractId } from '../authorization/contracts/facts';
import semver from 'semver';
import { object, request, type PlatformRead } from '../../platform/response';
import { pageData } from '../../platform/pagination';
import { pageNumber } from '../../core/pagination';
import { isListedResourceStatus } from '../resource/visibility';

export type MarketApis = { resourceList?: PlatformRead; resourceInfo?: PlatformRead; resourceVersions?: PlatformRead };
export type MarketResource = {
  resourceId: string;
  resourceName: string;
  resourceTitle: string;
  subjectType: 1 | 4;
  resourceTypeCode: string;
  latestVersion: string;
  status: number;
  policies: unknown[];
  baseUpcastResources: unknown[];
};
export type MarketSummary = Omit<MarketResource, 'policies' | 'baseUpcastResources'>;
/** Interpret only an exact resource ID or complete authorization name; titles never identify write targets. */
export function parseSource(source: string): string {
  const value = source.replace(/^(id:|name:)/u, '');
  if (!isContractId(value) && !/^[^\s/:]+\/[^\s/:]+$/u.test(value))
    throw new CliError('来源须为精确资源ID或username/name', 'MARKET_SOURCE_INVALID');
  return value;
}
/** Require the full source facts needed for creation, including explicit upstream and policy lists. */
export function parseMarketResource(raw: unknown): MarketResource {
  if (
    !object(raw) ||
    !isContractId(raw.resourceId) ||
    typeof raw.resourceName !== 'string' ||
    !raw.resourceName ||
    typeof raw.resourceTitle !== 'string' ||
    (raw.subjectType !== 1 && raw.subjectType !== 4) ||
    typeof raw.resourceTypeCode !== 'string' ||
    !raw.resourceTypeCode ||
    typeof raw.latestVersion !== 'string' ||
    !raw.latestVersion ||
    !isListedResourceStatus(raw.status) ||
    !Array.isArray(raw.policies) ||
    !Array.isArray(raw.baseUpcastResources)
  )
    throw new CliError('市场资源身份、版本或状态不完整', 'MARKET_RESOURCE_INVALID');
  return {
    resourceId: raw.resourceId,
    resourceName: raw.resourceName,
    resourceTitle: raw.resourceTitle,
    subjectType: raw.subjectType,
    resourceTypeCode: raw.resourceTypeCode,
    latestVersion: raw.latestVersion,
    status: raw.status,
    policies: raw.policies,
    baseUpcastResources: raw.baseUpcastResources,
  };
}
function marketSummary(raw: unknown): MarketSummary {
  if (!object(raw)) throw new CliError('市场条目无效', 'MARKET_RESOURCE_INVALID');
  const {
    policies: _policies,
    baseUpcastResources: _upcasts,
    ...summary
  } = parseMarketResource({ ...raw, policies: [], baseUpcastResources: [] });
  return summary;
}
/** Search all published market sources with explicit subject filtering and one bounded page per call. */
export async function searchMarket(input: {
  keywords?: string;
  subject?: 'all' | 'resource' | 'collection';
  page?: number;
  apis?: MarketApis;
}) {
  const page = pageNumber(input.page),
    subject = input.subject ?? 'all';
  if (!['all', 'resource', 'collection'].includes(subject))
    throw new CliError('市场主体筛选无效', 'MARKET_SUBJECT_INVALID');
  const raw = await request(
    input.apis?.resourceList ?? ((params) => FServiceAPI.Resource.list(params)),
    {
      skip: (page - 1) * 50,
      limit: 50,
      status: 1,
      keywords: input.keywords ?? '',
      isLoadLatestVersionInfo: 1,
      isLoadPolicyInfo: 1,
      ...(subject === 'all' ? {} : { subjectType: subject === 'resource' ? 1 : 4 }),
    },
    'MARKET_LIST_INVALID',
  );
  const { rows, total } = pageData(raw, page, 'MARKET_LIST_INVALID');
  const data = rows.map(marketSummary);
  // 精确详情可看非公开来源；公共市场搜索必须排除8，即使平台误返回也不能展示。
  if (data.some((row) => row.status !== 1))
    throw new CliError('公共市场搜索返回了非公开资源，未输出列表', 'MARKET_RESOURCE_INVALID');
  if (
    new Set(data.map((row) => row.resourceId)).size !== data.length ||
    data.some((row) => subject !== 'all' && row.subjectType !== (subject === 'resource' ? 1 : 4))
  )
    throw new CliError('市场分页包含重复或错误主体', 'MARKET_LIST_INVALID');
  return { page, pageSize: 50 as const, total, hasPrevious: page > 1, hasNext: page * 50 < total, data };
}
/** Bind the returned detail to the exact requested ID or authorization name before it can be licensed. */
export async function showMarketResource(input: { source: string; apis?: MarketApis }): Promise<MarketResource> {
  const source = parseSource(input.source);
  const raw = await request(
    input.apis?.resourceInfo ?? ((params) => FServiceAPI.Resource.info(params as never)),
    {
      resourceIdOrName: source,
      isLoadLatestVersionInfo: 1,
      isLoadPolicyInfo: 1,
    },
    'MARKET_RESOURCE_INVALID',
  );
  const resource = parseMarketResource(raw);
  if (source.includes('/') ? resource.resourceName !== source : resource.resourceId !== source)
    throw new CliError('市场详情与精确来源不一致', 'MARKET_SOURCE_MISMATCH');
  return resource;
}
/** List immutable single-resource versions; author collections retain the Console compatibility version 1.0.0. */
export async function marketVersions(input: { resource: MarketResource; apis?: MarketApis }): Promise<string[]> {
  if (input.resource.subjectType === 4) return ['1.0.0'];
  const raw = await request(
    input.apis?.resourceVersions ?? ((params) => FServiceAPI.Resource.getVersionListByResourceID(params as never)),
    { resourceId: input.resource.resourceId },
    'MARKET_VERSIONS_INVALID',
  );
  if (
    !Array.isArray(raw) ||
    !raw.length ||
    raw.some(
      (row) =>
        !object(row) ||
        row.resourceId !== input.resource.resourceId ||
        typeof row.version !== 'string' ||
        semver.valid(row.version) !== row.version,
    )
  )
    throw new CliError('已发行版本列表不可信', 'MARKET_VERSIONS_INVALID');
  const versions = raw.map((row) => (row as { version: string }).version);
  if (new Set(versions).size !== versions.length) throw new CliError('已发行版本重复', 'MARKET_VERSIONS_INVALID');
  return versions.sort(semver.rcompare);
}

/** Read the published version list for exhibit version selection. */
import semver from 'semver';
import { CliError } from '../../core/errors';
import { platformResponseMessage } from '../../core/platformError';
import { classifyApiResponse } from '../../platform/api';
import { throwPlatformReadError } from '../../platform/readRequest';

type VersionRead = (params: Record<string, unknown>) => Promise<unknown>;
type VersionInput = {
  resourceId: string;
  subjectType?: 1 | 4;
  latestVersion?: string;
  read: VersionRead;
  invalidCode?: string;
};

/** 依赖调用显式传已核来源类型；合集须完整证明唯一1.0.0，旧展品目录查询默认保留普通资源规则。 */
export async function readExhibitSourceVersions(input: VersionInput): Promise<string[]> {
  const invalid = () =>
    new CliError('无法确认目标的完整已发行版本列表', input.invalidCode ?? 'EXHIBIT_VERSIONS_INVALID');
  if (input.subjectType !== undefined && input.subjectType !== 1 && input.subjectType !== 4) throw invalid();
  let response: unknown;
  try {
    response = await input.read({ resourceId: input.resourceId });
  } catch (error) {
    throwPlatformReadError(error, {
      code: input.invalidCode ?? 'EXHIBIT_VERSIONS_INVALID',
      message: invalid().message,
    });
  }
  if (
    !response ||
    typeof response !== 'object' ||
    Array.isArray(response) ||
    classifyApiResponse(response).kind !== 'success' ||
    !('data' in response) ||
    !Array.isArray(response.data) ||
    response.data.length === 0
  )
    throw new CliError(
      platformResponseMessage(response) ?? invalid().message,
      input.invalidCode ?? 'EXHIBIT_VERSIONS_INVALID',
    );
  const versions: string[] = [];
  const seen = new Set<string>();
  for (const row of response.data) {
    if (
      !row ||
      typeof row !== 'object' ||
      Array.isArray(row) ||
      row.resourceId !== input.resourceId ||
      typeof row.version !== 'string' ||
      !semver.valid(row.version) ||
      seen.has(row.version)
    )
      throw invalid();
    seen.add(row.version);
    versions.push(row.version);
  }
  if (input.latestVersion !== undefined && (!semver.valid(input.latestVersion) || !seen.has(input.latestVersion)))
    throw invalid();
  if (input.subjectType === 4 && (input.latestVersion !== '1.0.0' || versions.length !== 1 || versions[0] !== '1.0.0'))
    throw invalid();
  return versions.sort(semver.rcompare);
}

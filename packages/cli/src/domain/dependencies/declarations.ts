/** 依赖声明的纯DTO边界：保留显式范围，不查询平台，也不补出缺失的授权范围。 */
import semver from 'semver';
import { CliError } from '../../core/errors';
import { isContractId } from '../authorization/contracts/facts';

export type DependencyDeclaration = { resourceId: string; versionRange: string };

/** 来源ID须由调用方核实；整批合法才返回新投影，不能过滤坏行或把缺列表/范围变为空或星号。 */
export function parseDependencyDeclarations(
  value: unknown,
  resourceId: string,
  codes: { invalid?: string; range?: string } = {},
): DependencyDeclaration[] {
  const invalid = () =>
    new CliError('依赖列表不完整、身份无效、重复或引用自身', codes.invalid ?? 'DEPENDENCY_DECLARATION_INVALID');
  if (!isContractId(resourceId) || !Array.isArray(value)) throw invalid();
  const seen = new Set<string>();
  return value.map((row: unknown) => {
    if (
      !row ||
      typeof row !== 'object' ||
      Array.isArray(row) ||
      !('resourceId' in row) ||
      !isContractId(row.resourceId) ||
      row.resourceId === resourceId ||
      seen.has(row.resourceId)
    )
      throw invalid();
    if (
      !('versionRange' in row) ||
      typeof row.versionRange !== 'string' ||
      !row.versionRange.trim() ||
      !semver.validRange(row.versionRange)
    )
      throw new CliError('依赖版本范围缺失或无效', codes.range ?? codes.invalid ?? 'DEPENDENCY_RANGE_INVALID');
    seen.add(row.resourceId);
    return { resourceId: row.resourceId, versionRange: row.versionRange };
  });
}

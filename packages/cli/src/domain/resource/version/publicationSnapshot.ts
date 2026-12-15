/** 已发行读DTO只投影本次写字段；额外读字段不能补造缺失的写入证明。 */
import { versionPublicationPayloadSchema, type VersionPublication } from '../../../local/versionPublicationSchema';

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const fields = (value: unknown, keys: readonly string[]) => {
  if (!record(value)) return value;
  return Object.fromEntries(keys.filter((key) => value[key] !== undefined).map((key) => [key, value[key]]));
};

/** 正式读DTO以systemPropertyDescriptors为准；缺项/坏集合不能默认空，也不能转用另一个字段掩盖。 */
function inputAttrsFromReadDto(version: Record<string, unknown>): unknown {
  if (!Array.isArray(version.systemPropertyDescriptors)) return undefined;
  const result: Array<{ key: string; value: string }> = [];
  const keys = new Set<string>();
  for (const row of version.systemPropertyDescriptors) {
    if (
      !record(row) ||
      typeof row.key !== 'string' ||
      !row.key ||
      keys.has(row.key) ||
      ![1, 2, '1', '2'].includes(row.insertMode as string | number)
    )
      return undefined;
    keys.add(row.key);
    if (Number(row.insertMode) === 2) {
      if (
        !Object.hasOwn(row, 'valueDisplay') ||
        row.valueDisplay === undefined ||
        (row.valueDisplay !== null && !['string', 'number', 'boolean'].includes(typeof row.valueDisplay))
      )
        return undefined;
      result.push({ key: row.key, value: String(row.valueDisplay ?? '') });
    }
  }
  return result;
}

/** 历史版本自己明确给基础上抛时可核验；缺字段只能用仍为latest的同版资源详情补证。 */
export function matchesVersionPublication(
  publication: VersionPublication,
  version: Record<string, unknown>,
  resource: Record<string, unknown>,
): boolean {
  const expected = publication.expectedPayload;
  const baseUpcastResources = Object.hasOwn(version, 'baseUpcastResources')
    ? version.baseUpcastResources
    : resource.latestVersion === expected.version
      ? resource.baseUpcastResources
      : undefined;
  const projection = {
    resourceId: version.resourceId,
    version: version.version,
    fileSha1: version.fileSha1,
    filename: version.filename,
    description: version.description,
    inputAttrs: inputAttrsFromReadDto(version),
    customPropertyDescriptors: Array.isArray(version.customPropertyDescriptors)
      ? version.customPropertyDescriptors.map((item) =>
          fields(item, ['key', 'name', 'defaultValue', 'type', 'remark', 'candidateItems']),
        )
      : version.customPropertyDescriptors,
    dependencies: Array.isArray(version.dependencies)
      ? version.dependencies.map((item) => fields(item, ['resourceId', 'versionRange']))
      : version.dependencies,
    baseUpcastResources: Array.isArray(baseUpcastResources)
      ? baseUpcastResources.map((item) => fields(item, ['resourceId']))
      : baseUpcastResources,
    authExcludedItems: Array.isArray(version.authExcludedItems)
      ? version.authExcludedItems.map((item) => fields(item, ['resourceId', 'excludedType', 'excludedValue']))
      : version.authExcludedItems,
  };
  const parsed = versionPublicationPayloadSchema.safeParse(projection);
  return parsed.success && JSON.stringify(parsed.data) === JSON.stringify(expected);
}

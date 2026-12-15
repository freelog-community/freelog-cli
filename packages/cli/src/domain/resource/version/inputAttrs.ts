/** 普通资源版本稿的系统附加输入继承与对账；共享规则由resourceProperties提供，本模块不写稿。 */
import { CliError } from '../../../core/errors';
import { assertSystemAttributeValue, type SystemAttribute } from '../../resourceProperties/systemAttributes';

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 更新版本的请求字段不是读取 DTO；唯一事实是线上 systemPropertyDescriptors.valueDisplay。 */
export function restoreVersionInputAttrs(info: unknown): Array<Record<string, unknown>> {
  if (!record(info) || !Array.isArray(info.systemPropertyDescriptors)) return [];
  return info.systemPropertyDescriptors.flatMap((item): Array<Record<string, unknown>> => {
    if (!record(item) || Number(item.insertMode) !== 2 || typeof item.key !== 'string' || !item.key) return [];
    return [{ key: item.key, value: String(item.valueDisplay ?? '') }];
  });
}

/** 当前用户输入优先；失效值进入待复核，旧孤儿只有在完整规则再次通过后才恢复。 */
export function reconcileInputAttrs(input: {
  inputAttrs?: Array<Record<string, unknown>>;
  orphanedInputAttrs?: Array<Record<string, unknown>>;
  attributes: readonly SystemAttribute[];
}): { inputAttrs: Array<Record<string, unknown>>; orphanedInputAttrs: Array<Record<string, unknown>> } {
  const attributes = new Map(input.attributes.map((attribute) => [attribute.key, attribute]));
  const current = input.inputAttrs ?? [];
  const currentKeys = new Set(current.map((item) => item.key));
  const candidates = [...current, ...(input.orphanedInputAttrs ?? []).filter((item) => !currentKeys.has(item.key))];
  const result = {
    inputAttrs: [] as Array<Record<string, unknown>>,
    orphanedInputAttrs: [] as Array<Record<string, unknown>>,
  };
  for (const item of candidates) {
    const attribute = typeof item.key === 'string' ? attributes.get(item.key) : undefined;
    if (!attribute) {
      result.orphanedInputAttrs.push(item);
      continue;
    }
    try {
      assertSystemAttributeValue(attribute, item.value as string);
      result.inputAttrs.push(item);
    } catch (error) {
      if (!(error instanceof CliError) || !['ATTR_SYSTEM_VALUE', 'ATTR_SYSTEM_READONLY'].includes(error.code ?? ''))
        throw error;
      result.orphanedInputAttrs.push(item);
    }
  }
  return result;
}

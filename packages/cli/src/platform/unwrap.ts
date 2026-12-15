/**
 * 平台响应必须通过数值成功信封校验，再解包取形状；裸对象和失败data不得绕过。
 * 这里不校验业务字段，业务判断仍留在各domain，注入测试须使用实际接口信封。
 */

import { CliError } from '../core/errors';
import { platformResponseMessage } from '../core/platformError';
import { classifyApiResponse } from './api';

/** 身份及恢复等敏感入口显式启用；失败信封中的 data 不能证明请求成功。 */
export function assertSuccessfulResponse(result: unknown, code: string, message: string): void {
  if (result === null || typeof result !== 'object' || Array.isArray(result)) throw new CliError(message, code);
  if (classifyApiResponse(result).kind !== 'success' || !Object.hasOwn(result, 'data'))
    throw new CliError(platformResponseMessage(result) ?? message, code);
}

/** 成功信封只取data；空/坏data不回退顶层。业务字段仍由各domain校验。 */
export function unwrapData(result: unknown): Record<string, unknown> {
  assertSuccessfulResponse(result, 'PLATFORM_RESPONSE_INVALID', '平台响应失败或格式无效，无法确认请求结果');
  const envelope = result as Record<string, unknown>;
  const data = envelope.data;
  return data !== null && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
}

/** 同 unwrapData，但 data 可能是列表时取第一项（filesListInfo 等批量接口）。 */
export function unwrapFirst(result: unknown): Record<string, unknown> {
  assertSuccessfulResponse(result, 'PLATFORM_RESPONSE_INVALID', '平台响应失败或格式无效，无法确认请求结果');
  const envelope = result as { data?: unknown };
  const data = envelope.data;
  if (Array.isArray(data)) {
    return (data[0] as Record<string, unknown>) ?? {};
  }
  return (data ?? {}) as Record<string, unknown>;
}

/** 信封 → data（列表）。不是列表时兜底常见字段名，再不行给空数组。 */
export function unwrapList<T = Record<string, unknown>>(
  result: unknown,
  fields: readonly string[] = ['dataList', 'list'],
): T[] {
  assertSuccessfulResponse(result, 'PLATFORM_RESPONSE_INVALID', '平台响应失败或格式无效，无法确认请求结果');
  const envelope = result as { data?: unknown };
  const data = envelope.data;
  if (Array.isArray(data)) {
    return data as T[];
  }
  if (data && typeof data === 'object') {
    for (const field of fields) {
      const list = (data as Record<string, unknown>)[field];
      if (Array.isArray(list)) {
        return list as T[];
      }
    }
  }
  return [];
}

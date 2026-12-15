/** 纯页码输入解析：保留既有50条偏移上限和错误码，不调用平台或读取本地状态。 */
import { CliError } from './errors';

export const PAGE_OPTION_DESCRIPTION = '页码，从1开始，每页50条，重复指定时取最后一个值';

/** Bound pagination arithmetic before constructing the fixed 50-row platform request. */
export function pageNumber(raw: unknown = 1): number {
  const value = typeof raw === 'string' && /^[1-9]\d*$/u.test(raw) ? Number(raw) : raw;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || !Number.isSafeInteger((value - 1) * 50))
    throw new CliError('页码须为正整数', 'NODE_PAGE_INVALID');
  return value;
}

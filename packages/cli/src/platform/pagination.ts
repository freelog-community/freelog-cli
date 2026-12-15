/** 完整50条分页的共同校验；沿用既有错误码，分页成立不代表每行业务身份已通过。 */
import { CliError } from '../core/errors';
import { object } from './response';

/** 校验页形状；顺序读取由调用方核对跨页总量，显式选页才会报用户页码超范围。 */
export function pageData(
  raw: unknown,
  page: number,
  code: string,
  options?: { sequential: true },
): { rows: unknown[]; total: number } {
  if (
    !object(raw) ||
    !Array.isArray(raw.dataList) ||
    !Number.isSafeInteger(raw.totalItem) ||
    Number(raw.totalItem) < 0 ||
    raw.dataList.length !== Math.min(50, Math.max(0, Number(raw.totalItem) - (page - 1) * 50))
  )
    throw new CliError('分页结果不完整，已停止而不猜测下一页', code);
  if (!options?.sequential && page > 1 && (page - 1) * 50 >= Number(raw.totalItem))
    throw new CliError('页码超出当前列表范围', 'NODE_PAGE_INVALID');
  return { rows: raw.dataList, total: Number(raw.totalItem) };
}

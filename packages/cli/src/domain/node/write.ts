/**
 * 节点写入的“明确拒绝”分类器；仅提供证据投影，不记录日志、不决定恢复或自动重试。
 * 返回的业务失败信封与catch到的异常必须区分来源：任意Error即使有ret/errCode也不可信。
 * 把传输未知误标rejected会让恢复清记录后重复写，因此异常只接受SDK受控ApiResponseError。
 */
import { ApiResponseError, classifyApiResponse } from '../../platform/api';

/** response读取严格数值失败信封；error仅接受SDK受控拒绝，undefined表示尚无明确拒绝证据。 */
export function nodeWriteRejection(
  value: unknown,
  source: 'response' | 'error',
): { ret: number; errCode: number } | undefined {
  if (source === 'error') return value instanceof ApiResponseError ? value.rejection : undefined;
  const classification = classifyApiResponse(value);
  if (classification.kind === 'rejected') return { ret: classification.ret, errCode: classification.errCode };
  return undefined;
}

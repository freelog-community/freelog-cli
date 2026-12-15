/** 业务信封的纯分类；不取data、不重试，也不推断整个操作的副作用。 */
export type ApiResponseClassification =
  { kind: 'success' } | { kind: 'rejected'; ret: number; errCode: number } | { kind: 'invalid' };

/** 只读自有数据字段，不执行响应上的getter。 */
export function responseField(value: unknown, key: string): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return Object.getOwnPropertyDescriptor(value, key)?.value;
}

/** 支持SDK既有大小写业务码；缺失、类型错误或别名冲突不得被解包成成功。 */
export function classifyApiResponse(value: unknown): ApiResponseClassification {
  try {
    const ret = responseField(value, 'ret');
    const upper = responseField(value, 'errCode');
    const lower = responseField(value, 'errcode');
    const hasUpper = Object.getOwnPropertyDescriptor(value, 'errCode') !== undefined;
    const hasLower = Object.getOwnPropertyDescriptor(value, 'errcode') !== undefined;
    const errCode = hasUpper ? upper : lower;
    if (
      !Number.isSafeInteger(ret) ||
      !Number.isSafeInteger(errCode) ||
      (hasUpper && !Number.isSafeInteger(upper)) ||
      (hasLower && !Number.isSafeInteger(lower)) ||
      (hasUpper && hasLower && upper !== lower)
    )
      return { kind: 'invalid' };
    if (ret !== 0 || errCode !== 0) return { kind: 'rejected', ret: ret as number, errCode: errCode as number };
    // 这里只判断状态。读取必须有data；某些写接口只有0码ACK，其业务仍须完整读回。
    return { kind: 'success' };
  } catch {
    return { kind: 'invalid' };
  }
}

/** 严格数值成功信封及安全读取能力；各业务传入自己的错误码，本模块不裁决归属或授权。 */
import { CliError } from '../core/errors';
import { platformErrorDescription, platformResponseMessage } from '../core/platformError';
import { classifyApiResponse } from './api';

export type PlatformRead = (params: Record<string, unknown>) => Promise<unknown>;

/** Reject arrays and null before reading fields from an untrusted platform DTO. */
export function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Require both numeric success markers instead of trusting data carried by a failed envelope. */
export function responseData(value: unknown, code: string): unknown {
  if (!object(value) || classifyApiResponse(value).kind !== 'success' || !Object.hasOwn(value, 'data'))
    throw new CliError(platformResponseMessage(value) ?? '平台没有返回可信的成功结果', code);
  return value.data;
}

/** Sanitize transport errors while preserving controlled read errors for the calling business. */
export async function request(read: PlatformRead, params: Record<string, unknown>, code: string): Promise<unknown> {
  try {
    return responseData(await read(params), code);
  } catch (error) {
    if (error instanceof CliError) throw error;
    const description = platformErrorDescription(error);
    if (description) throw new CliError(description.message, description.code);
    throw new CliError('平台请求失败，未继续操作', code);
  }
}

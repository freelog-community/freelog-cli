/** 只读请求的错误上下文：不重试、不改SDK返回值；写后调用者仍须保留原未知/核验结果语义。 */
import { apiFailureDetails } from './api';
import { CliError } from '../core/errors';
import { platformErrorDescription, platformFailureMessage, type ErrorDescription } from '../core/platformError';
import type { PlatformRead } from './response';

/** 领域读取catch共用出口；只改提示与分类，不清理本地状态或重发请求。 */
export function throwPlatformReadError(error: unknown, fallback: ErrorDescription, notFound?: ErrorDescription): never {
  if (error instanceof CliError) throw error;
  const failure = apiFailureDetails(error);
  if (notFound && failure?.kind === 'http' && failure.status === 404)
    throw new CliError(platformFailureMessage(error, notFound.message), notFound.code);
  if (failure?.kind === 'network') throw new CliError(fallback.message, fallback.code);
  const description = platformErrorDescription(error);
  if (description) throw new CliError(description.message, description.code);
  throw new CliError(fallback.message, fallback.code);
}

/** notFound由真正的目标读取调用方声明；默认HTTP404不得猜成某一种业务对象不存在。 */
export async function readPlatformResult(
  read: PlatformRead,
  params: Record<string, unknown>,
  notFound?: ErrorDescription,
): Promise<unknown> {
  try {
    return await read(params);
  } catch (error) {
    throwPlatformReadError(error, { message: '读取平台信息失败或超时', code: 'PLATFORM_READ_FAILED' }, notFound);
  }
}

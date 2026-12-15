/** 写信封核验保留SDK明确拒绝来源；不推测远端业务已完成，也不改变调用者恢复协议。 */
import { CliError } from '../core/errors';
import { ApiResponseError, classifyApiResponse } from './api';
import { object, type PlatformRead } from './response';

/** Preserve the SDK's authenticated rejection provenance for journal transitions. */
export async function verifiedWriteRequest(api: PlatformRead, body: Record<string, unknown>): Promise<unknown> {
  const raw = await api(body);
  const response = classifyApiResponse(raw);
  if (response.kind === 'rejected') throw new ApiResponseError('平台明确拒绝展品写入', raw, response.errCode);
  if (!object(raw) || response.kind !== 'success' || !Object.hasOwn(raw, 'data'))
    throw new CliError('展品写入未返回可信成功结果', 'EXHIBIT_WRITE_UNKNOWN');
  return raw.data;
}

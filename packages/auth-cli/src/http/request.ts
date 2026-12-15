/** 统一平台传输：复用宿主SDK配置，逐请求截止和取消，不承载签入业务或重试。 */
import { FUtil } from '@freelog-cli/tools-lib2/node';
import { AuthCommandError } from '../module/error.js';

export type RequestControls = { timeout?: number; signal?: AbortSignal };

/** 即使adapter忽略取消，迟到结果也不能恢复已超时的调用方；真实SDK错误保持原实例。 */
export async function platformRequest(config: Parameters<typeof FUtil.Request>[0]): Promise<unknown> {
  const timeout = config.timeout ?? 15000;
  if (!Number.isFinite(timeout) || timeout <= 0)
    throw new AuthCommandError('请求期限无效', 'AUTH_REQUEST_INVALID', { category: 'input' });
  const controller = new AbortController();
  const signal = config.signal ? AbortSignal.any([controller.signal, config.signal as AbortSignal]) : controller.signal;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  try {
    const expired = new Promise<never>((_resolve, reject) => {
      abort = () => reject(new AuthCommandError('平台请求已取消', 'CANCELLED', { category: 'cancelled' }));
      if (signal.aborted) {
        abort();
        return;
      }
      signal.addEventListener('abort', abort, { once: true });
      timer = setTimeout(() => {
        reject(new AuthCommandError('平台请求超时', 'AUTH_REQUEST_TIMEOUT', { category: 'other' }));
        controller.abort();
      }, timeout);
    });
    if (signal.aborted) return await expired;
    return await Promise.race([expired, FUtil.Request({ ...config, timeout, signal })]);
  } finally {
    if (timer) clearTimeout(timer);
    if (abort) signal.removeEventListener('abort', abort);
  }
}

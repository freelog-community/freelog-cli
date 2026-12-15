/** SDK异常的只读投影：不改变异常或请求，仅提取调用方可安全分类的有限事实。 */
import axios from 'axios';
import { ApiResponseError } from './apiError';

export type ApiFailureDetails =
  | { kind: 'rejected'; ret: number; errCode: number; message?: string }
  | { kind: 'http'; status: number; message?: string }
  | { kind: 'network' };

function own(value: unknown, key: string): unknown {
  if (!value || typeof value !== 'object') return undefined;
  return Object.getOwnPropertyDescriptor(value, key)?.value;
}

/** 只投影状态与候选msg，不暴露完整异常、请求头或响应正文；展示端仍须检查消息安全。 */
export function apiFailureDetails(error: unknown): ApiFailureDetails | undefined {
  try {
    if (error instanceof ApiResponseError && error.rejection) {
      const message = own(error.result, 'msg');
      return { kind: 'rejected', ...error.rejection, ...(typeof message === 'string' ? { message } : {}) };
    }
    if (!axios.isAxiosError(error)) return undefined;
    const status = own(own(error, 'response'), 'status');
    if (typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599) {
      const message = own(own(own(error, 'response'), 'data'), 'msg');
      return { kind: 'http', status, ...(typeof message === 'string' ? { message } : {}) };
    }
    const code = own(error, 'code');
    if (
      typeof code === 'string' &&
      ['ECONNABORTED', 'ETIMEDOUT', 'ERR_NETWORK', 'ENOTFOUND', 'ECONNRESET', 'EAI_AGAIN', 'ECONNREFUSED'].includes(
        code,
      )
    )
      return { kind: 'network' };
  } catch {
    // Proxy/getter等未知异常不提供任何可展示事实，交给原有未知出口。
  }
  return undefined;
}

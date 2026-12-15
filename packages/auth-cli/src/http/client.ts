/** 内部表单调试的独立传输；正式命令经http/request复用宿主SDK，不使用此客户端。 */
import { AuthCliError } from '../errors.js';
import type { AuthEnv } from '../types.js';
import { resolveApiBaseUrl } from './env.js';

export interface FreelogEnvelope<T> {
  ret?: number;
  errCode?: number;
  data?: T;
}

export interface HttpClient {
  get<T>(path: string, query?: Record<string, string | number | undefined>): Promise<T>;
  post<T>(path: string, body: unknown): Promise<T>;
}

export interface CreateHttpClientOptions {
  token: string;
  env: AuthEnv;
  cookie?: string;
  fetchImpl?: typeof fetch;
}

/** 已含scheme的token保持原值，避免重复Bearer。仅用于构造请求头，不写入错误。 */
export function authorizationHeader(token: string): string {
  const value = token.trim();
  if (!value || /^\S+\s+\S+/u.test(value)) return value;
  return `Bearer ${value}`;
}

function buildQuery(query?: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  return params.size ? `?${params}` : '';
}

/** 只信明确成功信封；任一码非零或缺失data都不能把失败数据当成功。 */
function unwrap<T>(payload: unknown, path: string): T {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload))
    throw new AuthCliError('接口信封无效', 'API_ERROR', { path });
  const envelope = payload as FreelogEnvelope<T>;
  const codes = [envelope.ret, envelope.errCode].filter((code) => code !== undefined);
  if (!codes.length || codes.some((code) => !Number.isInteger(code) || code !== 0))
    throw new AuthCliError('平台未明确接受请求', 'API_ERROR', {
      path,
      ...(Number.isInteger(envelope.ret) ? { ret: envelope.ret } : {}),
      ...(Number.isInteger(envelope.errCode) ? { errCode: envelope.errCode } : {}),
    });
  if (!Object.hasOwn(envelope, 'data')) throw new AuthCliError('接口缺少data', 'API_ERROR', { path });
  return envelope.data as T;
}

/** 单次请求，15秒截止；从不重试POST，不把cause/payload/认证响应投影到错误。 */
export function createHttpClient(options: CreateHttpClientOptions): HttpClient {
  if (!options.token.trim()) throw new AuthCliError('token不能为空', 'INVALID_INIT');
  const baseUrl = resolveApiBaseUrl(options.env);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json;charset=utf-8',
    Authorization: authorizationHeader(options.token),
    ...(options.cookie?.trim() ? { Cookie: options.cookie.trim() } : {}),
  };

  async function request<T>(
    method: string,
    path: string,
    body?: unknown,
    query?: Record<string, string | number | undefined>,
  ): Promise<T> {
    if (!path.startsWith('/v2/') || path.startsWith('//') || path.includes('?') || path.includes('#'))
      throw new AuthCliError('接口路径无效', 'INVALID_SCENE_PARAMS');
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        (async () => {
          let response: Response;
          try {
            response = await fetchImpl(`${baseUrl}${path}${buildQuery(query)}`, {
              method,
              headers,
              signal: controller.signal,
              body: body === undefined ? undefined : JSON.stringify(body),
            });
          } catch {
            throw new AuthCliError('网络请求失败；如已发送创建，请先核验', 'HTTP_ERROR', {
              path,
              method,
              phase: 'transport',
            });
          }
          if (!response.ok)
            throw new AuthCliError('接口HTTP响应失败；如已发送创建，请先核验', 'HTTP_ERROR', {
              path,
              method,
              status: response.status,
              phase: 'http-status',
            });
          let payload: unknown;
          try {
            payload = await response.json();
          } catch {
            throw new AuthCliError('接口响应不是JSON；如已发送创建，请先核验', 'HTTP_ERROR', {
              path,
              method,
              phase: 'parse',
            });
          }
          return unwrap<T>(payload, path);
        })(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(
              new AuthCliError('请求超时；如已发送创建，请先核验', 'HTTP_ERROR', { path, method, phase: 'timeout' }),
            );
          }, 15000);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  return {
    get: (path, query) => request('GET', path, undefined, query),
    post: (path, body) => request('POST', path, body),
  };
}

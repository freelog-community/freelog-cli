/**
 * 真人验证码登录的短期Node会话（仅Node入口导出）：复用账号查询及验证码接口，不借用全局SDK身份。
 * Cookie仅随本实例存活，origin和环境在创建时固定；结束/超时后晚响应不得复活会话。
 * 这里负责HTTP及响应体期限，不解析业务成功或写任何凭据；由CLI账号用例决定是否保存。
 */
import FUtil from './utils';
import * as Captcha from './service-API/captcha';
import { loginByCode, userDetails } from './service-API/user';
import type { LoginRequest } from './service-API/loginRequest';

export interface CodeLoginSession {
  lookupUser(params: { username?: string; mobile?: string; email?: string }): Promise<unknown>;
  getImageCaptcha(): Promise<string>;
  verifyImageCaptcha(captchaInput: string): Promise<unknown>;
  sendCode(loginName: string, captchaInput: string): Promise<unknown>;
  login(loginName: string, loginCode: string): Promise<{ envelope: unknown; cookie?: string }>;
  close(): void;
}

/** 只携带受控分类，不保存原始HTTP异常、地址、验证码或响应。 */
export class CodeLoginSessionError extends Error {
  constructor(readonly code: 'LOGIN_TIMEOUT' | 'LOGIN_SESSION_CLOSED' | 'LOGIN_CODE_REQUEST_FAILED') {
    super(code);
    this.name = 'CodeLoginSessionError';
  }
}

/** 每个命令创建独立会话；调用者必须finally close，不导出请求端口或Cookie容器。 */
export function createCodeLoginSession(options: { timeoutMs?: number } = {}): CodeLoginSession {
  const base = new URL(FUtil.Format.completeUrlByDomain('api'));
  if (base.protocol !== 'https:') throw new CodeLoginSessionError('LOGIN_CODE_REQUEST_FAILED');
  const timeoutMs = options.timeoutMs ?? 15_000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000)
    throw new CodeLoginSessionError('LOGIN_CODE_REQUEST_FAILED');
  let closed = false;
  const cookies = new Map<string, string>();
  const active = new Set<AbortController>();
  const cookieHeader = (): string | undefined => [...cookies.values()].join('; ') || undefined;
  const close = (): void => {
    closed = true;
    cookies.clear();
    for (const controller of active) controller.abort();
    active.clear();
  };

  async function request(config: Parameters<LoginRequest>[0], responseCookies = cookies): Promise<unknown> {
    if (closed) throw new CodeLoginSessionError('LOGIN_SESSION_CLOSED');
    const url = new URL(config.url ?? '', base);
    if (url.origin !== base.origin || !['GET', 'POST'].includes(config.method ?? ''))
      throw new CodeLoginSessionError('LOGIN_CODE_REQUEST_FAILED');
    for (const [key, value] of Object.entries(config.params ?? {})) url.searchParams.set(key, String(value));
    const controller = new AbortController();
    active.add(controller);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let expired = false;
    const operation = async (): Promise<unknown> => {
      const cookie = cookieHeader();
      const response = await fetch(url.href, {
        method: config.method,
        headers: {
          ...(config.method === 'POST' ? { 'content-type': 'application/json' } : {}),
          ...(cookie ? { cookie } : {}),
        },
        ...(config.data !== undefined ? { body: JSON.stringify(config.data) } : {}),
        redirect: 'error',
        signal: controller.signal,
      });
      if (response.status !== 200 && response.status !== 201)
        throw new CodeLoginSessionError('LOGIN_CODE_REQUEST_FAILED');
      // 先完整读取，超时/取消时连Set-Cookie也不接纳；Response不是登录成功依据。
      const result: unknown = config.responseType === 'text' ? await response.text() : await response.json();
      if (closed || expired || controller.signal.aborted)
        throw new CodeLoginSessionError(expired ? 'LOGIN_TIMEOUT' : 'LOGIN_SESSION_CLOSED');
      for (const item of response.headers.getSetCookie()) {
        const pair = item.split(';', 1)[0]?.trim();
        const separator = pair?.indexOf('=') ?? -1;
        if (!pair || separator < 1) continue;
        const name = pair.slice(0, separator);
        // 短期同源Cookie，不解密值；服务端明确失效的Cookie不再带到下一步。
        if (/;\s*max-age\s*=\s*0\s*(?:;|$)/i.test(item) || pair.slice(separator + 1) === '') {
          responseCookies.delete(name);
        } else {
          responseCookies.set(name, pair);
        }
      }
      return result;
    };
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        expired = true;
        controller.abort();
        close();
        reject(new CodeLoginSessionError('LOGIN_TIMEOUT'));
      }, timeoutMs);
    });
    const cancellation = new Promise<never>((_, reject) => {
      controller.signal.addEventListener(
        'abort',
        () => reject(new CodeLoginSessionError(expired ? 'LOGIN_TIMEOUT' : 'LOGIN_SESSION_CLOSED')),
        { once: true },
      );
    });
    try {
      return await Promise.race([operation(), deadline, cancellation]);
    } catch (error) {
      if (error instanceof CodeLoginSessionError) throw error;
      throw new CodeLoginSessionError('LOGIN_CODE_REQUEST_FAILED');
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      active.delete(controller);
    }
  }
  const transport = { request: (config: Parameters<LoginRequest>[0]) => request(config) };
  return {
    lookupUser: (params) => userDetails(params, transport),
    getImageCaptcha: async () => {
      const svg = await Captcha.getImageCaptcha({ captchaKey: 'login', width: 200, height: 76 }, transport);
      if (typeof svg !== 'string' || svg.length > 1_048_576 || !/^\s*(?:<\?xml[^>]*>\s*)?<svg(?:\s|\/?>)/u.test(svg))
        throw new CodeLoginSessionError('LOGIN_CODE_REQUEST_FAILED');
      return svg;
    },
    verifyImageCaptcha: (captchaInput) => Captcha.verifyImageCaptcha({ captchaKey: 'login', captchaInput }, transport),
    sendCode: (loginName, captchaInput) =>
      Captcha.sendCodeWithImageCaptcha({ loginName, captchaInput, authCodeType: 'login' }, transport),
    login: async (loginName, loginCode) => {
      // 认证回执只属于本次提交，不能写回图形会话并被重输时继承。
      const responseCookies = new Map<string, string>();
      const envelope = await loginByCode(
        { loginName, loginCode, isRemember: 1 },
        {
          request: (config) => request(config, responseCookies),
        },
      );
      const cookie = [...responseCookies.entries()]
        .filter(([name]) => name.toLowerCase() !== 'captcha-login')
        .map(([, pair]) => pair)
        .join('; ');
      return { envelope, ...(cookie ? { cookie } : {}) };
    },
    close,
  };
}

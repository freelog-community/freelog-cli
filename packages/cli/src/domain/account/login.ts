/**
 * 登录用例：验证输入及有界平台响应后，委托local/auth.ts保存系统凭据和非秘密selector。
 * 正式路径使用tools-lib的环境URL能力，但由fetch保留Set-Cookie；不能误换成丢Cookie的JSON调用。
 * --global决定selector目标；已有目标拒绝覆盖，避免一次登录悄悄替换当前工程/全局账号。
 * 密码仅用于本次请求；token/Cookie只进入凭据存储及内存，失败响应/原始网络异常不对外输出。
 * 登录不会发行资源或迁移工程身份；后续用例由requireAuth.ts核当前凭据与请求环境相符。
 */

import { apiFailureDetails, FUtil } from '../../platform/api';
import { CliError } from '../../core/errors';
import { platformFailureMessage, safePlatformMessage } from '../../core/platformError';
import { readPasswordStdin } from '../../core/passwordInput';
import type { StoredAuth } from '../../local/auth';
import { getEnv, type FreelogEnv } from '../env';
import { passwordRejection } from './loginRejection';
import {
  assertLoginTargetAvailable,
  parseLoginCredentials,
  saveLoginCredentials,
  type LoginCredentials,
} from './loginCredentials';

/** 注入实现也必须返回平台成功信封ret=0、errCode/errcode=0；不接受仅有data的测试捷径。 */
export type LoginApi = (params: { loginName: string; password: string }) => Promise<unknown>;

export type LoginAccountInput = {
  cwd: string;
  loginName?: string;
  password?: string;
  passwordStdin?: boolean;
  yes?: boolean;
  global?: boolean;
  homeDir?: string;
  loginApi?: LoginApi;
  /** 仅供测试缩短等待；正式 CLI 固定使用 15 秒。 */
  timeoutMs?: number;
};

const LOGIN_TIMEOUT_MS = 15_000;

function loginFailed(): CliError {
  // 平台失败诊断也可能回显秘密，不能作为普通业务消息透传。
  return new CliError('登录失败：平台拒绝登录或未返回有效凭据', 'LOGIN_FAILED');
}

/**
 * dev 环境登录态在 Set-Cookie（authInfo + uid），响应体只有 tokenSn。
 * 测试注入的 loginApi 走同一信封形状，只是拿不到 Set-Cookie。
 */
async function loginWithInjectedApi(
  loginApi: LoginApi,
  loginName: string,
  password: string,
): Promise<LoginCredentials> {
  const result = await loginApi({ loginName, password });
  const rejection = passwordRejection(result);
  if (rejection) throw rejection;
  return parseLoginCredentials(result, { secrets: [password], redact: [loginName] });
}

async function loginWithPlatformApi(loginName: string, password: string, timeoutMs: number): Promise<LoginCredentials> {
  const url = `${FUtil.Format.completeUrlByDomain('api')}/v2/passport/login`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ loginName, password, isRemember: 1 }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  let envelope: unknown;
  try {
    envelope = await response.json();
  } catch {
    // i18n: cli.login.unparseable_response
    throw new CliError('登录失败：平台响应无法解析', 'LOGIN_FAILED');
  }
  const messageOptions = { secrets: [password], redact: [loginName] };
  // 非成功HTTP也可有明确业务原因，但其中的data永远不能当登录凭据。
  if (response.status !== 200 && response.status !== 201) {
    const body =
      envelope && typeof envelope === 'object' && !Array.isArray(envelope)
        ? (envelope as Record<string, unknown>)
        : undefined;
    const reason = safePlatformMessage(body?.msg, messageOptions);
    if (reason) throw new CliError(reason, 'LOGIN_FAILED');
    throw loginFailed();
  }
  const rejection = response.status === 200 ? passwordRejection(envelope) : undefined;
  if (rejection) throw rejection;
  const credentials = parseLoginCredentials(envelope, messageOptions);
  return {
    ...credentials,
    cookie: cookieHeaderFromSetCookie(response.headers),
  };
}

/** 所有登录来源共享时限；注入 API 不能取消时，也绝不能阻塞或写入半份选择器。 */
async function withLoginTimeout<T>(
  operation: () => Promise<T>,
  timeoutMs: number,
  messageOptions: { secrets: readonly string[]; redact: readonly string[] },
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new CliError('登录超时，请重试', 'LOGIN_TIMEOUT'));
    }, timeoutMs);
  });
  try {
    return await Promise.race([Promise.resolve().then(operation), timeout]);
  } catch (error) {
    if (error instanceof CliError) {
      throw error;
    }
    const name = (error as { name?: unknown })?.name;
    if (name === 'AbortError' || name === 'TimeoutError') {
      throw new CliError('登录超时，请重试', 'LOGIN_TIMEOUT');
    }
    throw new CliError(
      platformFailureMessage(error, '登录失败：网络请求失败', messageOptions),
      apiFailureDetails(error)?.kind === 'rejected' ? 'LOGIN_FAILED' : 'LOGIN_NETWORK_FAILED',
    );
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

/** dev 环境登录态在 Set-Cookie（authInfo + uid），响应体只有 tokenSn。 */
function cookieHeaderFromSetCookie(headers: Headers): string | undefined {
  const getSetCookie = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const values =
    typeof getSetCookie === 'function'
      ? getSetCookie.call(headers)
      : (headers.get('set-cookie') || '')
          .split(/,(?=\s*[^;,]+=)/)
          .map((item) => item.trim())
          .filter(Boolean);
  const pairs = values.map((item) => item.split(';')[0]?.trim()).filter((item): item is string => Boolean(item));
  return pairs.length ? pairs.join('; ') : undefined;
}

function readLoginName(input: LoginAccountInput): string {
  const loginName = input.loginName?.trim();
  if (!loginName) {
    // i18n: cli.login.name_required
    throw new CliError('请提供 --login-name', 'LOGIN_NAME_REQUIRED');
  }
  return loginName;
}

async function readPassword(input: LoginAccountInput): Promise<string> {
  if (input.passwordStdin) {
    if (!input.yes) {
      // i18n: cli.login.password_stdin_requires_yes
      throw new CliError('--password-stdin 必须同时使用 --yes', 'LOGIN_PASSWORD_STDIN');
    }
    const password = await readPasswordStdin();
    if (password) {
      return password;
    }
    // i18n: cli.login.password_required
    throw new CliError('请提供密码', 'LOGIN_PASSWORD_REQUIRED');
  }
  if (input.password) {
    return input.password;
  }
  // i18n: cli.login.password_required
  throw new CliError('请提供密码', 'LOGIN_PASSWORD_REQUIRED');
}

/** 登录后先保存系统凭据，再写 selector；密码只走内存或 --password-stdin。 */
export async function loginAccount(input: LoginAccountInput): Promise<StoredAuth> {
  const env: FreelogEnv = getEnv();
  const loginName = readLoginName(input);

  assertLoginTargetAvailable(input);

  let password = await readPassword(input);
  const timeoutMs = input.timeoutMs ?? LOGIN_TIMEOUT_MS;
  let credentials: LoginCredentials;
  try {
    credentials = await withLoginTimeout(
      () =>
        input.loginApi
          ? loginWithInjectedApi(input.loginApi, loginName, password)
          : loginWithPlatformApi(loginName, password, timeoutMs),
      timeoutMs,
      { secrets: [password], redact: [loginName] },
    );
  } finally {
    password = '';
  }

  return saveLoginCredentials(input, credentials, env);
}

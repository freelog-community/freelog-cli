/**
 * 验证码登录编排：同一临时Cookie会话先核账号、图形校验，再发码、认证并保存。
 * 命令层装配真人问答；SDK拥有有界匿名传输；只有最终完整凭据才能进入系统库。
 * 每次命令只发送一次验证码。明确被拒绝时由用户更正输入，不自动提交或改变本地登录态。
 */
import { CliError } from '../../core/errors';
import type { StoredAuth } from '../../local/auth';
import type { CodeLoginInteraction } from '../../ports/accountLogin';
import { classifyApiResponse, createCodeLoginSession, type CodeLoginSession } from '../../platform/api';
import { platformFailureMessage } from '../../core/platformError';
import { codeLoginRejectionMessage } from './codeLoginMessages';
import { verifyCodeLoginName } from './codeLoginName';
import { isRejectedImageCaptcha, isRejectedLoginCode, MAX_LOGIN_ATTEMPTS } from './loginRejection';
import { getEnv, type FreelogEnv } from '../env';
import {
  assertLoginTargetAvailable,
  parseLoginCredentials,
  saveLoginCredentials,
  type LoginTarget,
} from './loginCredentials';

export type LoginByCodeAccountInput = LoginTarget & {
  loginName: string;
  /** 只有登录名来自终端问答时才能重问。显式参数只检查一次。 */
  readLoginNameAgain?: () => Promise<string>;
  interaction: CodeLoginInteraction;
  /** 仅用于隔离测试，不改变生产的匿名SDK会话。 */
  sessionFactory?: () => CodeLoginSession;
};

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function successfulEnvelope(value: unknown): Record<string, unknown> | undefined {
  const body = record(value);
  return classifyApiResponse(body).kind === 'success' ? body : undefined;
}

/** 只识别SDK已约定的错误码，未知HTTP异常可能含验证码和Cookie，绝不读取其message。 */
async function request<T>(
  operation: () => Promise<T>,
  messageOptions?: { secrets?: readonly string[]; redact?: readonly string[] },
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    const code = record(error)?.code;
    if (code === 'LOGIN_TIMEOUT') throw new CliError('验证码登录请求超时，请稍后重新执行登录', 'LOGIN_TIMEOUT');
    if (code === 'LOGIN_SESSION_CLOSED') {
      throw new CliError('本次验证码登录会话已结束，请重新执行登录', 'LOGIN_SESSION_CLOSED');
    }
    throw new CliError(
      platformFailureMessage(error, '验证码登录请求失败，请稍后重新执行登录；不会自动重发验证码', messageOptions),
      'LOGIN_CODE_REQUEST_FAILED',
    );
  }
}

function normalizeCaptcha(value: string): string {
  return value
    .replace(/[\uff01-\uff5e]/gu, (character) => String.fromCharCode(character.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/gu, ' ')
    .trim();
}

const CORRECTABLE_LOGIN_NAMES = new Set(['LOGIN_PHONE_INVALID', 'LOGIN_EMAIL_INVALID', 'LOGIN_ACCOUNT_NOT_FOUND']);

/** 登录名重输限于取图前的明确输入错误，与图形和短信验证码的尝试次数独立。 */
async function confirmLoginName(
  session: CodeLoginSession,
  initialName: string,
  input: LoginByCodeAccountInput,
  env: FreelogEnv,
) {
  const assertContext = () => {
    if (getEnv() !== env) throw new CliError('登录期间环境已改变，未保存凭据，请重新执行登录', 'LOGIN_ENV_CHANGED');
    assertLoginTargetAvailable(input);
  };
  let loginName = initialName;
  for (let attempt = 1; ; attempt++) {
    assertContext();
    if (!loginName) throw new CliError('请输入登录名', 'LOGIN_NAME_REQUIRED');
    try {
      await verifyCodeLoginName(loginName, (params) => session.lookupUser(params));
    } catch (error) {
      if (
        !input.readLoginNameAgain ||
        attempt >= MAX_LOGIN_ATTEMPTS ||
        !(error instanceof CliError) ||
        !CORRECTABLE_LOGIN_NAMES.has(error.code ?? '')
      )
        throw error;
      input.interaction.reportRetry?.(
        `${error.message}，请重新输入登录名（还可尝试 ${MAX_LOGIN_ATTEMPTS - attempt} 次）。`,
      );
      loginName = (await input.readLoginNameAgain()).trim();
      continue;
    }
    assertContext();
    return loginName;
  }
}

async function verifyCaptcha(session: CodeLoginSession, loginName: string, interaction: CodeLoginInteraction) {
  for (let attempt = 1; ; attempt++) {
    await interaction.showCaptcha(await request(() => session.getImageCaptcha()));
    const captcha = normalizeCaptcha(await interaction.readCaptcha());
    if (!captcha) throw new CliError('请输入图形验证码', 'LOGIN_CAPTCHA_REQUIRED');
    const result = await request(() => session.verifyImageCaptcha(captcha), {
      secrets: [captcha],
      redact: [loginName],
    });
    if (successfulEnvelope(result)?.data === true) return captcha;

    if (isRejectedImageCaptcha(result) && attempt < MAX_LOGIN_ATTEMPTS && interaction.reportRetry) {
      interaction.reportRetry('图形验证码错误或已过期，请查看新图后重新输入。');
      continue;
    }
    const reason = codeLoginRejectionMessage(result, loginName, [captcha]);
    throw new CliError(`${reason ?? '图形验证码错误或已过期'}，未发送验证码，请重新执行登录`, 'LOGIN_CAPTCHA_INVALID');
  }
}

async function authenticateCode(
  session: CodeLoginSession,
  input: LoginByCodeAccountInput,
  loginName: string,
  captcha: string,
  address: string | undefined,
  env: FreelogEnv,
): Promise<StoredAuth> {
  for (let attempt = 1; ; attempt++) {
    let loginCode = await input.interaction.readCode(address);
    try {
      if (!/^\d{6}$/u.test(loginCode)) throw new CliError('请输入六位数字验证码', 'LOGIN_CODE_INVALID');
      const messageOptions = { secrets: [captcha, loginCode], redact: [loginName] };
      const result = await request(() => session.login(loginName, loginCode), messageOptions);
      if (isRejectedLoginCode(result.envelope)) {
        if (attempt < MAX_LOGIN_ATTEMPTS && input.interaction.reportRetry) {
          input.interaction.reportRetry(
            `验证码错误或已过期，请重新输入（还可尝试 ${MAX_LOGIN_ATTEMPTS - attempt} 次）。若已过期，按 Ctrl+C 后重新登录。`,
          );
          continue;
        }
        throw new CliError('验证码错误或已过期，请重新执行登录获取新验证码', 'LOGIN_FAILED');
      }
      const credentials = parseLoginCredentials(result.envelope, messageOptions);
      return saveLoginCredentials(input, { ...credentials, ...(result.cookie ? { cookie: result.cookie } : {}) }, env);
    } finally {
      loginCode = '';
    }
  }
}

/** 新验证码登录与密码登录共用目标/完整凭据校验；所有出口释放仅本次拥有的SDK会话。 */
export async function loginByCodeAccount(input: LoginByCodeAccountInput): Promise<StoredAuth> {
  const env = getEnv();
  assertLoginTargetAvailable(input);
  const initialName = input.loginName.trim();
  if (!initialName) throw new CliError('请提供 --login-name', 'LOGIN_NAME_REQUIRED');

  let session: CodeLoginSession | undefined;
  try {
    session = await request(async () => (input.sessionFactory ?? createCodeLoginSession)());
    const currentSession = session;
    const loginName = await confirmLoginName(currentSession, initialName, input, env);
    let captchaInput = await verifyCaptcha(currentSession, loginName, input.interaction);
    try {
      const sending = await request(() => currentSession.sendCode(loginName, captchaInput), {
        secrets: [captchaInput],
        redact: [loginName],
      });
      const sent = successfulEnvelope(sending);
      const data = record(sent?.data);
      if (!(sent?.data === true || (data && data.result !== false))) {
        // i18n: console.ui.sms_send_fail_msg; CLI suffix explains the single-send boundary.
        const reason = codeLoginRejectionMessage(sending, loginName, [captchaInput]);
        // 后端已有可执行指引（如改用密码登录）时保持原意，不再误导为等待重试即可解决。
        const fallback = '验证码发送失败：未能确认发送，请稍后重新执行登录；不会自动重发';
        throw new CliError(reason ?? fallback, 'LOGIN_CODE_SEND_FAILED');
      }
      // address来自平台脱敏字段；缺省时不以完整手机号或邮箱补齐。
      const address = typeof data?.address === 'string' ? data.address.trim() || undefined : undefined;
      return await authenticateCode(currentSession, input, loginName, captchaInput, address, env);
    } finally {
      captchaInput = '';
    }
  } finally {
    session?.close();
  }
}

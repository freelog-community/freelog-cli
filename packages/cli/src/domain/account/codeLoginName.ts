/**
 * 验证码登录取图前的输入/注册检查，不认证、不保存查询身份，也不执行发码。
 * 用户站的userDetails可明确区分不存在与失败；纯数字也可能是用户名，不能只按手机号正则拒绝。
 * 对应正式账号设计“验证码登录名前置检查”；查询走本次独立匿名会话，不借用已登录工程身份。
 */
import { CliError } from '../../core/errors';
import { FUtil, FI18n, classifyApiResponse, type CodeLoginSession } from '../../platform/api';
import { platformFailureMessage, platformResponseMessage } from '../../core/platformError';

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function lookupFailed(message?: string): CliError {
  // CLI-owned preflight failure; no Console key. Unknown does not mean unregistered.
  return new CliError(
    message ?? '暂时无法核对登录账号，请稍后重试；未获取图形验证码或发送验证码',
    'LOGIN_ACCOUNT_LOOKUP_FAILED',
  );
}

/** 检查登录名能否进入验证码流程；仅明确成功的null证明无账号，查询数据不能替代最终认证。 */
export async function verifyCodeLoginName(loginName: string, lookup: CodeLoginSession['lookupUser']): Promise<void> {
  const exists = async (params: Parameters<CodeLoginSession['lookupUser']>[0]): Promise<boolean> => {
    let response: unknown;
    try {
      response = await lookup(params);
    } catch (error) {
      throw lookupFailed(platformFailureMessage(error, lookupFailed().message, { redact: [loginName] }));
    }
    const envelope = record(response);
    if (classifyApiResponse(envelope).kind !== 'success')
      throw lookupFailed(platformResponseMessage(envelope, { redact: [loginName] }));
    if (envelope?.data === null) return false;
    const user = record(envelope?.data);
    if (
      !user ||
      !Number.isSafeInteger(user.userId) ||
      Number(user.userId) <= 0 ||
      typeof user.username !== 'string' ||
      !user.username.trim()
    )
      throw lookupFailed();
    return true;
  };

  if (loginName.includes('@')) {
    if (!FUtil.Regexp.EMAIL_ADDRESS.test(loginName)) {
      // i18n: flw_signup_alert_email_invalid
      throw new CliError(
        FI18n.i18nNext.t('flw_signup_alert_email_invalid', { defaultValue: '输入格式有误，请输入正确的邮箱地址' }),
        'LOGIN_EMAIL_INVALID',
      );
    }
    if (await exists({ email: loginName })) return;
  } else if (FUtil.Regexp.MOBILE_PHONE_NUMBER.test(loginName)) {
    if (await exists({ mobile: loginName })) return;
  } else {
    if (await exists({ username: loginName })) return;
    if (/^\d+$/u.test(loginName)) {
      // i18n: flw_signup_alert_phonenumber_invalid. The numeric username was already proven absent.
      throw new CliError(
        FI18n.i18nNext.t('flw_signup_alert_phonenumber_invalid', { defaultValue: '输入格式有误，请输入正确的手机号' }),
        'LOGIN_PHONE_INVALID',
      );
    }
  }
  // Console loginPage ACCOUNT_NOT_FOUND is a literal, without a proven catalog key.
  throw new CliError('找不到您的freelog账号，请检查登录名或先注册', 'LOGIN_ACCOUNT_NOT_FOUND');
}

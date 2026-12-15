/** 平台异常的纯展示转换。这里只分类安全事实，不决定资源归属、是否已写入或恢复动作。 */
import { apiFailureDetails, classifyApiResponse, FI18n } from '../platform/api';

export type ErrorDescription = { code: string; message: string };
export type PlatformMessageOptions = { secrets?: readonly string[]; redact?: readonly string[] };

/** 只豁免完整业务短语；凭据值后再跟说明、或前面已有正常短语，也不能漏过。 */
function hasCredentialValue(message: string): boolean {
  if (
    /(?:token|authorization|cookie|password|密码|captchaInput|loginCode|bearer|验证码)\s*(?:[:=：]|为|是)\s*\S|(?:bearer|basic)\s+[a-z0-9+/_=-]+/iu.test(
      message,
    )
  )
    return true;
  for (const match of message.matchAll(
    /(?:\b(?:token|authorization|cookie|password|captchaInput|loginCode|bearer)\b|密码|验证码)\s+/giu,
  )) {
    // 点号等只有后接空白/结尾才是句界，invalid.abc不能被截成正常状态invalid。
    const phrase = message
      .slice(match.index + match[0].length)
      .split(/[.;,!?，。；！？](?=\s|$)/u, 1)[0]!
      .trim();
    // 不把is/must等单词当通行证；只接受完整状态或不含任意值的长度约束。
    if (
      /^(?:(?:is|was)\s+)?(?:expired|invalid|incorrect|missing|required|unavailable|format|过期|失效|错误|登录|不正确|不能为空)$/iu.test(
        phrase,
      ) ||
      /^must contain at least \d+ (?:characters|chars)$/iu.test(phrase)
    )
      continue;
    return true;
  }
  return false;
}

/** 平台业务提示或离线词表key；正常原文保留，任意异常message、凭据及堆栈不直接回显。 */
export function safePlatformMessage(value: unknown, options: PlatformMessageOptions = {}): string | undefined {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > 8192) return undefined;
  const key = value.trim();
  const translated = FI18n.i18nNext.exists(key) ? FI18n.i18nNext.t(key) : undefined;
  let message = (translated ?? value).trim();
  // 不把诊断正文删去标记后伪装成业务原因；未知词表key也不是可读提示。
  if (
    !message ||
    /[\p{Cc}\p{Cf}{}]|<\/?[a-z][^>]*>|%(?:\d+\$)?[-+0 #]*\d*(?:\.\d+)?[sdifouxegc]|[a-z][a-z0-9+.-]*:\/\/|(?:javascript|data|mailto):|\bwww\.|[a-z0-9+/_=-]{32,}|\b(?:stack|traceback)\b|堆栈|调用栈/iu.test(
      message,
    ) ||
    (!translated && /^[a-z][\w]*(?:[._][\w]+)+$/iu.test(message)) ||
    hasCredentialValue(message)
  )
    return undefined;
  for (const literal of options.redact ?? []) {
    if (!literal) continue;
    const escaped = literal.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    message = message.replace(new RegExp(escaped, 'giu'), '[登录名]');
  }
  if ((options.secrets ?? []).some((secret) => secret && message.toLowerCase().includes(secret.toLowerCase())))
    return undefined;
  message = message
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]+/giu, '[邮箱]')
    .replace(/\b(?:\+?86[- ]?)?1[3-9]\d{9}\b/gu, '[手机号]');
  return message.length > 300 ? `${message.slice(0, 299)}…` : message;
}

/** 已由调用方取得的失败信封也沿用同一消息规则，但不替换该用例既有受控错误码。 */
export function platformResponseMessage(value: unknown, options?: PlatformMessageOptions): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const field = (key: string) => Object.getOwnPropertyDescriptor(value, key)?.value;
  if (classifyApiResponse(value).kind !== 'rejected') return undefined;
  return safePlatformMessage(field('msg'), options);
}

/** 仅补充可信平台原因，不能改变调用方的写入阶段、错误码或恢复动作。 */
export function platformFailureMessage(error: unknown, fallback: string, options?: PlatformMessageOptions): string {
  const failure = apiFailureDetails(error);
  return (
    (failure && failure.kind !== 'network' ? safePlatformMessage(failure.message, options) : undefined) ?? fallback
  );
}

/** 仅SDK数值拒绝证明可跨越写入catch；HTTP或网络错误不能证明一笔写入未执行。 */
export function platformRejectionDescription(error: unknown): ErrorDescription | undefined {
  const failure = apiFailureDetails(error);
  if (failure?.kind !== 'rejected') return undefined;
  if (failure.errCode === 30) return { code: 'PLATFORM_UNAUTHORIZED', message: '登录状态无效或已过期，请重新登录' };
  return {
    code: 'PLATFORM_REQUEST_REJECTED',
    message: safePlatformMessage(failure.message) ?? '平台明确拒绝本次请求，请检查操作条件',
  };
}

/** 通用出口保留HTTP类别；资源不存在等对象含义须由实际读取上下文提供。 */
export function platformErrorDescription(error: unknown): ErrorDescription | undefined {
  const failure = apiFailureDetails(error);
  if (!failure) return undefined;
  if (failure.kind === 'rejected') return platformRejectionDescription(error);
  if (failure.kind === 'network')
    return { code: 'PLATFORM_REQUEST_FAILED', message: '平台连接失败或超时；如已提交写入，请先核对结果，勿重复执行' };
  const known: Record<number, ErrorDescription> = {
    401: { code: 'PLATFORM_UNAUTHORIZED', message: '登录状态无效或已过期，请重新登录' },
    403: { code: 'PLATFORM_FORBIDDEN', message: '没有权限执行本次平台请求，请检查账号及目标权限' },
    404: { code: 'PLATFORM_HTTP_NOT_FOUND', message: '平台接口或请求目标不存在，请检查目标及服务状态' },
    429: { code: 'PLATFORM_RATE_LIMITED', message: '平台请求过于频繁，请稍后再试' },
  };
  const description =
    known[failure.status] ??
    (failure.status >= 500
      ? { code: 'PLATFORM_SERVICE_ERROR', message: '平台服务暂时异常；如已提交写入，请先核对结果，勿重复执行' }
      : { code: 'PLATFORM_HTTP_ERROR', message: `平台请求失败（HTTP ${failure.status}），请检查操作条件` });
  return { ...description, message: safePlatformMessage(failure.message) ?? description.message };
}

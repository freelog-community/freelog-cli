/** 验证码登录只提供本次秘密/登录名上下文，业务原因筛选统一交给公共层。 */
import { platformResponseMessage } from '../../core/platformError';

/** 仅失败信封的安全msg可成为公开提示，不保存本次验证码或登录名。 */
export function codeLoginRejectionMessage(
  envelope: unknown,
  loginName: string,
  secrets: readonly string[],
): string | undefined {
  if (!loginName) return undefined;
  return platformResponseMessage(envelope, { secrets, redact: [loginName] });
}

/** 登录重输只接受对应接口已核实的拒绝，普通 LOGIN_FAILED 不表示可以再提交。 */
import { CliError } from '../../core/errors';
import { FI18n } from '../../platform/api';

export const MAX_LOGIN_ATTEMPTS = 3;

function exactEnvelope(value: unknown, errCode: number, data: false | null) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const envelope = value as Record<string, unknown>;
  return envelope.ret === 0 &&
    envelope.errCode === errCode &&
    (envelope.errcode === undefined || envelope.errcode === errCode) &&
    envelope.data === data
    ? envelope
    : undefined;
}

/** 只有可信成功信封中的 false 允许换图，对应用户站的图形码校验约定。 */
export function isRejectedImageCaptcha(value: unknown): boolean {
  return exactEnvelope(value, 0, false) !== undefined;
}

/** 只识别验证码错误或过期的明确回执，限流及其他拒绝均直接交给调用方。 */
export function isRejectedLoginCode(value: unknown): boolean {
  const reason = exactEnvelope(value, 2, null)?.msg;
  return reason === 'auth-code-error-or-expired' || reason === '验证码错误或已过期';
}

/** 保留原有公开错误码，只让命令内部识别已证实的密码拒绝。 */
export class PasswordLoginRejected extends CliError {
  constructor(message: string) {
    super(message, 'LOGIN_FAILED');
  }
}

/** 将已核实的密码拒绝标成可重输的错误，保留安全的后端原因和原错误码。 */
export function passwordRejection(value: unknown): PasswordLoginRejected | undefined {
  const reason = exactEnvelope(value, 30, null)?.msg;
  if (reason === '用户名或密码错误') return new PasswordLoginRejected(reason);
  // FRW-4758 的旧响应键使用用户站密码错误的展示文案。
  if (reason === 'Msg_101') return new PasswordLoginRejected(FI18n.i18nNext.t('flw_login_error_incorrectunopw'));
  return undefined;
}

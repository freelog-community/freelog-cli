import FUtil from '../utils';
import type { LoginRequestOptions } from './loginRequest';

// 发送短信或邮件验证码
interface SendVerificationCodeParamsType {
  loginName: string;
  authCodeType:
    | 'register'
    | 'resetPassword'
    | 'activateTransactionAccount'
    | 'updateTransactionAccountPwd'
    | 'updateMobileOrEmail'
    | 'activateTransactionAccount'
    | 'verifyIdentity';
}

export function sendVerificationCode(params: SendVerificationCodeParamsType) {
  return FUtil.Request({
    method: 'POST',
    url: `/v2/messages/send`,
    data: params,
  });
}

// 校验短信或邮件验证码
interface VerifyVerificationCodeParamsType {
  authCode: string;
  address: string;
  authCodeType:
    | 'register'
    | 'resetPassword'
    | 'activateTransactionAccount'
    | 'updateTransactionAccountPwd'
    | 'updateMobileOrEmail'
    | 'activateTransactionAccount';
}

export function verifyVerificationCode(params: VerifyVerificationCodeParamsType): Promise<any> {
  return FUtil.Request({
    method: 'GET',
    url: `/v2/messages/verify`,
    params: params,
  });
}

export type ImageCaptchaKey = 'register' | 'login' | 'resetPassword';

export interface GetImageCaptchaParamsType {
  captchaKey: ImageCaptchaKey;
  width?: number;
  height?: number;
  size?: number;
  noise?: number;
}

/** 返回原始 SVG；获取、校验和发码须由调用端保持同一个验证码 cookie 会话。 */
export function getImageCaptcha(params: GetImageCaptchaParamsType, options: LoginRequestOptions = {}): Promise<string> {
  const { captchaKey, ...query } = params;
  return (options.request ?? FUtil.Request)({
    method: 'GET',
    url: `/v2/captchas/${captchaKey}`,
    params: query,
    responseType: 'text',
  }) as Promise<string>;
}

export interface VerifyImageCaptchaResult {
  ret: number;
  errCode: number;
  msg: string;
  data: boolean | null;
}

export interface VerifyImageCaptchaParamsType {
  captchaKey: ImageCaptchaKey;
  captchaInput: string;
}

export function verifyImageCaptcha(
  params: VerifyImageCaptchaParamsType,
  options: LoginRequestOptions = {},
): Promise<VerifyImageCaptchaResult> {
  const { captchaKey, captchaInput } = params;
  return (options.request ?? FUtil.Request)({
    method: 'GET',
    url: `/v2/captchas/${captchaKey}/verify`,
    params: { captchaInput },
  }) as Promise<VerifyImageCaptchaResult>;
}

export interface SendCodeWithImageCaptchaParamsType {
  loginName: string;
  captchaInput: string;
  authCodeType: 'login' | 'register';
}

/** 登录发码使用独立端点，不扩宽旧 messages/send 的验证码用途。 */
export function sendCodeWithImageCaptcha(
  params: SendCodeWithImageCaptchaParamsType,
  options: LoginRequestOptions = {},
) {
  return (options.request ?? FUtil.Request)(
    {
      method: 'POST',
      url: '/v2/messages/sendCodeWithImageCaptcha',
      data: params,
    },
    { noRedirect: true },
  );
}

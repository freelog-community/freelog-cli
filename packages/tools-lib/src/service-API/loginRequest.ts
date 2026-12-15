import type { AxiosRequestConfig } from 'axios';

/** 登录端点可使用独立临时会话，避免验证码Cookie污染全局SDK身份。默认仍为FUtil.Request。 */
export type LoginRequest = (config: AxiosRequestConfig, options?: { noRedirect?: boolean }) => Promise<unknown>;

export type LoginRequestOptions = { request?: LoginRequest };

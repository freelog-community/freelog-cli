/**
 * 密码与验证码登录共用的凭据边界：先校验平台身份和秘密，再委托local/auth保存。
 * 本模块不认证、不问答、不读取浏览器；已有目标和中途换环境都不能被一次登录覆盖。
 * 系统库/selector保存故障沿用local/auth的受控语义，不删除可能被其他工程引用的凭据。
 */
import os from 'node:os';
import { existsSync } from 'node:fs';
import { z } from 'zod';
import { CliError } from '../../core/errors';
import { platformResponseMessage } from '../../core/platformError';
import { classifyApiResponse } from '../../platform/api';
import { globalAuthPath, workspaceAuthPath, writeAuth, type StoredAuth } from '../../local/auth';
import { getEnv, type FreelogEnv } from '../env';

export type LoginTarget = { cwd: string; global?: boolean; homeDir?: string };
export type LoginCredentials = { userId: number; loginName: string; token: string; cookie?: string };

const nonBlankString = z.string().refine((value) => value.trim().length > 0);
const loginEnvelopeSchema = z.object({
  ret: z.literal(0),
  errCode: z.literal(0).optional(),
  errcode: z.literal(0).optional(),
  data: z.object({
    userId: z.number().int().positive().safe(),
    username: nonBlankString,
    token: nonBlankString.optional(),
    authorization: nonBlankString.optional(),
    jwtType: nonBlankString.optional(),
    tokenSn: nonBlankString.optional(),
  }),
});

function authPath(target: LoginTarget): string {
  return target.global ? globalAuthPath(target.homeDir ?? os.homedir()) : workspaceAuthPath(target.cwd);
}

/** 提问和联网之前，以及保存之前检查；只查目标是否存在，绝不读取其中的秘密。 */
export function assertLoginTargetAvailable(target: LoginTarget): void {
  if (existsSync(authPath(target))) {
    // i18n: cli.login.auth_exists
    throw new CliError('当前目标已有凭据，请先 logout 再 login', 'LOGIN_AUTH_EXISTS');
  }
}

/** 两种认证方式使用同一完整信封，不把userId或发码成功当成可用登录凭据。 */
export function parseLoginCredentials(
  envelope: unknown,
  messageOptions?: { secrets?: readonly string[]; redact?: readonly string[] },
): LoginCredentials {
  const parsed = loginEnvelopeSchema.safeParse(envelope);
  const failed = () =>
    new CliError(
      platformResponseMessage(envelope, messageOptions) ?? '登录失败：平台拒绝登录或未返回有效凭据',
      'LOGIN_FAILED',
    );
  // 密码fetch、验证码会话及显式注入API使用同一成功契约；完整token不能替代成功标记。
  if (classifyApiResponse(envelope).kind !== 'success' || !parsed.success) throw failed();
  const body = parsed.data.data;
  const raw = body.token || body.tokenSn;
  const token = body.authorization || (raw && (body.jwtType ? `${body.jwtType} ${raw}` : raw));
  if (!token) throw failed();
  return { userId: body.userId, loginName: body.username, token };
}

/** 保留登录开始时的环境；提交前重核目标，再按原local/auth顺序写系统库和selector。 */
export function saveLoginCredentials(
  target: LoginTarget,
  credentials: LoginCredentials,
  expectedEnv: FreelogEnv,
): StoredAuth {
  const env = getEnv();
  if (env !== expectedEnv) {
    throw new CliError('登录期间环境已改变，未保存凭据，请重新执行登录', 'LOGIN_ENV_CHANGED');
  }
  assertLoginTargetAvailable(target);
  const auth: StoredAuth = {
    env,
    userId: credentials.userId,
    loginName: credentials.loginName,
    token: credentials.token,
    ...(credentials.cookie ? { cookie: credentials.cookie } : {}),
  };
  writeAuth(authPath(target), auth);
  return auth;
}

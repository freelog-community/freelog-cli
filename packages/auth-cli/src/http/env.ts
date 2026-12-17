import { FUtil } from '@freelog-cli/tools-lib2/node';
import type { AuthEnv } from '../types.js';
import { AuthCliError } from '../errors.js';

const HOSTS: Partial<Record<AuthEnv, string>> = {
  dev: 'https://api.devfreelog.com',
  prod: 'https://api.freelog.cn',
};

export function resolveApiBaseUrl(env: AuthEnv): string {
  const base = HOSTS[env];
  if (!base) {
    throw new AuthCliError('该环境没有默认传输配置，请由宿主注入HTTP适配', 'INVALID_INIT');
  }
  return base;
}

export function resolveConsoleBaseUrl(env: AuthEnv): string {
  return `https://console${FUtil.Domain.getEnvSuffix(env)}`;
}

export function isAuthEnv(value: string): value is AuthEnv {
  return value === 'dev' || value === 'test' || value === 'prod';
}

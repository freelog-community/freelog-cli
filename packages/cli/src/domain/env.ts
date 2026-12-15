/**
 * 环境解析优先级为 --env、FREELOG_ENV、生产默认值。
 * 注意：tools-lib 在 Node 下空 FREELOG_ENV 会落 test，必须在这里 configurePlatform 覆盖。
 */

import { CliError } from '../core/errors';
import type { FreelogEnv } from '../local/types';

export type { FreelogEnv };

const DEFAULT_ENV: FreelogEnv = 'prod';
let activeEnv: FreelogEnv = DEFAULT_ENV;
type EnvironmentInput = { flag?: string; env?: NodeJS.ProcessEnv; productionOnly?: boolean };

function normalizeEnvToken(raw: string): FreelogEnv {
  const value = raw.trim().toLowerCase();
  if (value === 'prod' || value === 'production') {
    return 'prod';
  }
  if (value === 'test') {
    return 'test';
  }
  if (value === 'dev' || value === 'development') {
    return 'dev';
  }
  // i18n: cli.env.invalid
  throw new CliError('环境只能是 prod、test 或 dev', 'ENV_INVALID');
}

/**
 * 解析本次环境。命令行优先于环境变量，空值回退至下一层，均未配置时使用当前默认值。
 */
export function resolveEnv(input: EnvironmentInput = {}): FreelogEnv {
  const flag = input.flag;
  const fromProcess = (input.env ?? process.env).FREELOG_ENV;
  if (input.productionOnly) {
    const inherited = fromProcess?.trim().toLowerCase();
    if (flag !== undefined || (inherited && inherited !== 'prod' && inherited !== 'production')) {
      throw new CliError('当前版本仅支持生产环境。请检查终端的环境配置后重试。', 'ENV_INVALID');
    }
    return DEFAULT_ENV;
  }
  if (flag !== undefined && flag !== '') {
    return normalizeEnvToken(flag);
  }
  if (fromProcess !== undefined && fromProcess !== '') {
    return normalizeEnvToken(fromProcess);
  }
  return DEFAULT_ENV;
}

/** program preAction 里每跑一条命令前调用：把本次 --env 定为 activeEnv。 */
export function applyCliEnv(input: EnvironmentInput = {}): FreelogEnv {
  activeEnv = resolveEnv(input);
  return activeEnv;
}

/**
 * 交给 tools-lib 的 getEnv（platform/bootstrap.ts 注入）。
 * 使用主 CLI 的解析结果，覆盖 tools-lib Node 入口未配置时的 test 默认值。
 */
export function getEnv(): FreelogEnv {
  return activeEnv;
}

/** 重置 activeEnv（测试隔离用）。 */
export function resetEnvForTests(): void {
  activeEnv = DEFAULT_ENV;
}

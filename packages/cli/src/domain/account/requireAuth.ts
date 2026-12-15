/**
 * 需要认证的用例共用的只读入口：按local/auth.ts的搜索规则取现有凭据并严格核环境。
 * 不自动登录、不写selector，也不替资源/节点的owner校验；“已登录”不等于“有权操作目标”。
 * 调用方若在网络等待后仍要写平台或收尾日志，应重新核账号/环境，不能只信第一次读取。
 */
import { CliError } from '../../core/errors';
import { loadAuth, type StoredAuth } from '../../local/auth';
import { getEnv } from '../env';

/** 返回当前环境的已有账号；缺失或环境不符均失败，不尝试修复登录态。 */
export function requireAuth(options: { cwd: string; global?: boolean; homeDir?: string }): StoredAuth {
  const loaded = loadAuth({ ...options, expectedEnv: getEnv() });
  if (!loaded) {
    // i18n: cli.auth.required
    throw new CliError('请先 login', 'AUTH_REQUIRED');
  }
  return loaded.auth;
}

/** 包可持有原业务意图与操作记录CAS，不暴露宿主私有的稿/配置绑定和本地同步附属数据。 */
import type { JournalSnapshot } from '@freelog-cli/auth-cli';
import { CliError } from '../core/errors';
import type { RemoteOperationSnapshot } from './remoteOperations';

/** 返回原意图及最新CAS，剔除仅由宿主解释的候选/阶段同步元数据。 */
export function publicOperationSnapshot(record: RemoteOperationSnapshot): JournalSnapshot {
  const { dependencySynchronization: _localBinding, env, ...operation } = record.operation;
  if (env === 'prod') {
    throw new CliError('当前授权包协议只接受开发或测试环境记录', 'AUTH_ENV_UNSUPPORTED');
  }
  return { sha256: record.sha256, operation: { ...operation, env } };
}

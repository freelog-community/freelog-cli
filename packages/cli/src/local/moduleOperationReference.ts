/** 包可持有原业务意图与操作记录CAS，不暴露宿主私有的稿/配置绑定和本地同步附属数据。 */
import type { JournalSnapshot } from '@freelog-cli/auth-cli';
import type { RemoteOperationSnapshot } from './remoteOperations';

/** 返回原意图及最新CAS，剔除仅由宿主解释的候选/阶段同步元数据。 */
export function publicOperationSnapshot(record: RemoteOperationSnapshot): JournalSnapshot {
  const { dependencySynchronization: _localBinding, ...operation } = record.operation;
  return { sha256: record.sha256, operation };
}

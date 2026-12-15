/** 普通资源上下架恢复。选择本机记录后，按精确资源 ID 核验当前状态。 */
import { CliError } from '../../core/errors';
import {
  closeRemoteOperation,
  isShelfResourceId,
  listRemoteOperations,
  listResourceShelfOperations,
  listResourceShelfScopes,
  withRemoteOperationsLock,
  type RemoteOperationScope,
  type RemoteOperationSnapshot,
} from '../../local/remoteOperations';
import { FServiceAPI } from '../../platform/api';
import type { PlatformRead } from '../../platform/response';
import { requireAuth } from '../account/requireAuth';
import { getEnv } from '../env';
import { assertSingleResourceSubject, readResourceInfo } from './readInfo';
import { assertRemoteResourceOwned } from './version/gates';
import { isResourceStatus, type ResourceStatus } from './visibility';

type RecoveryInput = {
  cwd: string;
  homeDir?: string;
  resourceId?: string;
  apply?: boolean;
  clear?: boolean;
  yes?: boolean;
  info?: PlatformRead;
};
type RecoveryStatus = 'prepared' | 'rejected' | 'confirmed' | 'unconfirmed';

/** 给未知结果提示提供按该资源 ID 核对待办的命令。 */
export function shelfRecoveryCommand(resourceId: string): string {
  return `freelog-cli resource recover --shelf ${resourceId}`;
}

function summarize({ operation }: RemoteOperationSnapshot) {
  return {
    operationId: operation.operationId,
    resourceId: operation.targetId,
    targetStatus: operation.shelfStatus!,
    stage: operation.state,
    createdAt: operation.createdAt,
  };
}

type ShelfClearResult = { clearedCount: number; retained: { resourceId: string; reason: 'busy' | 'local_error' }[] };

export type ShelfRecoveryResult =
  | { operations: ReturnType<typeof summarize>[] }
  | {
      resourceId: string;
      operations: (ReturnType<typeof summarize> & { status: RecoveryStatus; cleared: boolean })[];
      actualStatus?: ResourceStatus;
    }
  | ShelfClearResult;

/** 当前状态的证明和正常写后核验共用同一套身份及状态条件。 */
export function shelfStatusEvidence(
  info: Record<string, unknown>,
  resourceId: string,
  authUserId: number,
): { status: ResourceStatus; frozen: boolean } {
  assertRemoteResourceOwned({ info, resourceId, authUserId });
  assertSingleResourceSubject(info);
  if (!isResourceStatus(info.status)) throw new CliError('平台资源状态无效', 'RESOURCE_STATUS_INVALID');
  return { status: info.status, frozen: info.isFrozen === true };
}

/** 一键清空只访问本机，按目标串行处理，保留正在发送及无法安全读取的记录。 */
function clearShelfRecords(account: RemoteOperationScope, assertContext: () => void): ShelfClearResult {
  const result: ShelfClearResult = { clearedCount: 0, retained: [] };
  for (const scope of listResourceShelfScopes(account)) {
    assertContext();
    try {
      withRemoteOperationsLock(scope, () => {
        for (const record of listRemoteOperations(scope)) {
          assertContext();
          closeRemoteOperation(scope, record);
          result.clearedCount++;
        }
      });
    } catch (error) {
      if (error instanceof CliError && error.code === 'RESOURCE_CONTEXT_CHANGED') throw error;
      result.retained.push({
        resourceId: scope.resourceShelfId,
        reason: error instanceof CliError && error.code === 'PROJECT_LOCKED' ? 'busy' : 'local_error',
      });
    }
  }
  return result;
}

/** 列出、核对或清理当前账号与环境的上下架待办。 */
export async function recoverShelf(input: RecoveryInput): Promise<ShelfRecoveryResult> {
  if (input.clear && (input.resourceId !== undefined || input.apply || !input.yes))
    throw new CliError('请用 --shelf --clear --yes 清空待办，无需资源 ID，不能与 --apply 同用', 'CLI_ARGUMENT_INVALID');
  if (input.apply && (!input.resourceId || !input.yes))
    throw new CliError('清理上下架记录须指定资源 ID，并同时传 --apply --yes', 'CLI_ARGUMENT_INVALID');
  if (input.resourceId !== undefined && !isShelfResourceId(input.resourceId))
    throw new CliError('请提供准确的资源 ID', 'CLI_ARGUMENT_INVALID');

  const env = getEnv();
  const { userId } = requireAuth(input);
  const account = { env, userId, homeDir: input.homeDir };
  const assertContext = () => {
    try {
      if (getEnv() === env && requireAuth(input).userId === userId) return;
    } catch {
      // 原登录态已经无法验证，停止处理该账号的记录。
    }
    throw new CliError('账号或环境已变化，已停止处理上下架待办', 'RESOURCE_CONTEXT_CHANGED');
  };
  if (input.clear) return clearShelfRecords(account, assertContext);
  if (input.resourceId === undefined) return { operations: listResourceShelfOperations(account).map(summarize) };

  const scope = { ...account, resourceShelfId: input.resourceId };
  const inspect = async (): Promise<ShelfRecoveryResult> => {
    const records = listRemoteOperations(scope);
    if (records.length === 0) throw new CliError('此资源没有上下架待办', 'SHELF_OPERATION_NOT_FOUND');
    let current: ReturnType<typeof shelfStatusEvidence> | undefined;
    if (records.some(({ operation }) => operation.state === 'sending')) {
      const read = input.info ?? ((params) => FServiceAPI.Resource.info(params as never));
      assertContext();
      const info = await readResourceInfo(read, scope.resourceShelfId);
      assertContext();
      current = shelfStatusEvidence(info, scope.resourceShelfId, userId);
    }
    const operations = records.map((record) => {
      const operation = summarize(record);
      let status: RecoveryStatus = operation.stage === 'sending' ? 'unconfirmed' : operation.stage;
      if (operation.stage === 'sending' && current && !current.frozen && current.status === operation.targetStatus)
        status = 'confirmed';
      const cleared = input.apply === true && status !== 'unconfirmed';
      if (cleared) {
        assertContext();
        closeRemoteOperation(scope, record);
      }
      return { ...operation, status, cleared };
    });
    return { resourceId: scope.resourceShelfId, operations, ...(current ? { actualStatus: current.status } : {}) };
  };
  return input.apply ? withRemoteOperationsLock(scope, inspect) : inspect();
}

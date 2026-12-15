/** Collection-owned pending stages live in the account journal, independently of author form drafts. */
import { CliError } from '../../core/errors';
import { requireAuth } from '../account/requireAuth';
import { getEnv } from '../env';
import { withProjectLock } from '../../local/lock';
import {
  listRemoteOperations,
  withRemoteOperationsLock,
  type RemoteOperationScope,
} from '../../local/remoteOperations';

type Input = { cwd: string; homeDir?: string };
/** Pin journal lookup to the selected environment and authenticated account. */
export function collectionOperationScope(input: Input): RemoteOperationScope {
  return {
    env: getEnv(),
    userId: requireAuth(input).userId,
    ...(input.homeDir ? { homeDir: input.homeDir } : {}),
  };
}
/** Reject account/environment drift after awaited work before using the previously selected licensee. */
export function assertCollectionOperationActor(input: Input, scope: RemoteOperationScope): void {
  const current = collectionOperationScope(input);
  if (current.userId !== scope.userId || current.env !== scope.env)
    throw new CliError('操作期间账号或环境已变化，未继续发送', 'COLLECTION_IDENTITY_MISMATCH');
}
/** Read only this collection's item-stage journals; never claim author publish or dependency records. */
export function collectionOperations(input: Input, collectionId: string) {
  return listRemoteOperations(collectionOperationScope(input)).filter(
    ({ operation }) =>
      operation.targetType === 4 &&
      operation.targetId === collectionId &&
      ['collection-item-sign', 'collection-item-auth', 'collection-item-add'].includes(operation.kind),
  );
}
/** Preserve uncertain item writes across invocation directories and direct the user to the exact read-only recovery. */
export function assertNoCollectionOperationsPending(input: Input, collectionId: string): void {
  const pending = collectionOperations(input, collectionId)[0];
  if (pending)
    throw new CliError(
      `合集有未决操作 ${pending.operation.operationId}，请先 collection publish resume ${pending.operation.operationId} --resource id:${collectionId} 核验，不能重复发送`,
      'REMOTE_OPERATION_PENDING',
    );
}
/** All directory-affecting writers acquire project before account, including automatic intake rules. */
export function withCollectionOperationLock<T>(input: Input, collectionId: string, work: () => T): T {
  return withProjectLock(
    input.cwd,
    () =>
      withRemoteOperationsLock(collectionOperationScope(input), () => {
        assertNoCollectionOperationsPending(input, collectionId);
        return work();
      }),
    'collection-operation',
  );
}

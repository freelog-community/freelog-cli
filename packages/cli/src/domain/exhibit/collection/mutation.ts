/**
 * 自建合集专用写入生命周期。部分成功的目标由原目录+响应分区推导，快捷排序依赖绑定ACK。
 * 与普通展品编辑助手分离，避免为非确定性批量结果放宽其旧恢复保证。
 */
import { CliError } from '../../../core/errors';
import { platformFailureMessage } from '../../../core/platformError';
import { headlessPrompts } from '../../../core/headlessInteraction';
import { ApiResponseError } from '../../../platform/api';
import { object, type PlatformRead } from '../../../platform/response';
import { verifiedWriteRequest } from '../../../platform/writeResponse';
import {
  createRemoteOperation,
  markRemoteOperationSending,
  markRemoteOperationRejected,
  recordExhibitCollectionOutcome,
  closeRemoteOperation,
  withRemoteOperationsLock,
} from '../../../local/remoteOperations';
import type { CollectionEditAction, CollectionRemovalProof } from '../../../local/exhibitCollectionOperationPlans';
import { assertNodeAccount } from '../../node/service';
import { assertNoNodePending } from '../../node/pending';
import { digest, exactId, operationScope } from '../access';
import { readCollection, withCollectionActor, type CollectionInput } from './access';

type Mutation<T> = {
  collectionId: string;
  before: T;
  expected: T;
  read: () => Promise<T>;
  send: PlatformRead;
  body: Record<string, unknown>;
  resolveOutcome?: (data: unknown) => { expected: T; failedIds?: string[] };
  force?: boolean;
  beforeSend?: () => Promise<void>;
} & (
  | { action: 'remove'; proof?: CollectionRemovalProof }
  | { action: Exclude<CollectionEditAction, 'remove'>; proof?: never }
);

/** 确认后重核；可信ACK结果先持久化，再读回并收尾。未知路径保留记录，绝不自动重发。 */
export async function collectionMutation<T>(input: CollectionInput, plan: Mutation<T>) {
  const scope = operationScope(input);
  return withCollectionActor(input, () =>
    withRemoteOperationsLock(scope, async () => {
      const collection = await readCollection(input, plan.collectionId);
      const node = collection.exhibit.nodeId;
      assertNoNodePending(scope, node);
      await (input.prompts ?? headlessPrompts).confirmWrite(
        JSON.stringify(
          {
            action: plan.action,
            collectionId: plan.collectionId,
            nodeId: node,
            before: plan.before,
            after: plan.expected,
            request: plan.body,
          },
          null,
          2,
        ),
        input.yes,
        'stderr',
      );
      assertNodeAccount(input, scope.userId, scope.env);
      const fresh = await readCollection(input, plan.collectionId);
      if (
        fresh.exhibit.nodeId !== node ||
        fresh.exhibit.presentableName !== collection.exhibit.presentableName ||
        fresh.resourceTypeCode !== collection.resourceTypeCode ||
        digest(await plan.read()) !== digest(plan.before)
      )
        throw new CliError('确认期间展品合集或相关状态已变化', 'EXHIBIT_COLLECTION_CHANGED');
      await plan.beforeSend?.();
      assertNodeAccount(input, scope.userId, scope.env);
      assertNoNodePending(scope, node);
      if (!plan.force && digest(plan.before) === digest(plan.expected))
        return { state: plan.before, failedIds: [] as string[], changed: false };
      const selections =
        plan.action === 'add' && Array.isArray(plan.body.addCollectionItems)
          ? plan.body.addCollectionItems.map((row) => exactId(object(row) ? row.presentableId : undefined))
          : [];
      let record = createRemoteOperation(scope, {
        kind: 'exhibit-collection-edit',
        targetType: 2,
        targetId: plan.collectionId,
        sourceId: String(node),
        policyIds: [],
        previousIds: [],
        requestSha256: digest(plan.body),
        previousStateSha256: digest(plan.before),
        desiredStateSha256: digest(plan.expected),
        ...(plan.proof === undefined
          ? { collectionAction: plan.action }
          : { collectionAction: plan.action, collectionProof: plan.proof }),
        collectionSelectionIds: selections,
      });
      record = markRemoteOperationSending(scope, record);
      const unknown = (cause?: unknown) => {
        const reason = platformFailureMessage(cause, '');
        return new CliError(
          `展品合集修改结果待核验${reason ? `：${reason}` : ''}；操作ID ${record.operation.operationId}，先 exhibit recover，不要重发`,
          'EXHIBIT_COLLECTION_WRITE_UNKNOWN',
        );
      };
      let acknowledged = false;
      try {
        const data = await verifiedWriteRequest(plan.send, plan.body);
        acknowledged = true;
        assertNodeAccount(input, scope.userId, scope.env);
        const outcome = plan.resolveOutcome?.(data) ?? { expected: plan.expected, failedIds: [] };
        const failedIds = outcome.failedIds ?? [];
        record = recordExhibitCollectionOutcome(scope, record, {
          requestSha256: record.operation.requestSha256,
          expectedStateSha256: digest(outcome.expected),
          failedIds,
        });
        const after = await plan.read();
        assertNodeAccount(input, scope.userId, scope.env);
        if (digest(after) !== digest(outcome.expected)) throw unknown();
        closeRemoteOperation(scope, record);
        return { state: after, failedIds, changed: true };
      } catch (error) {
        if (!acknowledged && error instanceof ApiResponseError && error.rejection) {
          try {
            assertNodeAccount(input, scope.userId, scope.env);
            markRemoteOperationRejected(scope, record, error.rejection);
          } catch {
            throw unknown(error);
          }
          throw new CliError(
            `展品合集修改失败：${platformFailureMessage(error, '平台拒绝本次修改')}；操作ID ${record.operation.operationId}，先 exhibit recover`,
            'EXHIBIT_COLLECTION_WRITE_REJECTED',
          );
        }
        throw unknown(error);
      }
    }),
  );
}

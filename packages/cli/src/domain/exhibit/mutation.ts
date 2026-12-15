/** Verified exhibit edits persist hashes, never credentials or executable request plans. */
import { CliError } from '../../core/errors';
import { platformFailureMessage, safePlatformMessage } from '../../core/platformError';
import { headlessPrompts } from '../../core/headlessInteraction';
import { ApiResponseError } from '../../platform/api';
import {
  createRemoteOperation,
  markRemoteOperationSending,
  markRemoteOperationRejected,
  closeRemoteOperation,
  withRemoteOperationsLock,
  type RemoteOperationIntent,
} from '../../local/remoteOperations';
import { assertNodeAccount } from '../node/service';
import { type PlatformRead } from '../../platform/response';
import { operationScope, digest, type ExhibitInput } from './access';
import { verifiedWriteRequest } from '../../platform/writeResponse';
import { assertNoNodePending } from '../node/pending';

export type ExhibitEditAction = Exclude<NonNullable<RemoteOperationIntent['editAction']>, 'auth-scope'>;
type Prepared<T> = { body: Record<string, unknown>; expected: T };
type Mutation<T> = {
  exhibitId: string;
  node: number;
  action: ExhibitEditAction;
  before: T;
  read: () => Promise<T>;
  /** Actions such as theme activation have a different success projection from their old-state guard. */
  readAfter?: () => Promise<T>;
  send: PlatformRead;
  preview?: unknown;
  previousIds?: string[];
} & (Prepared<T> | { prepare: () => Promise<Prepared<T>> });

/** Confirm intent and revalidate state before the mutable exhibit request. */
export async function runExhibitMutation<T>(input: ExhibitInput, plan: Mutation<T>): Promise<T> {
  const scope = operationScope(input);
  return withRemoteOperationsLock(scope, async () => {
    assertNodeAccount(input, scope.userId, scope.env);
    assertNoNodePending(scope, plan.node);
    await (input.prompts ?? headlessPrompts).confirmWrite(
      JSON.stringify(
        plan.preview ?? {
          action: plan.action,
          exhibitId: plan.exhibitId,
          nodeId: plan.node,
          before: plan.before,
          after: 'expected' in plan ? plan.expected : '上传封面后核对',
        },
        null,
        2,
      ),
      input.yes,
      'stderr',
    );
    const recheck = async () => {
      assertNodeAccount(input, scope.userId, scope.env);
      const fresh = await plan.read();
      assertNodeAccount(input, scope.userId, scope.env);
      // 确认和上传期间也可能出现同节点未知请求，不能只在最初进锁时检查。
      assertNoNodePending(scope, plan.node);
      if (digest(fresh) !== digest(plan.before))
        throw new CliError('确认期间展品或节点发生变化，请重新核对', 'EXHIBIT_CHANGED');
    };
    await recheck();
    const prepared = 'prepare' in plan ? await plan.prepare() : plan;
    if ('prepare' in plan) await recheck();
    if (digest(prepared.expected) === digest(plan.before)) return plan.before;
    let record = createRemoteOperation(scope, {
      kind: 'exhibit-edit',
      targetId: plan.exhibitId,
      targetType: 2,
      sourceId: String(plan.node),
      policyIds: [],
      previousIds: plan.previousIds ?? [],
      editAction: plan.action,
      requestSha256: digest(prepared.body),
      previousStateSha256: digest(plan.before),
      desiredStateSha256: digest(prepared.expected),
    });
    record = markRemoteOperationSending(scope, record);
    const unknown = (cause: unknown) => {
      const reason = cause instanceof CliError ? safePlatformMessage(cause.message) : platformFailureMessage(cause, '');
      return new CliError(
        `修改结果待核验${reason ? `：${reason}` : ''}；操作ID ${record.operation.operationId}，先 exhibit recover，不要重发`,
        'EXHIBIT_WRITE_UNKNOWN',
      );
    };
    let acknowledged = false;
    try {
      await verifiedWriteRequest(plan.send, prepared.body);
      acknowledged = true;
      const after = await (plan.readAfter ?? plan.read)();
      assertNodeAccount(input, scope.userId, scope.env);
      if (digest(after) !== digest(prepared.expected))
        throw new CliError('展品修改的线上读回不符', 'EXHIBIT_WRITE_UNKNOWN');
      closeRemoteOperation(scope, record);
      return after;
    } catch (error) {
      if (!acknowledged && error instanceof ApiResponseError && error.rejection) {
        try {
          // 拒绝ACK也可能在等待中换号，不能替原账号改写日志或释放旧请求的保护。
          assertNodeAccount(input, scope.userId, scope.env);
          record = markRemoteOperationRejected(scope, record, error.rejection);
        } catch {
          throw unknown(error);
        }
        throw new CliError(
          `展品修改失败：${platformFailureMessage(error, '平台明确拒绝本次修改')}；操作ID ${record.operation.operationId}，先 exhibit recover 核验`,
          'EXHIBIT_WRITE_REJECTED',
        );
      }
      throw unknown(error);
    }
  });
}

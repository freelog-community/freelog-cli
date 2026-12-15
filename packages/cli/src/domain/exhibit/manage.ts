/** Exhibit writes are small independent phases, each with a durable uncertain-result marker. */
import { CliError } from '../../core/errors';
import { headlessPrompts } from '../../core/headlessInteraction';
import { platformFailureMessage, safePlatformMessage } from '../../core/platformError';
import {
  closeRemoteOperation,
  createRemoteOperation,
  listRemoteOperations,
  markRemoteOperationRejected,
  markRemoteOperationSending,
  withRemoteOperationsLock,
  type RemoteOperationIntentWithout,
  type RemoteOperationScope,
  type RemoteOperationSnapshot,
} from '../../local/remoteOperations';
import { ApiResponseError, FServiceAPI } from '../../platform/api';
import { verifiedWriteRequest } from '../../platform/writeResponse';
import { assertNoNodePending, isExhibitRecoveryOperation } from '../node/pending';
import { assertNodeAccount } from '../node/service';
import { digest, operationScope, readExhibit, recheckExhibit, type ExhibitFact, type ExhibitInput } from './access';
import { assertExhibitAuthorized } from './authResult';
import { verifyExhibitCollectionOperation, type CollectionOperationVerification } from './collection/recover';
import { verifyExhibitInfoOperation } from './info';
import { verifyExhibitRewriteOperation } from './properties';
import { isThemeExhibit, useNodeTheme, verifyThemeOperation } from './theme';
import { exhibitVersionState } from './version';

/** Block another write while the node creation or exact exhibit still has an unresolved operation. */
export function assertNoExhibitPending(scope: RemoteOperationScope, node: number, _exhibitId?: string): void {
  assertNoNodePending(scope, node);
}
/** Persist one phase before sending and close it only after an independent exact readback. */
export async function writeExhibit(
  input: ExhibitInput,
  previous: ExhibitFact,
  intent: Extract<
    RemoteOperationIntentWithout<'targetId' | 'targetType' | 'sourceId' | 'requestSha256'>,
    { kind: 'exhibit-policy' | 'exhibit-shelf' }
  >,
  body: Record<string, unknown>,
  write: (body: Record<string, unknown>) => Promise<unknown>,
  matches: (fresh: ExhibitFact) => boolean,
  beforeSend?: (fresh: ExhibitFact) => Promise<void>,
) {
  const scope = operationScope(input);
  return withRemoteOperationsLock(scope, async () => {
    assertNoExhibitPending(scope, previous.nodeId, previous.presentableId);
    await (input.prompts ?? headlessPrompts).confirmWrite(JSON.stringify(body, null, 2), input.yes, 'stderr');
    const fresh = await recheckExhibit(input, previous, scope);
    if (digest(fresh) !== digest(previous)) throw new CliError('确认期间展品发生变化，请重新核对', 'EXHIBIT_CHANGED');
    // 授权可能在人工确认时变化。此处失败尚未武装远端意图，不应留下“已发送”疑点。
    await beforeSend?.(fresh);
    assertNodeAccount(input, scope.userId, scope.env);
    let record = createRemoteOperation(scope, {
      ...intent,
      targetId: previous.presentableId,
      targetType: 2,
      sourceId: String(previous.nodeId),
      requestSha256: digest(body),
      previousStateSha256: digest(previous),
    });
    record = markRemoteOperationSending(scope, record);
    let acknowledged = false;
    try {
      await verifiedWriteRequest(write, body);
      acknowledged = true;
      const after = await recheckExhibit(input, previous, scope);
      if (!matches(after)) throw new CliError('线上读回不符合本次意图', 'EXHIBIT_WRITE_UNKNOWN');
      assertNodeAccount(input, scope.userId, scope.env);
      closeRemoteOperation(scope, record);
      return after;
    } catch (error) {
      if (!acknowledged && error instanceof ApiResponseError && error.rejection) {
        record = markRemoteOperationRejected(scope, record, error.rejection);
        throw new CliError(
          `展品 ${previous.presentableId} 修改失败：${platformFailureMessage(error, '平台明确拒绝本次修改')}；操作ID ${record.operation.operationId}，请 exhibit recover 核验后收尾。`,
          'EXHIBIT_WRITE_REJECTED',
        );
      }
      const reason = error instanceof CliError ? safePlatformMessage(error.message) : platformFailureMessage(error, '');
      throw new CliError(
        `展品 ${previous.presentableId} 写入结果待核验；${reason ? `原因：${reason}；` : ''}操作ID ${record.operation.operationId}。先 exhibit recover，不要重发。`,
        'EXHIBIT_WRITE_UNKNOWN',
      );
    }
  });
}
/** Change only the selected policy and preserve an enabled policy on an online exhibit. */
export async function setExhibitPolicy(input: ExhibitInput & { exhibitId: string; policyId: string; status: 0 | 1 }) {
  const exhibit = await readExhibit(input),
    policy = exhibit.policies.find((p) => p.policyId === input.policyId);
  if (!policy || ![0, 1].includes(input.status))
    throw new CliError('策略不属于此展品或状态无效', 'EXHIBIT_POLICY_INVALID');
  if (
    input.status === 0 &&
    exhibit.onlineStatus === 1 &&
    exhibit.policies.filter((p) => p.status === 1).length === 1 &&
    policy.status === 1
  )
    throw new CliError('上架展品必须保留至少一条启用策略', 'EXHIBIT_LAST_POLICY');
  if (policy.status === input.status)
    return { exhibitId: exhibit.presentableId, policyId: policy.policyId, status: policy.status, reused: true };
  await writeExhibit(
    input,
    exhibit,
    {
      kind: 'exhibit-policy',
      policyAction: 'set',
      policyStatus: input.status,
      policyIds: [policy.policyId],
      previousIds: exhibit.policies.map((p) => p.policyId),
    },
    { presentableId: exhibit.presentableId, updatePolicies: [{ policyId: policy.policyId, status: input.status }] },
    input.apis?.updatePresentable ?? ((p) => FServiceAPI.Exhibit.updatePresentable(p as never)),
    (fresh) => fresh.policies.some((p) => p.policyId === policy.policyId && p.status === input.status),
  );
  return { exhibitId: exhibit.presentableId, policyId: policy.policyId, status: input.status, reused: false };
}
/** 普通上架核整体授权，并在确认后重核；下架不因当前未授权受阻，未知写入仍只读恢复。 */
export async function shelfExhibit(input: ExhibitInput & { exhibitId: string; onlineStatus: 0 | 1 }) {
  const scope = operationScope(input);
  const exhibit = await readExhibit(input);
  assertNodeAccount(input, scope.userId, scope.env);
  if (![0, 1].includes(input.onlineStatus)) throw new CliError('上下架状态无效', 'EXHIBIT_STATUS_INVALID');
  if (isThemeExhibit(exhibit)) {
    if (input.onlineStatus === 0)
      throw new CliError('主题不支持普通下架，请用 node theme use 切换当前主题', 'EXHIBIT_THEME_OFFLINE_UNSUPPORTED');
    return useNodeTheme(input);
  }
  if (input.onlineStatus === 1 && !exhibit.policies.some((p) => p.status === 1))
    throw new CliError(
      `展品缺少启用策略，请先 exhibit policy template list ${exhibit.presentableId} 或 exhibit policy set ${exhibit.presentableId} --policy-id <id> --on`,
      'EXHIBIT_ENABLED_POLICY_REQUIRED',
    );
  if (input.onlineStatus === 1) await assertExhibitAuthorized(input, exhibit.nodeId, exhibit.presentableId);
  if (exhibit.onlineStatus === input.onlineStatus)
    return { exhibitId: exhibit.presentableId, onlineStatus: exhibit.onlineStatus, reused: true };
  await writeExhibit(
    input,
    exhibit,
    { kind: 'exhibit-shelf', onlineStatus: input.onlineStatus, policyIds: [], previousIds: [] },
    { presentableId: exhibit.presentableId, onlineStatus: input.onlineStatus },
    input.apis?.shelf ?? ((p) => FServiceAPI.Exhibit.presentablesOnlineStatus(p as never)),
    (fresh) => fresh.onlineStatus === input.onlineStatus,
    input.onlineStatus === 1 ? (fresh) => assertExhibitAuthorized(input, fresh.nodeId, fresh.presentableId) : undefined,
  );
  return { exhibitId: exhibit.presentableId, onlineStatus: input.onlineStatus, reused: false };
}
/** Old unmarked add journals used trimmed compiler bytes; both stored hashes must prove that exact old request. */
function matchesAddedPolicyText(op: RemoteOperationSnapshot['operation'], policyText: string): boolean {
  if (digest(policyText) === op.policyTextSha256) return true;
  if (op.state !== 'sending' || op.policyAction !== 'add' || op.policyTextComparison !== undefined) return false;
  const previousText = policyText.trim();
  if (!previousText || digest(previousText) !== op.policyTextSha256) return false;
  return (
    digest({
      presentableId: op.targetId,
      addPolicies: [{ policyName: op.name, policyText: previousText, status: 1 }],
    }) === op.requestSha256
  );
}
async function verifyOperation(
  input: ExhibitInput,
  record: RemoteOperationSnapshot,
): Promise<CollectionOperationVerification> {
  const op = record.operation;
  if (op.kind === 'exhibit-collection-create' || op.kind === 'exhibit-collection-edit')
    return verifyExhibitCollectionOperation(input, record);
  if (op.kind === 'exhibit-edit') {
    if (op.editAction === 'theme-use') return verifyThemeOperation(input, record);
    if (op.editAction === 'info') return verifyExhibitInfoOperation(input, record);
    if (op.editAction === 'rewrite') return verifyExhibitRewriteOperation(input, record);
    if (op.editAction !== 'version' && op.editAction !== 'auto-update')
      throw new CliError('该展品编辑动作尚无恢复核验器，记录已保留', 'EXHIBIT_RECOVERY_UNSUPPORTED');
    const fresh = await readExhibit({ ...input, exhibitId: op.targetId });
    if (fresh.nodeId !== Number(op.sourceId))
      throw new CliError('恢复记录与线上节点不一致', 'EXHIBIT_RECOVERY_CONFLICT');
    const state = exhibitVersionState(fresh, op.editAction);
    return {
      confirmed:
        op.state === 'prepared' ||
        digest(state) === (op.state === 'rejected' ? op.previousStateSha256 : op.desiredStateSha256),
      exhibitId: fresh.presentableId,
    };
  }
  if (op.state === 'prepared') return { confirmed: true };
  if (op.state === 'rejected') {
    const fresh = await readExhibit({ ...input, exhibitId: op.targetId });
    return {
      confirmed: fresh.nodeId === Number(op.sourceId) && digest(fresh) === op.previousStateSha256,
      exhibitId: fresh.presentableId,
    };
  }
  const fresh = await readExhibit({ ...input, exhibitId: op.targetId });
  if (fresh.nodeId !== Number(op.sourceId)) throw new CliError('恢复记录与线上节点不一致', 'EXHIBIT_RECOVERY_CONFLICT');
  if (op.kind === 'exhibit-shelf')
    return { confirmed: fresh.onlineStatus === op.onlineStatus, exhibitId: fresh.presentableId };
  if (op.kind !== 'exhibit-policy') throw new CliError('不是展品操作记录', 'EXHIBIT_RECOVERY_INVALID');
  const matched =
    op.policyAction === 'set'
      ? fresh.policies.some((p) => p.policyId === op.policyIds[0] && p.status === op.policyStatus)
      : fresh.policies.filter(
          (p) =>
            !op.previousIds.includes(p.policyId) &&
            p.policyName === op.name &&
            p.policyText !== undefined &&
            matchesAddedPolicyText(op, p.policyText) &&
            p.status === 1,
        ).length === 1;
  return { confirmed: matched, exhibitId: fresh.presentableId };
}
/** Inspect account-scoped operations without writes by default; apply only closes precisely verified records. */
export async function recoverExhibit(input: ExhibitInput & { operationId?: string; apply?: boolean }) {
  const scope = operationScope(input);
  const recover = async () => {
    if (input.apply && (!input.operationId || !input.yes))
      throw new CliError('恢复收尾必须给操作ID及 --apply --yes', 'EXHIBIT_RECOVERY_CONFIRM_REQUIRED');
    const records = listRemoteOperations(scope).filter((r) => isExhibitRecoveryOperation(r.operation));
    if (!input.operationId)
      return {
        operations: records.map(({ operation: op }) => ({
          operationId: op.operationId,
          kind: op.kind,
          state: op.state,
          targetId: op.targetId,
          sourceId: op.sourceId,
        })),
      };
    const record = records.find((r) => r.operation.operationId === input.operationId);
    if (!record) throw new CliError('本账号及环境找不到此展品操作', 'EXHIBIT_RECOVERY_NOT_FOUND');
    const result = await verifyOperation(input, record);
    assertNodeAccount(input, scope.userId, scope.env);
    if (input.apply && result.confirmed) closeRemoteOperation(scope, record);
    return { operationId: record.operation.operationId, ...result, closed: Boolean(input.apply && result.confirmed) };
  };
  return input.apply ? withRemoteOperationsLock(scope, recover) : recover();
}

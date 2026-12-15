/**
 * 资源合集单品的上游合同查询、已有合同应用与旧记录恢复；新签约本期转浏览器。
 * 单品身份取完整目录的 itemId/resourceId，再连接 resolver 和乙方为合集的合同，不能信详情挂载对象猜身份。
 * 签约、合同应用映射和当前授权分别报告；pool 的合同排除与展品的策略排除不能混用。
 * 写入用账号/环境 remoteOperations 日志；collection publish resume <操作ID> 只核验并显式收尾，不重放请求。
 * 业务依据：engineering/产品设计/PHASE/合集/单品/03-编辑移除排序与授权状态.md。
 */
import semver from 'semver';
import { CliError } from '../../core/errors';
import { headlessPrompts } from '../../core/headlessInteraction';
import { FServiceAPI, ApiResponseError, classifyApiResponse } from '../../platform/api';
import { platformFailureMessage, platformResponseMessage } from '../../core/platformError';
import type { InteractionOptions } from '../../ports/interaction';
import { authorizationPlanDigest } from '../../local/remoteOperationPlans';
import {
  closeRemoteOperation,
  createRemoteOperation,
  markRemoteOperationRejected,
  markRemoteOperationSending,
  withRemoteOperationsLock,
  type RemoteOperationSnapshot,
} from '../../local/remoteOperations';
import { withProjectLock } from '../../local/lock';
import {
  contractResponseData,
  isContractId,
  querySubjectContracts,
  type ContractSubject,
} from '../authorization/contracts/facts';
import {
  parseAuthorizationState,
  poolAuthorizationExclusions,
  planAuthorizationApplication,
  type AuthorizationState,
} from '../authorization/contracts/application';
import { signingPoliciesFromInfo } from '../authorization/contracts/policies';
import {
  readContractSubjects,
  contractSubjectFromInfo,
  assertContractSubjectsUnchanged,
} from '../authorization/contracts/subjects';
import { verifySourceSigning } from '../authorization/contracts/sourceSign';
import { browserContractRequired } from '../authorization/browser';
import { resolveCollectionTarget } from './target';
import { readCollectionCatalogue, collectionCatalogueFingerprint, type CollectionCatalogueItem } from './catalogue';
import { assertCollectionManualWritable } from './manualWritable';
import {
  collectionOperationScope,
  collectionOperations,
  withCollectionOperationLock,
  assertNoCollectionOperationsPending,
  assertCollectionOperationActor,
} from './operations';
import type { CollectionItemApis } from './items';
const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const invalid = () => new CliError('合集单品授权详情、来源或合同映射不可信', 'COLLECTION_ITEM_AUTH_RESPONSE_INVALID');
export type CollectionItemAuthorizationApis = CollectionItemApis & {
  getItemDetail?: (params: Record<string, unknown>) => Promise<unknown>;
  setItemAuthorization?: (params: Record<string, unknown>) => Promise<unknown>;
  signContracts?: (params: Record<string, unknown>) => Promise<unknown>;
};
export type CollectionItemAuthorizationInput = InteractionOptions & {
  cwd: string;
  homeDir?: string;
  selector?: string;
  yes?: boolean;
  apis?: CollectionItemAuthorizationApis;
};

/** Join complete catalogue identity with strict collection-licensee contract facts, never the detail's ambiguous mount ID. */
export async function readCollectionItemAuthorization(input: CollectionItemAuthorizationInput & { itemId: string }) {
  if (!isContractId(input.itemId)) throw new CliError('请提供精确itemId', 'COLLECTION_ITEM_ID_INVALID');
  const target = await resolveCollectionTarget(input);
  const catalogue = await readCollectionCatalogue(
    target.resourceId,
    input.apis?.getDraftItems ?? ((params) => FServiceAPI.Resource.getCollectionItems_Draft(params as never)),
  );
  const item = catalogue.find((row) => row.itemId === input.itemId);
  if (!item || !isContractId(item.resourceId)) throw new CliError('目录草稿没有该单品', 'COLLECTION_ITEM_NOT_FOUND');
  const detail = contractResponseData(
    await (
      input.apis?.getItemDetail ?? ((params) => FServiceAPI.Resource.getCollectionItemDetail_Draft(params as never))
    )({ resourceId: target.resourceId, itemId: input.itemId }),
  );
  if (!object(detail) || detail.itemId !== item.itemId || !Array.isArray(detail.resolveResourceContracts))
    throw invalid();
  const ids: string[] = [];
  for (const row of detail.resolveResourceContracts) {
    if (!object(row) || !isContractId(row.resourceId) || ids.includes(row.resourceId)) throw invalid();
    ids.push(row.resourceId);
  }
  if (!ids.includes(item.resourceId)) throw invalid();
  const info = input.apis?.info ?? ((params) => FServiceAPI.Resource.info(params as never));
  const sourceResponse = await info({ resourceIdOrName: item.resourceId, isLoadLatestVersionInfo: 1 });
  const rootSubject = contractSubjectFromInfo(sourceResponse, item.resourceId);
  if (rootSubject.type !== 1) throw invalid();
  const subjects = [
    rootSubject,
    ...(await readContractSubjects(ids.filter((id) => id !== item.resourceId).sort(), info)),
  ];
  const contracts = await querySubjectContracts({
    subjects,
    licensee: { id: target.resourceId, type: 4 },
    query: input.apis?.batchContracts,
  });
  let state: AuthorizationState | undefined;
  try {
    state = parseAuthorizationState({
      rootResourceId: item.resourceId,
      resolver: detail.resolveResourceContracts,
      exclusions: poolAuthorizationExclusions(detail.resolveResourceContracts),
      contracts,
    });
  } catch (error) {
    if (!(error instanceof CliError) || error.code !== 'CONTRACT_APPLICATION_INVALID') throw error;
  }
  const raw = contractResponseData(sourceResponse);
  if (
    !object(raw) ||
    raw.resourceId !== item.resourceId ||
    typeof raw.latestVersion !== 'string' ||
    semver.valid(raw.latestVersion) !== raw.latestVersion
  )
    throw invalid();
  const fixedVersion =
    typeof detail.version === 'string' && semver.valid(detail.version) === detail.version ? detail.version : undefined;
  return {
    target,
    item,
    catalogue,
    contracts,
    subjects,
    state,
    upstreamIds: ids.filter((id) => id !== item.resourceId),
    version: fixedVersion ?? raw.latestVersion,
    fixedVersion,
    source: raw,
  };
}

/** Read contracts/application as well as the existing batchAuth presentation; never substitutes one for the other. */
export async function collectionItemAuthorizationStatus(input: CollectionItemAuthorizationInput & { itemId: string }) {
  const current = await readCollectionItemAuthorization(input);
  return {
    collectionId: current.target.resourceId,
    itemId: current.item.itemId,
    resourceId: current.item.resourceId,
    version: current.version,
    applicationKnown: !!current.state,
    contracts: current.contracts.map((contract) => {
      const application = current.state?.applications.find((row) => row.resourceId === contract.subjectId);
      return {
        ...contract,
        application: !application
          ? 'unknown'
          : application.valid.some((row) => row.contractId === contract.contractId)
            ? 'applied'
            : application.excluded.some((row) => row.contractId === contract.contractId)
              ? 'shelved'
              : 'unresolved',
        currentlyAuthorized: contract.authStatus === 1,
      };
    }),
  };
}

const projection = (current: Awaited<ReturnType<typeof readCollectionItemAuthorization>>) => ({
  collectionId: current.target.resourceId,
  itemId: current.item.itemId,
  sourceId: current.item.resourceId,
  version: current.version,
  catalogue: collectionCatalogueFingerprint(current.catalogue),
  state: current.state,
  subjects: current.subjects,
});

/** Apply a known current item contract. Pool never removes a policy-level exclusion. */
export async function applyCollectionItemContract(
  input: CollectionItemAuthorizationInput & { itemId: string; contractId: string },
) {
  const initialScope = collectionOperationScope(input);
  const initial = await readCollectionItemAuthorization(input);
  await assertCollectionManualWritable(initial.target, input.apis);
  return withCollectionOperationLock(input, initial.target.resourceId, async () => {
    assertCollectionOperationActor(input, initialScope);
    const before = await readCollectionItemAuthorization(input);
    await assertCollectionManualWritable(before.target, input.apis);
    assertCollectionOperationActor(input, initialScope);
    if (authorizationPlanDigest(projection(initial)) !== authorizationPlanDigest(projection(before)))
      throw new CliError('单品授权上下文已变化', 'COLLECTION_ITEM_CATALOGUE_CHANGED');
    if (!before.state) throw invalid();
    const contract = before.contracts.find((row) => row.contractId === input.contractId);
    if (!contract) throw new CliError('合同不属于当前合集/单品', 'CONTRACT_SELECTION_INVALID');
    const plan = planAuthorizationApplication({
      state: before.state,
      contract,
      kind: 'collection-item',
      action: 'apply',
    });
    if (!plan.changed) return { itemId: input.itemId, contractId: input.contractId, changed: false };
    await (input.prompts ?? headlessPrompts).confirmWrite(
      `将合集合同 ${contract.contractId} 应用于单品 ${input.itemId}\n仅移除该合同排除；不移除策略排除，不发布目录，不支付。`,
      input.yes,
      'stderr',
    );
    const fresh = await readCollectionItemAuthorization(input);
    await assertCollectionManualWritable(
      await resolveCollectionTarget({ ...input, selector: `id:${before.target.resourceId}` }),
      input.apis,
    );
    assertCollectionOperationActor(input, initialScope);
    assertNoCollectionOperationsPending(input, before.target.resourceId);
    if (
      authorizationPlanDigest(projection(before)) !== authorizationPlanDigest(projection(fresh)) ||
      !fresh.contracts.some((row) => row.contractId === contract.contractId && row.status === 0)
    )
      throw new CliError('确认期间单品或合同已变化', 'COLLECTION_ITEM_CATALOGUE_CHANGED');
    await assertContractSubjectsUnchanged(
      before.subjects,
      input.apis?.info ?? ((params) => FServiceAPI.Resource.info(params as never)),
    );
    assertCollectionOperationActor(input, initialScope);
    const body = {
      resourceId: before.target.resourceId,
      data: [{ itemId: input.itemId, removeAuthExcludedItems: plan.remove }],
    };
    const scope = initialScope;
    let operation = createRemoteOperation(scope, {
      kind: 'collection-item-auth',
      targetId: before.target.resourceId,
      targetType: 4,
      sourceId: input.itemId,
      policyIds: [contract.policyId],
      previousIds: [],
      requestSha256: authorizationPlanDigest(body),
      previousStateSha256: authorizationPlanDigest(before.state),
      desiredStateSha256: authorizationPlanDigest(plan.desired),
      authPlan: {
        context: {
          kind: 'collection-item',
          items: [{ itemId: input.itemId, resourceId: before.item.resourceId, version: before.version }],
        },
        action: 'apply',
        subjectId: contract.subjectId,
        subjectType: contract.subjectType,
        contractId: contract.contractId,
        policyId: contract.policyId,
        before: before.state,
        desired: plan.desired,
      },
    });
    operation = markRemoteOperationSending(scope, operation);
    const recovery = `collection publish resume ${operation.operation.operationId} --resource id:${before.target.resourceId}`;
    const unknown = (cause?: unknown) => {
      const reason = platformFailureMessage(cause, '');
      return new CliError(
        `单品应用结果未确认${reason ? `：${reason}` : ''}。请运行 ${recovery} 核验，勿重复应用`,
        'COLLECTION_ITEM_AUTH_UNKNOWN',
      );
    };
    const rejected = (reason: string, rejection: { ret: number; errCode: number }) => {
      try {
        markRemoteOperationRejected(scope, operation, rejection);
      } catch {
        return new CliError(
          `${reason}。本地记录未能标记为已拒绝，请运行 ${recovery} 核验`,
          'COLLECTION_ITEM_AUTH_UNKNOWN',
        );
      }
      return new CliError(`${reason}。请运行 ${recovery} 核验原记录`, 'COLLECTION_ITEM_AUTH_REJECTED');
    };
    const fallback = '平台明确拒绝单品授权修改';
    let response: unknown;
    try {
      response = await (
        input.apis?.setItemAuthorization ??
        ((params) => FServiceAPI.Resource.batchSetCollectionItemAuthorization_Draft(params as never))
      )(body);
    } catch (error) {
      if (error instanceof ApiResponseError && error.rejection)
        throw rejected(platformFailureMessage(error, fallback), error.rejection);
      throw unknown(error);
    }
    const outcome = classifyApiResponse(response);
    if (outcome.kind === 'rejected') {
      const { ret, errCode } = outcome;
      throw rejected(platformResponseMessage(response) ?? fallback, { ret, errCode });
    }
    if (outcome.kind !== 'success') throw unknown();
    try {
      contractResponseData(response);
      const after = await readCollectionItemAuthorization(input);
      await assertContractSubjectsUnchanged(
        before.subjects,
        input.apis?.info ?? ((params) => FServiceAPI.Resource.info(params as never)),
      );
      assertCollectionOperationActor(input, scope);
      if (
        after.item.resourceId !== before.item.resourceId ||
        after.version !== before.version ||
        authorizationPlanDigest(after.subjects) !== authorizationPlanDigest(before.subjects) ||
        !after.state ||
        authorizationPlanDigest(after.state) !== authorizationPlanDigest(plan.desired) ||
        collectionCatalogueFingerprint(after.catalogue) !== collectionCatalogueFingerprint(before.catalogue)
      )
        throw unknown();
      closeRemoteOperation(scope, operation);
      return {
        itemId: input.itemId,
        contractId: contract.contractId,
        changed: true,
        currentlyAuthorized: after.contracts.find((row) => row.contractId === contract.contractId)?.authStatus === 1,
      };
    } catch {
      throw unknown();
    }
  });
}

/** Resolve explicitly selected upstream policies for an existing item; signing and application remain separate. */
export async function resolveCollectionItemAuthorization(
  input: CollectionItemAuthorizationInput & { itemId: string; signPolicies?: readonly string[] },
) {
  const initialScope = collectionOperationScope(input);
  const before = await readCollectionItemAuthorization(input);
  await assertCollectionManualWritable(before.target, input.apis);
  assertCollectionOperationActor(input, initialScope);
  const choices = new Map<string, string>();
  for (const entry of input.signPolicies ?? []) {
    const parts = entry.split('=');
    if (
      parts.length !== 2 ||
      !isContractId(parts[0]) ||
      !isContractId(parts[1]) ||
      choices.has(parts[0]) ||
      !before.upstreamIds.includes(parts[0])
    )
      throw new CliError('上游签约映射无效或不属于当前单品', 'COLLECTION_ITEM_SIGN_POLICY_INVALID');
    choices.set(parts[0], parts[1]);
  }
  const plans: Array<{ sourceId: string; subjectType: 1 | 4; policyId: string; contractId: string }> = [];
  for (const sourceId of before.upstreamIds) {
    const subjectType = before.subjects.find((row) => row.id === sourceId)!.type;
    const active = before.contracts.filter((row) => row.subjectId === sourceId && row.status === 0);
    const explicit = choices.get(sourceId);
    const contract = active.find((row) => !explicit || row.policyId === explicit);
    if (contract) {
      plans.push({ sourceId, subjectType, policyId: contract.policyId, contractId: contract.contractId });
      continue;
    }
    throw browserContractRequired({
      licensee: { id: before.target.resourceId, type: 4 },
      subjects: [{ id: sourceId, type: subjectType }],
      env: initialScope.env,
    });
  }
  const results = [];
  for (const plan of plans) {
    const contractId = plan.contractId;
    try {
      results.push(await applyCollectionItemContract({ ...input, contractId }));
    } catch (error) {
      if (error instanceof CliError)
        throw new CliError(
          `合集合同 ${contractId} 已保留；单品应用未完成：${error.message}`,
          error.code === 'COLLECTION_ITEM_AUTH_REJECTED' || error.code === 'COLLECTION_ITEM_AUTH_UNKNOWN'
            ? error.code
            : 'COLLECTION_ITEM_SIGNED_APPLICATION_INCOMPLETE',
        );
      throw error;
    }
  }
  return { collectionId: before.target.resourceId, itemId: input.itemId, results };
}

/** Exact remote-operation recovery is independent from the author publish intent and never repeats requests. */
export async function recoverCollectionItemOperation(
  input: CollectionItemAuthorizationInput & { operationId: string; apply?: boolean },
) {
  const scope = collectionOperationScope(input);
  const target = await resolveCollectionTarget(input);
  assertCollectionOperationActor(input, scope);
  const record = collectionOperations(input, target.resourceId).find(
    (row) => row.operation.operationId === input.operationId,
  );
  if (!record) throw new CliError('当前账号/环境/合集没有此未决记录', 'COLLECTION_ITEM_RECOVERY_NOT_FOUND');
  if (input.apply && !input.yes)
    throw new CliError('恢复收尾必须 --apply --yes', 'COLLECTION_ITEM_RECOVERY_CONFIRM_REQUIRED');
  const verify = async () => {
    const op = record.operation;
    let confirmed = false;
    if (op.kind === 'collection-item-sign' && op.contractPlan?.context.kind === 'collection-item') {
      const expected: ContractSubject = { id: op.sourceId, type: op.contractPlan.subjectType };
      const info = input.apis?.info ?? ((params) => FServiceAPI.Resource.info(params as never));
      const [actual] = await readContractSubjects([op.sourceId], info);
      const revalidate = async () => {
        const current = await resolveCollectionTarget({ ...input, selector: `id:${target.resourceId}` });
        if (current.resourceId !== target.resourceId) throw invalid();
        const [subject] = await readContractSubjects([op.sourceId], info);
        if (subject!.type !== expected.type)
          throw new CliError('签约来源的类型与原记录不一致，未收尾', 'CONTRACT_SUBJECT_CHANGED');
      };
      const result =
        actual!.type !== expected.type
          ? { confirmed: false }
          : await verifySourceSigning({
              record,
              revalidate,
              read: () =>
                querySubjectContracts({
                  subjects: [expected],
                  licensee: { id: target.resourceId, type: 4 },
                  query: input.apis?.batchContracts,
                }),
              readPolicies: async () => {
                const response = await info({ resourceIdOrName: op.sourceId, isLoadPolicyInfo: 1 });
                // Recovery-only: a policy response of another type supplies no provable policy for this journal.
                // This is unconfirmed recovery, not a claim that the resource has no policies.
                if (contractSubjectFromInfo(response, op.sourceId).type !== expected.type) return [];
                return signingPoliciesFromInfo(response, op.sourceId);
              },
            });
      confirmed = result.confirmed;
    } else if (op.kind === 'collection-item-auth' && op.authPlan?.context.kind === 'collection-item') {
      const context = op.authPlan.context.items[0]!;
      const current = await readCollectionItemAuthorization({ ...input, itemId: context.itemId! });
      await assertContractSubjectsUnchanged(
        current.subjects,
        input.apis?.info ?? ((params) => FServiceAPI.Resource.info(params as never)),
      );
      confirmed =
        current.item.resourceId === context.resourceId &&
        current.version === context.version &&
        current.subjects.some((row) => row.id === op.authPlan!.subjectId && row.type === op.authPlan!.subjectType) &&
        (op.state === 'prepared' ||
          (!!current.state &&
            authorizationPlanDigest(current.state) ===
              (op.state === 'rejected' ? op.previousStateSha256 : op.desiredStateSha256)));
    } else if (op.kind === 'collection-item-add') confirmed = await verifyCollectionItemAdd(input, record);
    assertCollectionOperationActor(input, scope);
    if (input.apply && confirmed) closeRemoteOperation(scope, record);
    return {
      operationId: op.operationId,
      kind: op.kind,
      state: op.state,
      confirmed,
      closed: Boolean(input.apply && confirmed),
      ...(op.itemAddOutcome ? { itemAddOutcome: op.itemAddOutcome } : {}),
    };
  };
  // Reuse lock order but allow this exact pending record to be inspected/closed.
  return input.apply
    ? withProjectLock(input.cwd, () => withRemoteOperationsLock(scope, verify), 'collection-item-recover')
    : verify();
}

/** Prove the persisted reply partition against the full directory and added-item contracts without replaying the POST. */
export async function verifyCollectionItemAdd(
  input: CollectionItemAuthorizationInput,
  record: RemoteOperationSnapshot,
  observedCatalogue?: readonly CollectionCatalogueItem[],
): Promise<boolean> {
  const op = record.operation,
    plan = op.itemAddPlan;
  if (op.kind !== 'collection-item-add' || !plan) throw invalid();
  // Historical plans without a type remain readable, but cannot prove an exact contract tuple or be closed.
  if (plan.items.some((item) => item.requiredContracts.some((contract) => contract.subjectType === undefined)))
    return false;
  const target = await resolveCollectionTarget({ ...input, selector: `id:${op.targetId}` });
  const after =
    observedCatalogue ??
    (await readCollectionCatalogue(
      target.resourceId,
      input.apis?.getDraftItems ?? ((params) => FServiceAPI.Resource.getCollectionItems_Draft(params as never)),
    ));
  if (op.state === 'prepared') return true;
  if (op.state === 'rejected')
    return (
      authorizationPlanDigest(
        after.map(({ itemId, resourceId, itemTitle, sortId }) => ({ itemId, resourceId, itemTitle, sortId })),
      ) === op.previousStateSha256
    );
  const oldIds = new Set(plan.before.map((row) => row.itemId));
  const retained = after.filter((row) => oldIds.has(row.itemId));
  if (
    authorizationPlanDigest(
      retained.map(({ itemId, resourceId, itemTitle }) => ({ itemId, resourceId, itemTitle })),
    ) !==
    authorizationPlanDigest(plan.before.map(({ itemId, resourceId, itemTitle }) => ({ itemId, resourceId, itemTitle })))
  )
    return false;
  const newRows = after.filter((row) => !oldIds.has(row.itemId));
  const outcome = op.itemAddOutcome;
  const expectedAdded = outcome ? outcome.added : plan.items;
  const expectedUnchanged = outcome?.unchanged ?? [];
  if (newRows.length !== expectedAdded.length + expectedUnchanged.length) return false;
  for (const item of expectedUnchanged) {
    const matches = newRows.filter((row) => row.resourceId === item.resourceId);
    if (matches.length !== 1 || matches[0]!.itemId !== item.itemId || matches[0]!.itemTitle !== item.itemTitle)
      return false;
  }
  if (outcome?.failed.some((item) => after.some((row) => row.resourceId === item.resourceId))) return false;
  for (const expected of expectedAdded) {
    const item = plan.items.find((row) => row.resourceId === expected.resourceId);
    if (!item) return false;
    const added = newRows;
    const matches = added.filter((row) => row.resourceId === item.resourceId && row.itemTitle === item.itemTitle);
    if (matches.length !== 1) return false;
    if (!item.requiredContracts.length) continue;
    // New entries have no CLI-generated exclusions: verify actual resolver still classifies their contracts correctly.
    const detail = contractResponseData(
      await (
        input.apis?.getItemDetail ?? ((params) => FServiceAPI.Resource.getCollectionItemDetail_Draft(params as never))
      )({ resourceId: target.resourceId, itemId: matches[0]!.itemId }),
    );
    if (!object(detail) || detail.itemId !== matches[0]!.itemId || !Array.isArray(detail.resolveResourceContracts))
      return false;
    if (
      authorizationPlanDigest(poolAuthorizationExclusions(detail.resolveResourceContracts)) !==
      authorizationPlanDigest(item.authExcludedItems)
    )
      return false;
    const expectedSubjects: ContractSubject[] = [
      { id: item.resourceId, type: 1 as const },
      ...item.requiredContracts.map((contract) => ({ id: contract.subjectId, type: contract.subjectType! })),
    ].filter((subject, index, all) => all.findIndex((other) => other.id === subject.id) === index);
    const actualSubjects = await readContractSubjects(
      expectedSubjects.map((subject) => subject.id),
      input.apis?.info ?? ((params) => FServiceAPI.Resource.info(params as never)),
    );
    if (actualSubjects.some((subject, index) => subject.type !== expectedSubjects[index]!.type)) return false;
    const contracts = await querySubjectContracts({
      subjects: expectedSubjects,
      licensee: { id: target.resourceId, type: 4 },
      query: input.apis?.batchContracts,
    });
    await assertContractSubjectsUnchanged(
      expectedSubjects,
      input.apis?.info ?? ((params) => FServiceAPI.Resource.info(params as never)),
    );
    const state = parseAuthorizationState({
      rootResourceId: item.resourceId,
      resolver: detail.resolveResourceContracts,
      exclusions: poolAuthorizationExclusions(detail.resolveResourceContracts),
      contracts,
    });
    for (const required of item.requiredContracts) {
      if (
        !contracts.some(
          (contract) =>
            contract.contractId === required.contractId &&
            contract.subjectId === required.subjectId &&
            contract.subjectType === required.subjectType &&
            contract.policyId === required.policyId &&
            contract.status === 0,
        )
      )
        return false;
      if (
        !state.applications
          .find((row) => row.resourceId === required.subjectId)
          ?.valid.some(
            (contract) => contract.contractId === required.contractId && contract.policyId === required.policyId,
          )
      )
        return false;
    }
  }
  return true;
}

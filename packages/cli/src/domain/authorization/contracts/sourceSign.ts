/** 已有对象仅复用精确主体/策略的生效合同；缺合同转浏览器，旧日志恢复保留。 */
import { CliError } from '../../../core/errors';
import type { InteractionOptions } from '../../../ports/interaction';
import { authorizationPlanDigest } from '../../../local/remoteOperationPlans';
import type { RemoteOperationScope, RemoteOperationSnapshot } from '../../../local/remoteOperations';
import { browserContractRequired } from '../browser';
import { querySubjectContracts, type ContractSubject, type ContractLicensee, type ContractQuery } from './facts';
import type { SigningPolicy } from './policies';

export type SourceSignContext =
  | { kind: 'exhibit'; exhibitId: string; rootResourceId: string; rootSubjectType: 1 | 4; version: string }
  | { kind: 'collection-item'; items: Array<{ itemId?: string; resourceId: string; version: string }> };
export type SourceSigningApis = { contracts?: ContractQuery; signContracts?: ContractQuery };
/** Caller owns account/object locks and the complete context snapshot; do not nest locks in reverse order. */
export async function signSourceContract(
  input: InteractionOptions & {
    scope: RemoteOperationScope;
    licensee: ContractLicensee & { type: 2 | 4 };
    subject: ContractSubject;
    context: SourceSignContext;
    policyId: string;
    yes?: boolean;
    readPolicies: () => Promise<SigningPolicy[]>;
    revalidate: () => Promise<void>;
    apis?: SourceSigningApis;
    assertActor: () => void;
    verifySubject: () => Promise<void>;
  },
) {
  const read = () =>
    querySubjectContracts({ subjects: [input.subject], licensee: input.licensee, query: input.apis?.contracts });
  input.assertActor();
  await input.revalidate();
  const before = await read();
  const active = before.filter((row) => row.status === 0 && row.policyId === input.policyId);
  if (active.length > 1)
    throw new CliError('同策略有多份生效合同，无法唯一选择；请查看合同列表后明确处理', 'CONTRACT_SELECTION_AMBIGUOUS');
  if (active[0]) {
    await input.verifySubject();
    input.assertActor();
    return { contract: active[0], reused: true };
  }
  throw browserContractRequired({ licensee: input.licensee, subjects: [input.subject], env: input.scope.env });
}

/** A saved exact ID proves creation even after termination; no-ID recovery remains unique and conservative. */
export async function verifySourceSigning(input: {
  record: RemoteOperationSnapshot;
  read: () => ReturnType<typeof querySubjectContracts>;
  revalidate: () => Promise<void>;
  readPolicies: () => Promise<SigningPolicy[]>;
}) {
  const op = input.record.operation,
    plan = op.contractPlan;
  if (!plan) throw new CliError('签约记录缺少精确上下文', 'CONTRACT_RECOVERY_INVALID');
  await input.revalidate();
  if (op.state === 'prepared') return { confirmed: true };
  const contracts = await input.read();
  await input.revalidate();
  if (op.state === 'rejected')
    return {
      confirmed:
        contracts.length === op.previousIds.length && contracts.every((row) => op.previousIds.includes(row.contractId)),
    };
  if (plan.contractId) {
    const contract = contracts.find((row) => row.contractId === plan.contractId && row.policyId === op.policyIds[0]);
    return { confirmed: !!contract, ...(contract ? { contractId: contract.contractId } : {}) };
  }
  const policy = (await input.readPolicies()).find((row) => row.policyId === op.policyIds[0]);
  if (!policy || authorizationPlanDigest(policy.policyText) !== plan.policyTextSha256) return { confirmed: false };
  const found = contracts.filter((row) => row.policyId === op.policyIds[0] && !op.previousIds.includes(row.contractId));
  return { confirmed: found.length === 1, ...(found.length === 1 ? { contractId: found[0]!.contractId } : {}) };
}

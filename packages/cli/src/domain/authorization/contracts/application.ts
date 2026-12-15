/** Contract application mappings are stable facts; current authorization/FSM state is reported separately. */
import { CliError } from '../../../core/errors';
import { isContractId, type ContractFact } from './facts';

export type AuthorizationExclusion = {
  resourceId: string;
  excludedType: 'contractId' | 'policyId';
  excludedValue: string;
};
export type AppliedContract = { contractId: string; policyId: string };
export type AuthorizationApplication = { resourceId: string; valid: AppliedContract[]; excluded: AppliedContract[] };
export type AuthorizationState = { exclusions: AuthorizationExclusion[]; applications: AuthorizationApplication[] };
const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const key = (value: AuthorizationExclusion) => `${value.resourceId}/${value.excludedType}/${value.excludedValue}`;
const invalid = (): never => {
  throw new CliError('合同应用映射不完整或身份不可信，未执行应用写入', 'CONTRACT_APPLICATION_INVALID');
};

/** Parse generated wire entries exactly; unknown kinds cannot silently disappear from a later delta. */
export function parseAuthorizationExclusions(raw: unknown): AuthorizationExclusion[] {
  if (!Array.isArray(raw)) return invalid();
  const seen = new Set<string>();
  return raw
    .map((value) => {
      if (
        !record(value) ||
        !isContractId(value.resourceId) ||
        !isContractId(value.excludedValue) ||
        (value.excludedType !== 'contractId' && value.excludedType !== 'policyId') ||
        Object.keys(value).some((field) => !['resourceId', 'excludedType', 'excludedValue'].includes(field))
      )
        return invalid();
      const result: AuthorizationExclusion = {
        resourceId: value.resourceId,
        excludedType: value.excludedType,
        excludedValue: value.excludedValue,
      };
      if (seen.has(key(result))) return invalid();
      seen.add(key(result));
      return result;
    })
    .sort((a, b) => compare(key(a), key(b)));
}

/** Join resolver IDs to independently queried exact licensee tuples rather than trusting display DTOs. */
export function parseAuthorizationState(input: {
  rootResourceId: string;
  resolver: unknown;
  exclusions: unknown;
  contracts: readonly ContractFact[];
}): AuthorizationState {
  if (!isContractId(input.rootResourceId) || !Array.isArray(input.resolver)) return invalid();
  const facts = new Map(input.contracts.map((contract) => [contract.contractId, contract]));
  if (facts.size !== input.contracts.length) return invalid();
  const resources = new Set<string>();
  const applications = input.resolver
    .map((row) => {
      if (
        !record(row) ||
        !isContractId(row.resourceId) ||
        resources.has(row.resourceId) ||
        !Array.isArray(row.validContracts) ||
        !Array.isArray(row.excludedContracts)
      )
        return invalid();
      resources.add(row.resourceId);
      const seen = new Set<string>();
      const parse = (raw: unknown[]): AppliedContract[] =>
        raw
          .map((value) => {
            if (
              !record(value) ||
              !isContractId(value.contractId) ||
              !isContractId(value.policyId) ||
              seen.has(value.contractId)
            )
              return invalid();
            const fact = facts.get(value.contractId);
            if (!fact || fact.subjectId !== row.resourceId || fact.policyId !== value.policyId) return invalid();
            seen.add(value.contractId);
            return { contractId: value.contractId, policyId: value.policyId };
          })
          .sort((a, b) => compare(a.contractId, b.contractId) || compare(a.policyId, b.policyId));
      return { resourceId: row.resourceId, valid: parse(row.validContracts), excluded: parse(row.excludedContracts) };
    })
    .sort((a, b) => compare(a.resourceId, b.resourceId));
  if (!resources.has(input.rootResourceId)) return invalid();
  const exclusions = parseAuthorizationExclusions(input.exclusions);
  if (exclusions.some((item) => !resources.has(item.resourceId))) return invalid();
  return { exclusions, applications };
}

/** Pool detail has no authoritative root table: retain and validate each resolver's own exclusion table. */
export function poolAuthorizationExclusions(resolver: unknown): AuthorizationExclusion[] {
  if (!Array.isArray(resolver)) return invalid();
  const all: AuthorizationExclusion[] = [];
  for (const row of resolver) {
    if (!record(row) || !isContractId(row.resourceId)) return invalid();
    const values = parseAuthorizationExclusions(row.authExcludedItems);
    if (values.some((item) => item.resourceId !== row.resourceId)) return invalid();
    all.push(...values);
  }
  return parseAuthorizationExclusions(all);
}

/** Mirror the two microfrontend generators, including exhibit policy-level collateral effects. */
export function planAuthorizationApplication(input: {
  state: AuthorizationState;
  contract: ContractFact;
  kind: 'exhibit' | 'collection-item';
  action: 'apply' | 'shelve';
}) {
  const { state, contract, kind, action } = input;
  const row = state.applications.find((item) => item.resourceId === contract.subjectId);
  if (
    !row ||
    contract.status !== 0 ||
    ![...row.valid, ...row.excluded].some(
      (item) => item.contractId === contract.contractId && item.policyId === contract.policyId,
    )
  )
    return invalid();
  const contractExclusion: AuthorizationExclusion = {
    resourceId: contract.subjectId,
    excludedType: 'contractId',
    excludedValue: contract.contractId,
  };
  const policyExclusion: AuthorizationExclusion = {
    resourceId: contract.subjectId,
    excludedType: 'policyId',
    excludedValue: contract.policyId,
  };
  const blockedByPolicy = state.exclusions.some((item) => key(item) === key(policyExclusion));
  if (
    action === 'apply' &&
    row.excluded.some((item) => item.contractId === contract.contractId) &&
    !blockedByPolicy &&
    !state.exclusions.some((item) => key(item) === key(contractExclusion))
  )
    return invalid();
  if (kind === 'collection-item' && action === 'apply' && blockedByPolicy)
    throw new CliError(
      '该合同仍被策略级排除阻挡；合集仅调整合同排除，不删除策略排除',
      'CONTRACT_POLICY_EXCLUSION_CONFLICT',
    );
  const remove = action === 'apply' ? [contractExclusion, ...(kind === 'exhibit' ? [policyExclusion] : [])] : [];
  const append =
    action === 'shelve' && !state.exclusions.some((item) => key(item) === key(contractExclusion))
      ? [contractExclusion]
      : [];
  const exclusions = parseAuthorizationExclusions([
    ...state.exclusions.filter((item) => !remove.some((other) => key(other) === key(item))),
    ...append,
  ]);
  const members = [...row.valid, ...row.excluded];
  const affectedContractIds = members
    .filter(
      (item) =>
        item.contractId === contract.contractId ||
        (action === 'apply' &&
          kind === 'exhibit' &&
          blockedByPolicy &&
          item.policyId === contract.policyId &&
          !exclusions.some(
            (other) =>
              other.excludedType === 'contractId' &&
              other.excludedValue === item.contractId &&
              other.resourceId === contract.subjectId,
          )),
    )
    .map((item) => item.contractId)
    .sort(compare);
  const valid: AppliedContract[] = [],
    excluded: AppliedContract[] = [];
  for (const member of members) {
    const wasExcluded = row.excluded.some((item) => item.contractId === member.contractId);
    const affected = affectedContractIds.includes(member.contractId);
    const isExcluded = affected
      ? exclusions.some(
          (item) =>
            item.resourceId === contract.subjectId &&
            ((item.excludedType === 'contractId' && item.excludedValue === member.contractId) ||
              (item.excludedType === 'policyId' && item.excludedValue === member.policyId)),
        )
      : wasExcluded;
    (isExcluded ? excluded : valid).push(member);
  }
  const byContract = (a: AppliedContract, b: AppliedContract) =>
    compare(a.contractId, b.contractId) || compare(a.policyId, b.policyId);
  const desired: AuthorizationState = {
    exclusions,
    applications: state.applications.map((item) =>
      item.resourceId === row.resourceId
        ? { resourceId: row.resourceId, valid: valid.sort(byContract), excluded: excluded.sort(byContract) }
        : item,
    ),
  };
  return { append, remove, affectedContractIds, desired, changed: JSON.stringify(state) !== JSON.stringify(desired) };
}

import { describe, expect, it } from 'vitest';
import {
  parseAuthorizationState,
  planAuthorizationApplication,
} from '../../../src/domain/authorization/contracts/application';
import type { ContractFact } from '../../../src/domain/authorization/contracts/facts';

const contracts: ContractFact[] = [
  {
    contractId: 'c1',
    subjectId: 'root',
    subjectType: 1,
    licenseeId: '12',
    licenseeIdentityType: 2,
    policyId: 'p1',
    status: 0,
    authStatus: 128,
  },
  {
    contractId: 'c2',
    subjectId: 'root',
    subjectType: 1,
    licenseeId: '12',
    licenseeIdentityType: 2,
    policyId: 'p1',
    status: 0,
    authStatus: 1,
  },
  {
    contractId: 'c3',
    subjectId: 'root',
    subjectType: 1,
    licenseeId: '12',
    licenseeIdentityType: 2,
    policyId: 'p2',
    status: 0,
    authStatus: 1,
  },
];
const exclusion = (type: 'contractId' | 'policyId', value: string) => ({
  resourceId: 'root',
  excludedType: type,
  excludedValue: value,
});
const state = () =>
  parseAuthorizationState({
    rootResourceId: 'root',
    contracts,
    exclusions: [exclusion('policyId', 'p1'), exclusion('contractId', 'c1'), exclusion('contractId', 'c3')],
    resolver: [
      {
        resourceId: 'root',
        validContracts: [],
        excludedContracts: contracts.map((c) => ({ contractId: c.contractId, policyId: c.policyId })),
        authExcludedItems: [],
      },
    ],
  });

describe('contract application is distinct from authorization and payment', () => {
  it('exhibit apply removes this contract and its policy exclusion, exposing the other same-policy contract too', () => {
    const plan = planAuthorizationApplication({
      state: state(),
      contract: contracts[0]!,
      kind: 'exhibit',
      action: 'apply',
    });
    expect(plan.remove).toEqual([exclusion('contractId', 'c1'), exclusion('policyId', 'p1')]);
    expect(plan.affectedContractIds).toEqual(['c1', 'c2']);
    expect(plan.desired.exclusions).toEqual([exclusion('contractId', 'c3')]);
    expect(plan.desired.applications[0]?.valid).toEqual([
      { contractId: 'c1', policyId: 'p1' },
      { contractId: 'c2', policyId: 'p1' },
    ]);
  });
  it('pool apply refuses a remaining policy blocker without removing it', () => {
    expect(() =>
      planAuthorizationApplication({
        state: state(),
        contract: contracts[0]!,
        kind: 'collection-item',
        action: 'apply',
      }),
    ).toThrowError(expect.objectContaining({ code: 'CONTRACT_POLICY_EXCLUSION_CONFLICT' }));
  });
  it('cannot turn an unexplained excluded resolver member into an applied contract by sending an empty delta', () => {
    const before = parseAuthorizationState({
      rootResourceId: 'root',
      contracts,
      exclusions: [],
      resolver: [
        {
          resourceId: 'root',
          validContracts: [],
          excludedContracts: [{ contractId: 'c1', policyId: 'p1' }],
          authExcludedItems: [],
        },
      ],
    });
    expect(() =>
      planAuthorizationApplication({ state: before, contract: contracts[0]!, kind: 'exhibit', action: 'apply' }),
    ).toThrowError(expect.objectContaining({ code: 'CONTRACT_APPLICATION_INVALID' }));
  });
  it('pool apply changes only the chosen contract, preserving unrelated exclusions', () => {
    const before = parseAuthorizationState({
      rootResourceId: 'root',
      contracts,
      exclusions: [exclusion('contractId', 'c1'), exclusion('contractId', 'c3')],
      resolver: [
        {
          resourceId: 'root',
          validContracts: [{ contractId: 'c2', policyId: 'p1' }],
          excludedContracts: [
            { contractId: 'c1', policyId: 'p1' },
            { contractId: 'c3', policyId: 'p2' },
          ],
          authExcludedItems: [],
        },
      ],
    });
    const plan = planAuthorizationApplication({
      state: before,
      contract: contracts[0]!,
      kind: 'collection-item',
      action: 'apply',
    });
    expect(plan.remove).toEqual([exclusion('contractId', 'c1')]);
    expect(plan.desired.exclusions).toEqual([exclusion('contractId', 'c3')]);
    expect(plan.affectedContractIds).toEqual(['c1']);
  });
  it('shelving adds a real contract ID and preserves the other contracts', () => {
    const before = parseAuthorizationState({
      rootResourceId: 'root',
      contracts,
      exclusions: [],
      resolver: [
        {
          resourceId: 'root',
          validContracts: contracts.map((c) => ({ contractId: c.contractId, policyId: c.policyId })),
          excludedContracts: [],
          authExcludedItems: [],
        },
      ],
    });
    const plan = planAuthorizationApplication({
      state: before,
      contract: contracts[0]!,
      kind: 'exhibit',
      action: 'shelve',
    });
    expect(plan.append).toEqual([exclusion('contractId', 'c1')]);
    expect(plan.desired.applications[0]?.valid).toEqual([
      { contractId: 'c2', policyId: 'p1' },
      { contractId: 'c3', policyId: 'p2' },
    ]);
  });
  it.each([
    ['missing root', [], []],
    [
      'duplicate root',
      [
        { resourceId: 'root', validContracts: [], excludedContracts: [] },
        { resourceId: 'root', validContracts: [], excludedContracts: [] },
      ],
      [],
    ],
    [
      'foreign contract',
      [{ resourceId: 'root', validContracts: [{ contractId: 'foreign', policyId: 'p1' }], excludedContracts: [] }],
      [],
    ],
    [
      'wrong policy',
      [{ resourceId: 'root', validContracts: [{ contractId: 'c1', policyId: 'wrong' }], excludedContracts: [] }],
      [],
    ],
    [
      'overlapping applications',
      [
        {
          resourceId: 'root',
          validContracts: [{ contractId: 'c1', policyId: 'p1' }],
          excludedContracts: [{ contractId: 'c1', policyId: 'p1' }],
        },
      ],
      [],
    ],
    [
      'unknown exclusion type',
      [{ resourceId: 'root', validContracts: [], excludedContracts: [] }],
      [{ resourceId: 'root', excludedType: 'versionId', excludedValue: 'c1' }],
    ],
    [
      'duplicate exclusion',
      [{ resourceId: 'root', validContracts: [], excludedContracts: [] }],
      [exclusion('contractId', 'c1'), exclusion('contractId', 'c1')],
    ],
  ])('rejects %s instead of silently planning a write', (_name, resolver, exclusions) => {
    expect(() => parseAuthorizationState({ rootResourceId: 'root', contracts, resolver, exclusions })).toThrowError(
      expect.objectContaining({ code: 'CONTRACT_APPLICATION_INVALID' }),
    );
  });
});

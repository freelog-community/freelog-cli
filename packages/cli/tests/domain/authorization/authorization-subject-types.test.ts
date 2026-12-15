import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { headlessPrompts } from '../../../src/core/headlessInteraction';
import { loginAccount } from '../../../src/domain/account/login';
import { recoverCollectionItemOperation } from '../../../src/domain/collection/itemAuthorization';
import { executeCollectionItemSigning, planCollectionItemSigning } from '../../../src/domain/collection/itemSigning';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { authorizationPlanDigest } from '../../../src/local/remoteOperationPlans';
import {
  createRemoteOperation,
  listRemoteOperations,
  markRemoteOperationSending,
  remoteOperationsDirectory,
} from '../../../src/local/remoteOperations';

const ok = (data: unknown) => ({ ret: 0, errCode: 0, data });
const policies = [{ policyId: 'policy', policyName: 'Terms', policyText: 'FOR PUBLIC', status: 1 }];
type Fact = {
  contractId: string;
  subjectId: string;
  subjectType: 1 | 4;
  policyId: string;
  licenseeId: string | number;
  licenseeIdentityType: 2 | 4;
  status: number;
  authStatus: number;
};

// Independent expectations: actual source info owns subjectType; neither the item root type nor licensee type determines it.
describe('upstream subject type is preserved for both exact licensees', () => {
  let cwd: string, homeDir: string;
  beforeEach(async () => {
    cwd = mkdtempSync(path.join(os.tmpdir(), 'upstream-type-cwd-'));
    homeDir = mkdtempSync(path.join(os.tmpdir(), 'upstream-type-home-'));
    applyCliEnv({ flag: 'test' });
    await loginAccount({
      cwd,
      homeDir,
      loginName: 'alice',
      password: 'synthetic',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 'synthetic' } }),
    });
  });
  afterEach(() => {
    resetEnvForTests();
    rmSync(cwd, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
  });

  for (const bad of [
    { resourceId: 'upstream' },
    { resourceId: 'upstream', subjectType: 2 },
    { resourceId: 'another', subjectType: 4 },
  ]) {
    it(`rejects unproven upstream info before a contract query: ${JSON.stringify(bad)}`, async () => {
      const query = vi.fn(async () => ok([]));
      const sign = vi.fn();
      await expect(
        planCollectionItemSigning({
          cwd,
          homeDir,
          collectionId: 'collection',
          candidates: [{ resourceId: 'single', version: '1.0.0', upcasts: ['upstream'] }],
          signPolicies: ['upstream=policy'],
          apis: { info: async () => ok({ ...bad, policies }), batchContracts: query, signContracts: sign },
        }),
      ).rejects.toMatchObject({ code: 'CONTRACT_SUBJECT_RESPONSE_INVALID' });
      expect(query).not.toHaveBeenCalled();
      expect(sign).not.toHaveBeenCalled();
    });
  }

  it('reuses an existing collection4 upstream contract without a new signature', async () => {
    const existing: Fact = {
      contractId: 'known',
      subjectId: 'upstream',
      subjectType: 4,
      policyId: 'policy',
      licenseeId: 'collection',
      licenseeIdentityType: 4,
      status: 0,
      authStatus: 128,
    };
    const signContracts = vi.fn();
    const input = {
      cwd,
      homeDir,
      collectionId: 'collection',
      candidates: [{ resourceId: 'single', version: '1.0.0', upcasts: ['upstream'] }],
      apis: {
        info: async () => ok({ resourceId: 'upstream', subjectType: 4 }),
        batchContracts: async () => ok([existing]),
        signContracts,
      },
    };
    const plan = await planCollectionItemSigning(input);
    expect(
      await executeCollectionItemSigning({
        ...input,
        plan,
        revalidate: async () => {},
        scope: { env: 'test', userId: 7, homeDir },
      }),
    ).toEqual([existing]);
    expect(signContracts).not.toHaveBeenCalled();
    expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
  });

  it('a type change after the collection plan sends zero signatures', async () => {
    let type: 1 | 4 = 4;
    const signContracts = vi.fn();
    const input = {
      cwd,
      homeDir,
      yes: true,
      collectionId: 'collection',
      signPolicies: ['upstream=policy'],
      candidates: [{ resourceId: 'single', version: '1.0.0', upcasts: ['upstream'] }],
      prompts: {
        ...headlessPrompts,
        confirmWrite: async () => {
          type = 1;
          return 'confirmed';
        },
      },
      apis: {
        info: async () => ok({ resourceId: 'upstream', subjectType: type, policies }),
        batchContracts: async () =>
          ok([
            {
              contractId: 'known',
              subjectId: 'upstream',
              subjectType: 4,
              policyId: 'policy',
              licenseeId: 'collection',
              licenseeIdentityType: 4,
              status: 0,
              authStatus: 128,
            },
          ]),
        signContracts,
      },
    };
    const plan = await planCollectionItemSigning(input);
    type = 1;
    await expect(
      executeCollectionItemSigning({
        ...input,
        plan,
        revalidate: async () => {},
        scope: { env: 'test', userId: 7, homeDir },
      }),
    ).rejects.toMatchObject({ code: 'CONTRACT_SUBJECT_CHANGED' });
    expect(signContracts).not.toHaveBeenCalled();
    expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
  });

  for (const state of ['prepared', 'sending'] as const) {
    it(`legacy ${state} add plans missing required subject type remain unconfirmed and byte-identical`, async () => {
      const scope = { env: 'test' as const, userId: 7, homeDir };
      const items = [{ resourceId: 'single', itemTitle: 'Single', authExcludedItems: [], requiredContracts: [] }];
      const record = createRemoteOperation(scope, {
        kind: 'collection-item-add',
        targetId: 'collection',
        targetType: 4,
        sourceId: 'collection',
        policyIds: [],
        previousIds: [],
        requestSha256: authorizationPlanDigest({}),
        previousStateSha256: authorizationPlanDigest([]),
        desiredStateSha256: authorizationPlanDigest(items),
        itemAddPlan: { before: [], items },
      });
      const legacyItems = [
        { ...items[0]!, requiredContracts: [{ subjectId: 'upstream', contractId: 'known', policyId: 'policy' }] },
      ];
      const legacy = {
        ...record.operation,
        state,
        itemAddPlan: { before: [], items: legacyItems },
        desiredStateSha256: authorizationPlanDigest(legacyItems),
      };
      const file = path.join(remoteOperationsDirectory(scope), `${record.operation.operationId}.json`);
      const bytes = JSON.stringify(legacy);
      writeFileSync(file, bytes);
      const result = await recoverCollectionItemOperation({
        cwd,
        homeDir,
        selector: 'id:collection',
        operationId: record.operation.operationId,
        apply: true,
        yes: true,
        apis: {
          info: async () =>
            ok({
              resourceId: 'collection',
              resourceName: 'alice/collection',
              resourceTypeCode: 'CT001',
              userId: 7,
              subjectType: 4,
              status: 0,
            }),
        },
      });
      expect(result).toMatchObject({ confirmed: false, closed: false });
      expect(readFileSync(file, 'utf8')).toBe(bytes);
    });
  }

  it('does not rewrite or close the old sending plan that sent a real collection upstream as type1', async () => {
    const scope = { env: 'test' as const, userId: 7, homeDir };
    const record = markRemoteOperationSending(
      scope,
      createRemoteOperation(scope, {
        kind: 'collection-item-sign',
        targetId: 'collection',
        targetType: 4,
        sourceId: 'upstream',
        policyIds: ['policy'],
        previousIds: [],
        requestSha256: authorizationPlanDigest({}),
        contractPlan: {
          context: { kind: 'collection-item', items: [{ resourceId: 'single', version: '1.0.0' }] },
          subjectType: 1,
          policyTextSha256: authorizationPlanDigest('FOR PUBLIC'),
        },
      }),
    );
    const file = path.join(remoteOperationsDirectory(scope), `${record.operation.operationId}.json`);
    const bytes = readFileSync(file, 'utf8');
    const query = vi.fn(async () => ok([]));
    expect(
      await recoverCollectionItemOperation({
        cwd,
        homeDir,
        selector: 'id:collection',
        operationId: record.operation.operationId,
        apply: true,
        yes: true,
        apis: {
          info: async ({ resourceIdOrName }) =>
            ok(
              resourceIdOrName === 'collection'
                ? {
                    resourceId: 'collection',
                    resourceName: 'alice/collection',
                    resourceTypeCode: 'CT001',
                    userId: 7,
                    subjectType: 4,
                    status: 0,
                  }
                : { resourceId: 'upstream', subjectType: 4, policies },
            ),
          batchContracts: query,
        },
      }),
    ).toMatchObject({ confirmed: false, closed: false });
    expect(readFileSync(file, 'utf8')).toBe(bytes);
    expect(query).not.toHaveBeenCalled();
  });

  for (const subjectType of [1, 4] as const) {
    it(`collection/item licensee4 reuses an upstream whose own type is ${subjectType}`, async () => {
      const contracts: Fact[] = [
        {
          contractId: 'actual-contract',
          subjectId: 'upstream',
          subjectType,
          policyId: 'policy',
          licenseeId: 'collection',
          licenseeIdentityType: 4,
          status: 0,
          authStatus: 128,
        },
      ];
      const signContracts = vi.fn(async () => {
        contracts.push({
          contractId: 'actual-contract',
          subjectId: 'upstream',
          subjectType,
          policyId: 'policy',
          licenseeId: 'collection',
          licenseeIdentityType: 4,
          status: 0,
          authStatus: 128,
        });
        return ok([{ contractId: 'actual-contract' }]);
      });
      const input = {
        cwd,
        homeDir,
        yes: true,
        collectionId: 'collection',
        candidates: [{ resourceId: 'single-item', version: '1.0.0', upcasts: ['upstream'] }],
        signPolicies: ['upstream=policy'],
        apis: {
          info: async () => ok({ resourceId: 'upstream', subjectType, policies }),
          batchContracts: async () => ok(contracts),
          signContracts,
        },
      };
      const plan = await planCollectionItemSigning(input);
      const outcome = await executeCollectionItemSigning({
        ...input,
        plan,
        revalidate: async () => {},
        scope: { env: 'test', userId: 7, homeDir },
      }).catch((error) => error);
      expect(signContracts).not.toHaveBeenCalled();
      expect(outcome).toEqual([expect.objectContaining({ subjectType, contractId: 'actual-contract' })]);
    });
  }
});

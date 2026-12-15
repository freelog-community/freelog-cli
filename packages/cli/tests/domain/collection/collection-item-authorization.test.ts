import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loginAccount } from '../../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { headlessPrompts } from '../../../src/core/headlessInteraction';
import {
  addCollectionDraftItems,
  renameCollectionDraftItem,
  removeCollectionDraftItems,
  moveCollectionDraftItem,
  sortCollectionDraftItems,
} from '../../../src/domain/collection/items';
import {
  readCollectionItemAuthorization,
  applyCollectionItemContract,
  resolveCollectionItemAuthorization,
  recoverCollectionItemOperation,
  type CollectionItemAuthorizationApis,
} from '../../../src/domain/collection/itemAuthorization';
import { setCollectionCollectRules } from '../../../src/domain/collection/collectRules';
import { publishCollection } from '../../../src/domain/collection/publish';
import {
  listRemoteOperations,
  createRemoteOperation,
  remoteOperationsDirectory,
} from '../../../src/local/remoteOperations';
import { authorizationPlanDigest } from '../../../src/local/remoteOperationPlans';
import * as journals from '../../../src/local/remoteOperations';
import { ApiResponseError } from '../../../src/platform/api';
import { collectionItemAddSummary } from '../../../src/domain/collection/itemAddResult';
const { AxiosError } = createRequire(new URL('../../../../tools-lib/package.json', import.meta.url))('axios');
const ok = (data: unknown) => ({ ret: 0, errCode: 0, data });
type Contract = {
  contractId: string;
  subjectId: string;
  subjectType: 1 | 4;
  licenseeId: string;
  licenseeIdentityType: 4;
  policyId: string;
  status: number;
  authStatus: number;
};
type Exclusion = { resourceId: string; excludedType: 'contractId' | 'policyId'; excludedValue: string };
describe('collection upstream contracts and independent catalogue writes', () => {
  let cwd: string, homeDir: string;
  beforeEach(async () => {
    cwd = mkdtempSync(path.join(os.tmpdir(), 'freelog-item-auth-'));
    homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-item-auth-home-'));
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
  function fixture() {
    const state = {
      contracts: [] as Contract[],
      items: [] as Array<{ itemId: string; resourceId: string; itemTitle: string; sortId: number }>,
      exclusions: [] as Exclusion[],
      upstreamIds: ['upstream'],
      subjectTypes: {} as Record<string, 1 | 4>,
      version: '1.0.0',
      targetPatch: {} as Record<string, unknown>,
      automatic: 0,
    };
    const signature = vi.fn(async (params: Record<string, unknown>) => {
      const request = (params.subjects as Array<{ subjectId: string; policyId: string }>)[0]!;
      const value: Contract = {
        contractId: `contract-${request.subjectId}`,
        subjectId: request.subjectId,
        subjectType: state.subjectTypes[request.subjectId] ?? 1,
        licenseeId: 'collection',
        licenseeIdentityType: 4,
        policyId: request.policyId,
        status: 0,
        authStatus: 128,
      };
      state.contracts.push(value);
      return ok([{ contractId: value.contractId }]);
    });
    const add = vi.fn(async (params: Record<string, unknown>) => {
      const items = params.addCollectionItems as Array<{ resourceId: string; itemTitle: string }>;
      for (const value of items)
        state.items.push({ ...value, itemId: `item-${value.resourceId}`, sortId: state.items.length + 1 });
      return ok({ addSuccessfulItems: items, addFailedItems: [], ignoreItems: [] });
    });
    const getDetail = vi.fn(async ({ itemId }: Record<string, unknown>) =>
      ok({
        itemId,
        mountResourceInfo: { resourceId: 'collection' },
        resolveResourceContracts: [
          { resourceId: 'source', authExcludedItems: [], validContracts: [], excludedContracts: [] },
          ...state.upstreamIds.map((resourceId) => ({
            resourceId,
            authExcludedItems: state.exclusions.filter((value) => value.resourceId === resourceId),
            validContracts: state.contracts.filter(
              (contract) =>
                contract.subjectId === resourceId &&
                !state.exclusions.some(
                  (value) => value.excludedValue === contract.contractId || value.excludedValue === contract.policyId,
                ),
            ),
            excludedContracts: state.contracts.filter(
              (contract) =>
                contract.subjectId === resourceId &&
                state.exclusions.some(
                  (value) => value.excludedValue === contract.contractId || value.excludedValue === contract.policyId,
                ),
            ),
          })),
        ],
      }),
    );
    const change = vi.fn(async (params: Record<string, unknown>) => {
      const changes = params.data as Array<{ removeAuthExcludedItems: Exclusion[] }>;
      for (const item of changes)
        state.exclusions = state.exclusions.filter(
          (value) => !item.removeAuthExcludedItems.some((removed) => JSON.stringify(value) === JSON.stringify(removed)),
        );
      return ok(true);
    });
    const apis: CollectionItemAuthorizationApis = {
      info: async ({ resourceIdOrName }) =>
        ok(
          resourceIdOrName === 'collection'
            ? {
                resourceId: 'collection',
                resourceName: 'alice/collection',
                resourceTypeCode: 'CT001',
                userId: 7,
                status: 0,
                subjectType: 4,
                serializeStatus: 0,
                latestVersion: '1.0.0',
                ...state.targetPatch,
              }
            : {
                resourceId: resourceIdOrName,
                resourceName: `alice/${resourceIdOrName}`,
                resourceTitle: 'Source',
                userId: 7,
                subjectType: state.subjectTypes[String(resourceIdOrName)] ?? 1,
                status: 1,
                latestVersion: state.version,
                baseUpcastResources:
                  resourceIdOrName === 'source' ? state.upstreamIds.map((resourceId) => ({ resourceId })) : [],
                policies: [{ policyId: 'policy', policyName: 'Terms', policyText: 'FOR PUBLIC', status: 1 }],
              },
        ),
      getRules: async () => ok({ status: state.automatic, conditionType: 1, filterConditions: [] }),
      getDraftItems: async ({ skip, limit }) =>
        ok({
          skip,
          limit,
          totalItem: state.items.length,
          dataList: state.items.map(({ resourceId, ...row }) => ({ ...row, mountResourceInfo: { resourceId } })),
        }),
      checkItems: async ({ resourceIds }) =>
        ok(
          String(resourceIds)
            .split(',')
            .map((resourceId) => ({
              resourceId,
              isExists: state.items.some((item) => item.resourceId === resourceId),
            })),
        ),
      batchContracts: async ({ subjectIds }) =>
        ok(state.contracts.filter((row) => String(subjectIds).split(',').includes(row.subjectId))),
      signContracts: signature,
      addDraftItems: add,
      getItemDetail: getDetail,
      setItemAuthorization: change,
    };
    const input = { cwd, homeDir, selector: 'id:collection', yes: true, apis };
    const records = () => listRemoteOperations({ env: 'test', userId: 7, homeDir });
    return { state, signature, add, getDetail, change, apis, input, records };
  }
  /** Browser-established facts, not a call to the disabled CLI signer. */
  function seedContracts(f: ReturnType<typeof fixture>) {
    for (const subjectId of f.state.upstreamIds)
      if (!f.state.contracts.some((row) => row.subjectId === subjectId))
        f.state.contracts.push({
          contractId: 'contract-' + subjectId,
          subjectId,
          subjectType: f.state.subjectTypes[subjectId] ?? 1,
          licenseeId: 'collection',
          licenseeIdentityType: 4,
          policyId: 'policy',
          status: 0,
          authStatus: 128,
        });
  }
  function seedSigningRecord(f: ReturnType<typeof fixture>, subjectType: 1 | 4) {
    seedContracts(f);
    const scope = { env: 'test' as const, userId: 7, homeDir };
    const prepared = createRemoteOperation(scope, {
      kind: 'collection-item-sign',
      targetId: 'collection',
      targetType: 4,
      sourceId: 'upstream',
      policyIds: ['policy'],
      previousIds: [],
      requestSha256: 'a'.repeat(64),
      contractPlan: {
        subjectType,
        policyTextSha256: authorizationPlanDigest('FOR PUBLIC'),
        context: { kind: 'collection-item', items: [{ resourceId: 'source', version: '1.0.0' }] },
      },
    });
    return journals.markRemoteOperationSending(scope, prepared);
  }
  it('missing explicit upstream selection is zero signatures and zero catalogue writes', async () => {
    const f = fixture();
    await expect(addCollectionDraftItems({ ...f.input, sources: ['source'] })).rejects.toMatchObject({
      code: 'CONTRACT_BROWSER_REQUIRED',
    });
    expect(f.signature).not.toHaveBeenCalled();
    expect(f.add).not.toHaveBeenCalled();
    expect(f.records()).toEqual([]);
  });
  it('existing collection4/resource1 upstream contracts retain real types through directory plan and recovery', async () => {
    const f = fixture();
    f.state.upstreamIds = ['upstream', 'another'];
    f.state.subjectTypes = { upstream: 4, another: 1 };
    f.apis.addDraftItems = vi.fn(async () => {
      throw new Error('synthetic directory timeout');
    });
    seedContracts(f);
    const error = await addCollectionDraftItems({
      ...f.input,
      sources: ['source'],
      signPolicies: ['upstream=policy', 'another=policy'],
    }).catch((value) => value);
    expect(error).toMatchObject({ code: 'COLLECTION_ITEM_RESULT_UNKNOWN' });
    expect(f.signature).not.toHaveBeenCalled();
    const record = f.records()[0]!;
    expect(record.operation.itemAddPlan?.items[0]?.requiredContracts).toEqual([
      { subjectId: 'upstream', subjectType: 4, contractId: 'contract-upstream', policyId: 'policy' },
      { subjectId: 'another', subjectType: 1, contractId: 'contract-another', policyId: 'policy' },
    ]);
    expect(f.apis.addDraftItems).toHaveBeenCalledExactlyOnceWith({
      resourceId: 'collection',
      isPublish: 0,
      addCollectionItems: [{ resourceId: 'source', itemTitle: 'Source', authExcludedItems: [] }],
    });
    f.state.items = [{ itemId: 'item-source', resourceId: 'source', itemTitle: 'Source', sortId: 1 }];
    expect(
      await recoverCollectionItemOperation({ ...f.input, operationId: record.operation.operationId, apply: true }),
    ).toMatchObject({ confirmed: true, closed: true });
    expect(f.signature).not.toHaveBeenCalled();
    expect(f.apis.addDraftItems).toHaveBeenCalledTimes(1);
  });
  it('actor drift in the final typed-info read preserves the acknowledged directory and original operation', async () => {
    const f = fixture();
    const info = f.apis.info!;
    let finalReads = 0;
    f.apis.info = async (params) => {
      const response = await info(params);
      if (f.state.items.length && params.resourceIdOrName === 'upstream' && params.isLoadPolicyInfo === undefined) {
        finalReads++;
        if (finalReads === 2) applyCliEnv({ flag: 'dev' });
      }
      return response;
    };
    seedContracts(f);
    const error = await addCollectionDraftItems({
      ...f.input,
      sources: ['source'],
      signPolicies: ['upstream=policy'],
    }).catch((value) => value);
    expect(finalReads).toBe(2);
    expect(error).toMatchObject({
      code: 'COLLECTION_ITEM_RESULT_UNKNOWN',
      message: expect.stringContaining('contract-upstream'),
    });
    const record = f.records()[0]!;
    expect(record.operation).toMatchObject({
      kind: 'collection-item-add',
      state: 'sending',
      itemAddOutcome: {
        added: [{ resourceId: 'source', itemTitle: 'Source' }],
        unchanged: [],
        failed: [],
      },
    });
    expect(error.message).toContain(record.operation.operationId);
    expect(error.message).toContain('目录请求已发送');
    expect(f.state.items).toHaveLength(1);
    expect(f.signature).not.toHaveBeenCalled();
    expect(f.add).toHaveBeenCalledTimes(1);
  });
  it('applies an existing collection4 upstream contract and persists its actual authPlan type', async () => {
    const f = fixture();
    f.state.subjectTypes = { upstream: 4 };
    f.state.items = [{ itemId: 'item-source', resourceId: 'source', itemTitle: 'Source', sortId: 1 }];
    f.state.contracts = [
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
    ];
    f.state.exclusions = [{ resourceId: 'upstream', excludedType: 'contractId', excludedValue: 'known' }];
    f.apis.setItemAuthorization = vi.fn(async () => {
      throw new AxiosError('PRIVATE', 'ERR_BAD_REQUEST', {}, {}, { status: 403, data: { msg: '不能应用该单品合同' } });
    });
    await expect(
      applyCollectionItemContract({ ...f.input, itemId: 'item-source', contractId: 'known' }),
    ).rejects.toMatchObject({
      code: 'COLLECTION_ITEM_AUTH_UNKNOWN',
      message: expect.stringMatching(/不能应用该单品合同.*collection publish resume/),
    });
    const record = f.records()[0]!;
    expect(record.operation.authPlan).toMatchObject({ subjectId: 'upstream', subjectType: 4, contractId: 'known' });
    f.state.exclusions = [];
    expect(
      await recoverCollectionItemOperation({ ...f.input, operationId: record.operation.operationId, apply: true }),
    ).toMatchObject({ confirmed: true, closed: true });
    expect(f.signature).not.toHaveBeenCalled();
    expect(f.apis.setItemAuthorization).toHaveBeenCalledTimes(1);
  });
  it('recovers the exact type4 signing plan after an untrusted acknowledgement without another signature', async () => {
    const f = fixture();
    f.state.subjectTypes = { upstream: 4 };
    const record = seedSigningRecord(f, 4);
    expect(record.operation.contractPlan).toMatchObject({ subjectType: 4 });
    expect(record.operation.contractPlan?.contractId).toBeUndefined();
    expect(
      await recoverCollectionItemOperation({ ...f.input, operationId: record.operation.operationId, apply: true }),
    ).toMatchObject({ confirmed: true, closed: true });
    expect(f.signature).not.toHaveBeenCalled();
    expect(f.add).not.toHaveBeenCalled();
  });
  it.each([
    { label: 'type1-to4', originalType: 1 as const, patch: { subjectType: 4 }, invalid: false },
    { label: 'type4-to1', originalType: 4 as const, patch: { subjectType: 1 }, invalid: false },
    { label: 'wrong-id', originalType: 1 as const, patch: { resourceId: 'wrong' }, invalid: true },
    { label: 'missing-id', originalType: 1 as const, patch: { resourceId: undefined }, invalid: true },
    { label: 'missing-type', originalType: 1 as const, patch: { subjectType: undefined }, invalid: true },
  ])(
    'last recovery policy-info $label cannot close a no-ID sending record even when terms and contracts match',
    async ({ originalType, patch, invalid }) => {
      const f = fixture();
      f.state.subjectTypes = { upstream: originalType };
      const record = seedSigningRecord(f, originalType);
      expect(record.operation.contractPlan).toMatchObject({ subjectType: originalType });
      expect(record.operation.contractPlan?.contractId).toBeUndefined();
      const file = path.join(
        remoteOperationsDirectory({ env: 'test', userId: 7, homeDir }),
        `${record.operation.operationId}.json`,
      );
      const before = readFileSync(file, 'utf8');
      const info = f.apis.info!;
      let policyReads = 0;
      f.apis.info = async (params) => {
        const response = await info(params);
        if (params.resourceIdOrName === 'upstream' && params.isLoadPolicyInfo === 1) {
          policyReads++;
          const envelope = response as { ret: number; errCode: number; data: Record<string, unknown> };
          return { ...envelope, data: { ...envelope.data, ...patch } };
        }
        return response;
      };
      const result = await recoverCollectionItemOperation({
        ...f.input,
        operationId: record.operation.operationId,
        apply: true,
      }).catch((value) => value);
      expect(result).toMatchObject(
        invalid ? { code: 'CONTRACT_SUBJECT_RESPONSE_INVALID' } : { confirmed: false, closed: false },
      );
      expect(policyReads).toBe(1);
      expect(readFileSync(file, 'utf8')).toBe(before);
      expect(f.signature).not.toHaveBeenCalled();
      expect(f.add).not.toHaveBeenCalled();
    },
  );

  it('missing required upstream contracts stop the entire batch before any signature or catalogue write', async () => {
    const f = fixture();
    f.state.upstreamIds = ['upstream', 'another'];
    await expect(
      addCollectionDraftItems({ ...f.input, sources: ['source'], signPolicies: ['upstream=policy'] }),
    ).rejects.toMatchObject({ code: 'CONTRACT_BROWSER_REQUIRED' });
    expect(f.signature).not.toHaveBeenCalled();
    expect(f.add).not.toHaveBeenCalled();
  });
  it('reuses an existing collection4 pending-payment contract before add with no signing or reverse exclusions', async () => {
    const f = fixture();
    seedContracts(f);
    const result = await addCollectionDraftItems({
      ...f.input,
      sources: ['source'],
      signPolicies: ['upstream=policy'],
    });
    expect(result.added).toEqual(['source']);
    expect(f.signature).not.toHaveBeenCalled();
    expect(f.add).toHaveBeenCalledExactlyOnceWith({
      resourceId: 'collection',
      addCollectionItems: [{ resourceId: 'source', itemTitle: 'Source', authExcludedItems: [] }],
      isPublish: 0,
    });
    expect(f.getDetail).toHaveBeenCalled();
    expect(f.records()).toEqual([]);
  });
  it('an own resource without upstreams needs no signing or item-detail request', async () => {
    const f = fixture();
    f.state.upstreamIds = [];
    seedContracts(f);
    const result = await addCollectionDraftItems({ ...f.input, sources: ['source'] });
    expect(result.added).toEqual(['source']);
    expect(f.signature).not.toHaveBeenCalled();
    expect(f.getDetail).not.toHaveBeenCalled();
    expect(f.records()).toEqual([]);
  });
  it('source version changes while user confirms stop both signatures and add', async () => {
    const f = fixture();
    const prompts = {
      ...headlessPrompts,
      confirmWrite: async () => {
        f.state.version = '1.0.1';
        return 'preview';
      },
    };
    seedContracts(f);
    await expect(
      addCollectionDraftItems({ ...f.input, prompts, sources: ['source'], signPolicies: ['upstream=policy'] }),
    ).rejects.toMatchObject({ code: 'COLLECTION_ITEM_SOURCE_CHANGED' });
    expect(f.signature).not.toHaveBeenCalled();
    expect(f.add).not.toHaveBeenCalled();
  });
  it('catalogue timeout with an existing contract preserves it and prevents repeating the POST', async () => {
    const f = fixture();
    f.apis.addDraftItems = vi.fn(async () => {
      throw new Error('secret');
    });
    seedContracts(f);
    await expect(
      addCollectionDraftItems({ ...f.input, sources: ['source'], signPolicies: ['upstream=policy'] }),
    ).rejects.toMatchObject({ code: 'COLLECTION_ITEM_RESULT_UNKNOWN' });
    expect(f.state.contracts).toHaveLength(1);
    expect(f.records()).toHaveLength(1);
    expect(f.records()[0]?.operation.kind).toBe('collection-item-add');
    await expect(
      addCollectionDraftItems({ ...f.input, sources: ['source'], signPolicies: ['upstream=policy'] }),
    ).rejects.toMatchObject({ code: 'REMOTE_OPERATION_PENDING' });
    expect(f.signature).not.toHaveBeenCalled();
    expect(f.apis.addDraftItems).toHaveBeenCalledTimes(1);
  });
  it('late add success is recovered by exact source identity; apply only closes the journal', async () => {
    const f = fixture();
    f.state.upstreamIds = [];
    f.apis.addDraftItems = vi.fn(async (params) => {
      await f.add(params);
      throw new Error('late response');
    });
    seedContracts(f);
    await expect(addCollectionDraftItems({ ...f.input, sources: ['source'] })).rejects.toMatchObject({
      code: 'COLLECTION_ITEM_RESULT_UNKNOWN',
    });
    const operationId = f.records()[0]!.operation.operationId;
    expect(await recoverCollectionItemOperation({ ...f.input, operationId })).toMatchObject({
      confirmed: true,
      closed: false,
    });
    expect(f.records()).toHaveLength(1);
    expect(await recoverCollectionItemOperation({ ...f.input, operationId, apply: true })).toMatchObject({
      confirmed: true,
      closed: true,
    });
    expect(f.apis.addDraftItems).toHaveBeenCalledTimes(1);
  });
  it('冲突添加信封保持sending，不能用旧目录基线关闭或重发', async () => {
    const f = fixture();
    f.state.upstreamIds = [];
    f.apis.addDraftItems = vi.fn(async () => ({ ret: 1, errCode: 0, errcode: 9, data: {} }));
    await expect(addCollectionDraftItems({ ...f.input, sources: ['source'] })).rejects.toMatchObject({
      code: 'COLLECTION_ITEM_RESULT_UNKNOWN',
    });
    const operationId = f.records()[0]!.operation.operationId;
    expect(f.records()[0]!.operation.state).toBe('sending');
    expect(await recoverCollectionItemOperation({ ...f.input, operationId, apply: true })).toMatchObject({
      state: 'sending',
      confirmed: false,
      closed: false,
    });
    expect(f.records()).toHaveLength(1);
    await expect(addCollectionDraftItems({ ...f.input, sources: ['source'] })).rejects.toMatchObject({
      code: 'REMOTE_OPERATION_PENDING',
    });
    expect(f.apis.addDraftItems).toHaveBeenCalledTimes(1);
    expect(f.signature).not.toHaveBeenCalled();
    expect(f.state.items).toEqual([]);
  });
  it.each([{ errCode: 9 }, { errcode: 9 }])('可信拒绝保留原因且只核旧目录后关闭、不重发：%j', async (codes) => {
    const f = fixture();
    f.state.upstreamIds = [];
    f.apis.addDraftItems = vi.fn(async () => ({ ret: 1, ...codes, msg: '目录暂不可编辑', data: {} }));
    await expect(addCollectionDraftItems({ ...f.input, sources: ['source'] })).rejects.toMatchObject({
      code: 'COLLECTION_ITEM_ADD_REJECTED',
      message: expect.stringContaining('目录暂不可编辑'),
    });
    const operationId = f.records()[0]!.operation.operationId;
    expect(f.records()[0]!.operation.state).toBe('rejected');
    expect(await recoverCollectionItemOperation({ ...f.input, operationId, apply: true })).toMatchObject({
      state: 'rejected',
      confirmed: true,
      closed: true,
    });
    expect(f.records()).toEqual([]);
    expect(f.apis.addDraftItems).toHaveBeenCalledTimes(1);
    expect(f.state.items).toEqual([]);
  });
  it('joins directory identity despite item-detail mount pointing at the collection', async () => {
    const f = fixture();
    f.state.items = [{ itemId: 'item-source', resourceId: 'source', itemTitle: 'Source', sortId: 1 }];
    const result = await readCollectionItemAuthorization({ ...f.input, itemId: 'item-source' });
    expect(result.item.resourceId).toBe('source');
    expect(result.state).toBeDefined();
  });
  it('pool application removes exactly one real contract exclusion and never a policy exclusion', async () => {
    const f = fixture();
    seedContracts(f);
    f.state.items = [{ itemId: 'item-source', resourceId: 'source', itemTitle: 'Source', sortId: 1 }];
    f.state.exclusions = [{ resourceId: 'upstream', excludedType: 'contractId', excludedValue: 'contract-upstream' }];
    expect(
      await applyCollectionItemContract({ ...f.input, itemId: 'item-source', contractId: 'contract-upstream' }),
    ).toMatchObject({ changed: true, currentlyAuthorized: false });
    expect(f.change).toHaveBeenCalledExactlyOnceWith({
      resourceId: 'collection',
      data: [
        {
          itemId: 'item-source',
          removeAuthExcludedItems: [
            { resourceId: 'upstream', excludedType: 'contractId', excludedValue: 'contract-upstream' },
          ],
        },
      ],
    });
  });
  it.each(['envelope', 'sdk', 'unknown', 'journal-failure'])(
    'resolve 保留单品应用的 %s 分类和原恢复入口',
    async (mode) => {
      const f = fixture();
      seedContracts(f);
      f.state.items = [{ itemId: 'item-source', resourceId: 'source', itemTitle: 'Source', sortId: 1 }];
      f.state.exclusions = [{ resourceId: 'upstream', excludedType: 'contractId', excludedValue: 'contract-upstream' }];
      const response = { ret: 0, errCode: 2, msg: '单品暂不允许调整', data: null };
      const rejected = mode === 'envelope' || mode === 'sdk';
      if (mode === 'journal-failure')
        vi.spyOn(journals, 'markRemoteOperationRejected').mockImplementationOnce(() => {
          throw new Error('ENOSPC');
        });
      const change = vi.fn(async () => {
        if (mode === 'sdk') throw new ApiResponseError('private diagnostic', response, 2);
        if (mode === 'unknown') throw new Error('unverified transport detail');
        return response;
      });
      const input = { ...f.input, apis: { ...f.input.apis, setItemAuthorization: change } };
      const error: unknown = await resolveCollectionItemAuthorization({ ...input, itemId: 'item-source' }).catch(
        (failure: unknown) => failure,
      );
      const operation = f.records()[0]!.operation;
      expect(error).toMatchObject({
        code: rejected ? 'COLLECTION_ITEM_AUTH_REJECTED' : 'COLLECTION_ITEM_AUTH_UNKNOWN',
        message: expect.stringContaining(`collection publish resume ${operation.operationId} --resource id:collection`),
      });
      expect(operation.state).toBe(rejected ? 'rejected' : 'sending');
      if (mode !== 'unknown') expect(error).toMatchObject({ message: expect.stringContaining(response.msg) });
      expect(error).toMatchObject({ message: expect.stringContaining('合集合同 contract-upstream 已保留') });
      expect(await recoverCollectionItemOperation({ ...input, operationId: operation.operationId })).toMatchObject({
        confirmed: rejected,
        closed: false,
      });
      expect(
        await recoverCollectionItemOperation({ ...input, operationId: operation.operationId, apply: true }),
      ).toMatchObject({
        closed: rejected,
      });
      expect(f.records()).toHaveLength(rejected ? 0 : 1);
      expect(change).toHaveBeenCalledTimes(1);
    },
  );
  it('a policy exclusion is reported as a conflict with zero mapping requests', async () => {
    const f = fixture();
    seedContracts(f);
    f.state.items = [{ itemId: 'item-source', resourceId: 'source', itemTitle: 'Source', sortId: 1 }];
    f.state.exclusions = [{ resourceId: 'upstream', excludedType: 'policyId', excludedValue: 'policy' }];
    await expect(
      applyCollectionItemContract({ ...f.input, itemId: 'item-source', contractId: 'contract-upstream' }),
    ).rejects.toMatchObject({ code: 'CONTRACT_POLICY_EXCLUSION_CONFLICT' });
    expect(f.change).not.toHaveBeenCalled();
  });
  it('unknown add blocks all existing directory-affecting writers including automatic intake and publication', async () => {
    const f = fixture();
    f.state.upstreamIds = [];
    f.apis.addDraftItems = async () => {
      throw new Error('timeout');
    };
    seedContracts(f);
    await expect(addCollectionDraftItems({ ...f.input, sources: ['source'] })).rejects.toMatchObject({
      code: 'COLLECTION_ITEM_RESULT_UNKNOWN',
    });
    const calls = [
      () => renameCollectionDraftItem({ ...f.input, itemId: 'item-source', title: 'changed' }),
      () => removeCollectionDraftItems({ ...f.input, itemIds: ['item-source'] }),
      () => moveCollectionDraftItem({ ...f.input, itemId: 'item-source', before: 'other' }),
      () => sortCollectionDraftItems({ ...f.input, by: 'title', direction: 'asc' }),
      () => setCollectionCollectRules({ ...f.input, auto: 'off' }),
      () => publishCollection(f.input),
    ];
    for (const call of calls) await expect(call()).rejects.toMatchObject({ code: 'REMOTE_OPERATION_PENDING' });
    expect(f.records()).toHaveLength(1);
    expect(f.change).not.toHaveBeenCalled();
  });
  it('pending appearing while confirming automatic intake is a known zero-write refusal, not an unknown network result', async () => {
    const f = fixture();
    const write = vi.fn();
    const items = [{ resourceId: 'source', itemTitle: 'Source', authExcludedItems: [], requiredContracts: [] }];
    const prompts = {
      ...headlessPrompts,
      confirmWrite: async () => {
        createRemoteOperation(
          { env: 'test', userId: 7, homeDir },
          {
            kind: 'collection-item-add',
            targetId: 'collection',
            targetType: 4,
            sourceId: 'collection',
            policyIds: [],
            previousIds: [],
            requestSha256: 'a'.repeat(64),
            previousStateSha256: authorizationPlanDigest([]),
            desiredStateSha256: authorizationPlanDigest(items),
            itemAddPlan: { before: [], items },
          },
        );
        return 'preview';
      },
    };
    await expect(
      setCollectionCollectRules({ ...f.input, prompts, auto: 'off', apis: { ...f.apis, setRules: write } }),
    ).rejects.toMatchObject({ code: 'REMOTE_OPERATION_PENDING' });
    expect(write).not.toHaveBeenCalled();
    expect(f.records()).toHaveLength(1);
    expect(f.records()[0]?.operation.state).toBe('prepared');
  });
  it.each(['frozen', 'rss', 'automatic'] as const)(
    'existing-item resolve obeys the same initial %s write restriction as directory edits',
    async (mode) => {
      const f = fixture();
      seedContracts(f);
      f.state.items = [{ itemId: 'item-source', resourceId: 'source', itemTitle: 'Source', sortId: 1 }];
      f.state.exclusions = [{ resourceId: 'upstream', excludedType: 'contractId', excludedValue: 'contract-upstream' }];
      if (mode === 'frozen') f.state.targetPatch = { status: 2 };
      else if (mode === 'rss') f.state.targetPatch = { rssSource: 'yes' };
      else f.state.automatic = 1;
      await expect(resolveCollectionItemAuthorization({ ...f.input, itemId: 'item-source' })).rejects.toMatchObject({
        code:
          mode === 'frozen'
            ? 'COLLECTION_FROZEN'
            : mode === 'rss'
              ? 'COLLECTION_RSS_READONLY'
              : 'COLLECTION_AUTO_COLLECTING',
      });
      expect(f.change).not.toHaveBeenCalled();
      expect(f.signature).not.toHaveBeenCalled();
      expect(f.records()).toEqual([]);
      expect(await readCollectionItemAuthorization({ ...f.input, itemId: 'item-source' })).toMatchObject({
        item: { resourceId: 'source' },
      });
    },
  );
  it.each(['frozen', 'rss', 'automatic'] as const)(
    'a collection becoming %s during confirmation refuses application before journal and PUT',
    async (mode) => {
      const f = fixture();
      seedContracts(f);
      f.state.items = [{ itemId: 'item-source', resourceId: 'source', itemTitle: 'Source', sortId: 1 }];
      f.state.exclusions = [{ resourceId: 'upstream', excludedType: 'contractId', excludedValue: 'contract-upstream' }];
      const prompts = {
        ...headlessPrompts,
        confirmWrite: async () => {
          if (mode === 'frozen') f.state.targetPatch = { status: 2 };
          else if (mode === 'rss') f.state.targetPatch = { feedUrl: 'https://rss.example.test/feed' };
          else f.state.automatic = 1;
          return 'preview';
        },
      };
      await expect(
        applyCollectionItemContract({ ...f.input, prompts, itemId: 'item-source', contractId: 'contract-upstream' }),
      ).rejects.toMatchObject({
        code:
          mode === 'frozen'
            ? 'COLLECTION_FROZEN'
            : mode === 'rss'
              ? 'COLLECTION_RSS_READONLY'
              : 'COLLECTION_AUTO_COLLECTING',
      });
      expect(f.change).not.toHaveBeenCalled();
      expect(f.signature).not.toHaveBeenCalled();
      expect(f.records()).toEqual([]);
    },
  );
  it('upstream-backed partial catalogue results remain known results instead of an unresolved whole request', async () => {
    const f = fixture();
    seedContracts(f);
    f.apis.addDraftItems = vi.fn(async () => {
      f.state.items.push({ itemId: 'item-source', resourceId: 'source', itemTitle: 'Source', sortId: 1 });
      return ok({
        addSuccessfulItems: [{ resourceId: 'source', itemTitle: 'Source' }],
        addFailedItems: [{ resourceId: 'other', reason: 'quota' }],
        ignoreItems: [],
      });
    });
    expect(await addCollectionDraftItems({ ...f.input, sources: ['source', 'other'] })).toEqual({
      added: ['source'],
      unchanged: [],
      retainedContractIds: ['contract-upstream'],
      failed: [{ resourceId: 'other', reason: 'quota' }],
    });
    expect(f.apis.addDraftItems).toHaveBeenCalledTimes(1);
    expect(f.signature).not.toHaveBeenCalled();
    expect(f.records()).toEqual([]);
  });
  it('upstream-backed all-failed catalogue results close a known stage without claiming any addition', async () => {
    const f = fixture();
    seedContracts(f);
    f.apis.addDraftItems = vi.fn(async () =>
      ok({ addSuccessfulItems: [], addFailedItems: [{ resourceId: 'source', reason: 'quota' }], ignoreItems: [] }),
    );
    expect(await addCollectionDraftItems({ ...f.input, sources: ['source'] })).toEqual({
      added: [],
      unchanged: [],
      retainedContractIds: ['contract-upstream'],
      failed: [{ resourceId: 'source', reason: 'quota' }],
    });
    expect(f.records()).toEqual([]);
  });
  it('known partial outcome survives a readback outage and is recoverable without repeating POST', async () => {
    const f = fixture();
    seedContracts(f);
    let outage = false;
    const read = f.apis.getDraftItems!;
    f.apis.getDraftItems = async (params) => (outage ? ok(null) : read(params));
    f.apis.addDraftItems = vi.fn(async () => {
      f.state.items.push({ itemId: 'item-source', resourceId: 'source', itemTitle: 'Source', sortId: 1 });
      outage = true;
      return ok({
        addSuccessfulItems: [{ resourceId: 'source', itemTitle: 'Source' }],
        addFailedItems: [{ resourceId: 'other', reason: 'quota' }],
        ignoreItems: [],
      });
    });
    seedContracts(f);
    await expect(addCollectionDraftItems({ ...f.input, sources: ['source', 'other'] })).rejects.toMatchObject({
      code: 'COLLECTION_ITEM_RESULT_UNKNOWN',
    });
    const record = f.records()[0]!;
    expect(record.operation).toHaveProperty('itemAddOutcome', {
      added: [{ resourceId: 'source', itemTitle: 'Source' }],
      unchanged: [],
      failed: [{ resourceId: 'other', reason: 'quota' }],
    });
    outage = false;
    expect(
      await recoverCollectionItemOperation({ ...f.input, operationId: record.operation.operationId, apply: true }),
    ).toMatchObject({ confirmed: true, closed: true });
    expect(f.apis.addDraftItems).toHaveBeenCalledTimes(1);
  });
  it.each([false, true])(
    'directory failure (HTTP cause %s) reports retained contracts and exact recovery',
    async (http) => {
      const f = fixture();
      f.apis.addDraftItems = vi.fn(async () => {
        if (http)
          throw new AxiosError(
            'private timeout',
            'ERR_BAD_REQUEST',
            {},
            {},
            { status: 403, data: { msg: '不能添加合集单品' } },
          );
        throw new Error('private timeout');
      });
      seedContracts(f);
      const error = await addCollectionDraftItems({
        ...f.input,
        sources: ['source'],
        signPolicies: ['upstream=policy'],
      }).catch((value: unknown) => value);
      const op = f.records()[0]!.operation;
      expect(op.kind).toBe('collection-item-add');
      expect(error).toMatchObject({
        code: 'COLLECTION_ITEM_RESULT_UNKNOWN',
        message: expect.stringContaining('contract-upstream'),
      });
      expect((error as Error).message).toContain(`collection publish resume ${op.operationId}`);
      if (http) expect((error as Error).message).toContain('不能添加合集单品');
      expect((error as Error).message).not.toContain('private timeout');
      expect(op.state).toBe('sending');
      expect(f.apis.addDraftItems).toHaveBeenCalledOnce();
    },
  );

  it('ignored items keep the platform acknowledged identity/title without pretending to apply the attempted additions', async () => {
    const f = fixture();
    seedContracts(f);
    f.apis.addDraftItems = vi.fn(async () => {
      f.state.items.push({
        itemId: 'concurrent-item',
        resourceId: 'source',
        itemTitle: 'Already edited title',
        sortId: 1,
      });
      return ok({
        addSuccessfulItems: [],
        addFailedItems: [],
        ignoreItems: [{ resourceId: 'source', itemId: 'concurrent-item', itemTitle: 'Already edited title' }],
      });
    });
    expect(await addCollectionDraftItems({ ...f.input, sources: ['source'] })).toEqual({
      added: [],
      unchanged: ['source'],
      failed: [],
      retainedContractIds: ['contract-upstream'],
    });
    expect(f.getDetail).not.toHaveBeenCalled();
    expect(f.records()).toEqual([]);
  });
  it('a known partial failure still exposes retained contracts in the public result summary', async () => {
    const f = fixture();
    f.apis.addDraftItems = vi.fn(async () => {
      f.state.items.push({ itemId: 'item-source', resourceId: 'source', itemTitle: 'Source', sortId: 1 });
      return ok({
        addSuccessfulItems: [{ resourceId: 'source', itemTitle: 'Source' }],
        addFailedItems: [{ resourceId: 'other', reason: 'quota' }],
        ignoreItems: [],
      });
    });
    seedContracts(f);
    const result = await addCollectionDraftItems({
      ...f.input,
      sources: ['source', 'other'],
      signPolicies: ['upstream=policy'],
    });
    expect(result).toEqual({
      added: ['source'],
      unchanged: [],
      failed: [{ resourceId: 'other', reason: 'quota' }],
      retainedContractIds: ['contract-upstream'],
    });
    expect(collectionItemAddSummary(result)).toContain('已建立/复用合同仍保留：contract-upstream');
    expect(f.records()).toEqual([]);
  });
  it('outcome CAS failure preserves the original sending journal and the real contract/operation receipt', async () => {
    const f = fixture();
    const save = vi.spyOn(journals, 'recordRemoteOperationItemAddOutcome').mockImplementationOnce(() => {
      throw new Error('secret file fault');
    });
    try {
      seedContracts(f);
      const error = await addCollectionDraftItems({
        ...f.input,
        sources: ['source'],
        signPolicies: ['upstream=policy'],
      }).catch((value: unknown) => value);
      const record = f.records()[0]!;
      expect(error).toMatchObject({
        code: 'COLLECTION_ITEM_RESULT_UNKNOWN',
        message: expect.stringContaining('contract-upstream'),
      });
      expect((error as Error).message).toContain(`collection publish resume ${record.operation.operationId}`);
      expect((error as Error).message).not.toContain('secret file fault');
      expect(record.operation.state).toBe('sending');
      expect(record.operation.itemAddOutcome).toBeUndefined();
      expect(f.add).toHaveBeenCalledTimes(1);
    } finally {
      save.mockRestore();
    }
  });
});

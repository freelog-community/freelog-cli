import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { authorizationPlanDigest } from '../../src/local/remoteOperationPlans';
import {
  closeRemoteOperation,
  createRemoteOperation,
  listRemoteOperations,
  markRemoteOperationSending,
  recordRemoteOperationContract,
  recordRemoteOperationItemAddOutcome,
  remoteOperationsDirectory,
  type RemoteOperationIntent,
} from '../../src/local/remoteOperations';

const homes: string[] = [];
function owner() {
  const homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-auth-operation-'));
  homes.push(homeDir);
  return { homeDir, env: 'dev' as const, userId: 17 };
}
afterEach(() => homes.splice(0).forEach((home) => rmSync(home, { recursive: true, force: true })));
const exhibitContext = {
  kind: 'exhibit' as const,
  exhibitId: 'exhibit',
  rootResourceId: 'resource',
  rootSubjectType: 1 as const,
  version: '1.0.0',
};
const sign = {
  kind: 'exhibit-source-sign' as const,
  targetId: '12',
  targetType: 2 as const,
  sourceId: 'resource',
  policyIds: ['policy'],
  previousIds: ['old-contract'],
  requestSha256: 'a'.repeat(64),
  contractPlan: { context: exhibitContext, subjectType: 1 as const, policyTextSha256: 'b'.repeat(64) },
};
const state = {
  exclusions: [],
  applications: [{ resourceId: 'resource', valid: [{ contractId: 'contract', policyId: 'policy' }], excluded: [] }],
};
const auth = {
  kind: 'exhibit-edit' as const,
  targetId: 'exhibit',
  targetType: 2 as const,
  sourceId: '12',
  policyIds: ['policy'],
  previousIds: [],
  requestSha256: 'a'.repeat(64),
  editAction: 'auth-scope' as const,
  previousStateSha256: authorizationPlanDigest(state),
  desiredStateSha256: authorizationPlanDigest(state),
  authPlan: {
    context: exhibitContext,
    action: 'apply' as const,
    subjectId: 'resource',
    subjectType: 1 as const,
    contractId: 'contract',
    policyId: 'policy',
    before: state,
    desired: state,
  },
};
const itemAddPlan = {
  before: [{ itemId: 'old-item', resourceId: 'old-resource', itemTitle: '原单品', sortId: 1 }],
  items: [{ resourceId: 'new-resource', itemTitle: '新单品', authExcludedItems: [], requiredContracts: [] }],
};
const add = {
  kind: 'collection-item-add' as const,
  targetId: 'collection',
  targetType: 4 as const,
  sourceId: 'collection',
  policyIds: [],
  previousIds: ['old-item'],
  requestSha256: 'a'.repeat(64),
  previousStateSha256: authorizationPlanDigest(itemAddPlan.before),
  desiredStateSha256: authorizationPlanDigest(itemAddPlan.items),
  itemAddPlan,
};

describe('补签与单品阶段的可判别持久事实', () => {
  const dependency = {
    kind: 'dependency-sign' as const,
    targetId: 'collection',
    targetType: 4 as const,
    sourceId: 'resource',
    policyIds: ['policy'],
    previousIds: [],
    requestSha256: 'a'.repeat(64),
  };
  const collectionSign = {
    ...sign,
    kind: 'collection-item-sign' as const,
    targetId: 'collection',
    targetType: 4 as const,
    contractPlan: {
      ...sign.contractPlan,
      context: { kind: 'collection-item' as const, items: [{ resourceId: 'root', version: '1.0.0' }] },
    },
  };
  it.each([1, 4] as const)('合集签约持久记录保留真实甲方类型 %s，不从乙方4推断', (subjectType) => {
    const scope = owner();
    const prepared = createRemoteOperation(scope, {
      ...collectionSign,
      contractPlan: { ...collectionSign.contractPlan, subjectType },
    });
    const sending = markRemoteOperationSending(scope, prepared);
    expect(sending.operation.contractPlan?.subjectType).toBe(subjectType);
    expect(listRemoteOperations(scope)).toEqual([sending]);
  });
  it('旧单资源类型的sending不能借合集类型重解释后再签', () => {
    const scope = owner();
    const pending = markRemoteOperationSending(scope, createRemoteOperation(scope, collectionSign));
    expect(() =>
      createRemoteOperation(scope, {
        ...collectionSign,
        contractPlan: { ...collectionSign.contractPlan, subjectType: 4 },
      }),
    ).toThrowError(expect.objectContaining({ code: 'REMOTE_OPERATION_PENDING' }));
    expect(listRemoteOperations(scope)).toEqual([pending]);
  });
  it('合集应用日志允许甲方为合集4，仍只移除指定合同的搁置', () => {
    const scope = owner();
    const before = {
      exclusions: [{ resourceId: 'resource', excludedType: 'contractId' as const, excludedValue: 'contract' }],
      applications: [{ resourceId: 'resource', valid: [], excluded: [{ contractId: 'contract', policyId: 'policy' }] }],
    };
    const prepared = createRemoteOperation(scope, {
      ...auth,
      kind: 'collection-item-auth',
      targetId: 'collection',
      targetType: 4,
      sourceId: 'item',
      editAction: undefined,
      previousStateSha256: authorizationPlanDigest(before),
      authPlan: {
        ...auth.authPlan,
        subjectType: 4,
        context: { kind: 'collection-item', items: [{ itemId: 'item', resourceId: 'root', version: '1.0.0' }] },
        before,
      },
    });
    expect(prepared.operation.authPlan?.subjectType).toBe(4);
    expect(prepared.operation.authPlan?.desired).toEqual(state);
  });
  it('新目录所需合同显式保存混合甲方类型，不能遗漏后默认单资源', () => {
    const scope = owner();
    const items = [
      {
        ...itemAddPlan.items[0]!,
        requiredContracts: [
          {
            subjectId: 'upstream-collection',
            subjectType: 4 as const,
            contractId: 'pool-contract',
            policyId: 'pool-policy',
          },
          {
            subjectId: 'upstream-resource',
            subjectType: 1 as const,
            contractId: 'resource-contract',
            policyId: 'resource-policy',
          },
        ],
      },
    ];
    const prepared = createRemoteOperation(scope, {
      ...add,
      desiredStateSha256: authorizationPlanDigest(items),
      itemAddPlan: { ...itemAddPlan, items },
    });
    expect(prepared.operation.itemAddPlan?.items[0]?.requiredContracts).toEqual(items[0]!.requiredContracts);
    const untypedItems = [
      { ...items[0]!, requiredContracts: [{ subjectId: 'upstream', contractId: 'untyped', policyId: 'policy' }] },
    ];
    expect(() =>
      createRemoteOperation(owner(), {
        ...add,
        desiredStateSha256: authorizationPlanDigest(untypedItems),
        itemAddPlan: { ...itemAddPlan, items: untypedItems },
      } as RemoteOperationIntent),
    ).toThrowError(expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }));
  });
  it('同一来源的不同合同也不能声明互相冲突的甲方类型', () => {
    const items = [
      {
        ...itemAddPlan.items[0]!,
        requiredContracts: [
          { subjectId: 'upstream', subjectType: 1 as const, contractId: 'first', policyId: 'policy' },
        ],
      },
      {
        resourceId: 'another-resource',
        itemTitle: '另一单品',
        authExcludedItems: [],
        requiredContracts: [
          { subjectId: 'upstream', subjectType: 4 as const, contractId: 'second', policyId: 'policy' },
        ],
      },
    ];
    expect(() =>
      createRemoteOperation(owner(), {
        ...add,
        desiredStateSha256: authorizationPlanDigest(items),
        itemAddPlan: { ...itemAddPlan, items },
      }),
    ).toThrowError(expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }));
  });
  it.each(['prepared', 'sending'] as const)('旧缺类型目录记录 %s 可只读保留但不能继续发送或补回执', (legacyState) => {
    const scope = owner();
    const base = createRemoteOperation(scope, add);
    const file = path.join(remoteOperationsDirectory(scope), `${base.operation.operationId}.json`);
    // Previous code really wrote this tuple without a subjectType; preserve that historical shape and digest.
    const legacyPlan = {
      ...itemAddPlan,
      items: [
        {
          ...itemAddPlan.items[0]!,
          requiredContracts: [{ subjectId: 'upstream', contractId: 'known', policyId: 'policy' }],
        },
      ],
    };
    const operation = {
      ...base.operation,
      state: legacyState,
      itemAddPlan: legacyPlan,
      desiredStateSha256: authorizationPlanDigest(legacyPlan.items),
    };
    const bytes = JSON.stringify(operation);
    writeFileSync(file, bytes);
    const [legacy] = listRemoteOperations(scope);
    expect(legacy?.operation).toEqual(operation);
    expect(() =>
      legacyState === 'prepared'
        ? markRemoteOperationSending(scope, legacy!)
        : recordRemoteOperationItemAddOutcome(scope, legacy!, {
            added: [{ resourceId: 'new-resource', itemTitle: '新单品' }],
            unchanged: [],
            failed: [],
          }),
    ).toThrowError(expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }));
    expect(() => closeRemoteOperation(scope, legacy!)).toThrowError(
      expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }),
    );
    expect(readFileSync(file, 'utf8')).toBe(bytes);
  });
  it.each([
    { before: dependency, next: collectionSign },
    { before: collectionSign, next: dependency },
  ])('同一乙方和来源的不同签约阶段不能绕过未知记录 %#', ({ before, next }) => {
    const scope = owner();
    const pending = markRemoteOperationSending(scope, createRemoteOperation(scope, before));
    expect(() => createRemoteOperation(scope, next)).toThrowError(
      expect.objectContaining({ code: 'REMOTE_OPERATION_PENDING' }),
    );
    expect(listRemoteOperations(scope)).toEqual([pending]);
  });
  it('旧节点签约预留kind不能与新展品补签在同一元组重复准备', () => {
    const scope = owner();
    createRemoteOperation(scope, {
      kind: 'node-source-sign',
      targetId: '12',
      targetType: 2,
      sourceId: 'resource',
      policyIds: ['policy'],
      previousIds: [],
      requestSha256: 'a'.repeat(64),
      name: '旧记录',
      licensorSubjectType: 1,
    });
    expect(() => createRemoteOperation(scope, sign)).toThrowError(
      expect.objectContaining({ code: 'REMOTE_OPERATION_PENDING' }),
    );
  });
  it('不同签约主体、来源及身份类型仍能独立准备', () => {
    const scope = owner();
    createRemoteOperation(scope, { ...dependency, targetId: '12' });
    expect(createRemoteOperation(scope, sign).operation.kind).toBe('exhibit-source-sign');
    expect(createRemoteOperation(scope, { ...collectionSign, targetId: 'another-collection' }).operation.targetId).toBe(
      'another-collection',
    );
    expect(
      createRemoteOperation(scope, { ...collectionSign, targetId: '12', sourceId: 'another-source' }).operation
        .sourceId,
    ).toBe('another-source');
  });
  it.each([
    sign,
    auth,
    add,
    {
      ...add,
      desiredStateSha256: authorizationPlanDigest([
        {
          ...itemAddPlan.items[0],
          requiredContracts: [
            { subjectId: 'upstream', subjectType: 1 as const, contractId: 'known-contract', policyId: 'known-policy' },
          ],
        },
      ]),
      itemAddPlan: {
        ...itemAddPlan,
        items: [
          {
            ...itemAddPlan.items[0],
            requiredContracts: [
              {
                subjectId: 'upstream',
                subjectType: 1 as const,
                contractId: 'known-contract',
                policyId: 'known-policy',
              },
            ],
          },
        ],
      },
    },
    {
      ...sign,
      kind: 'collection-item-sign',
      targetType: 4,
      targetId: 'collection',
      contractPlan: {
        ...sign.contractPlan,
        context: { kind: 'collection-item', items: [{ resourceId: 'resource', version: '1.0.0' }] },
      },
    },
    {
      ...auth,
      kind: 'collection-item-auth',
      editAction: undefined,
      targetType: 4,
      targetId: 'collection',
      sourceId: 'item',
      authPlan: {
        ...auth.authPlan,
        context: { kind: 'collection-item', items: [{ itemId: 'item', resourceId: 'resource', version: '1.0.0' }] },
      },
    },
  ])('分别接受合法独立阶段 %#', (intent) => {
    const scope = owner();
    const saved = createRemoteOperation(scope, intent as RemoteOperationIntent);
    expect(listRemoteOperations(scope)).toEqual([saved]);
  });

  it.each([
    { ...sign, targetId: 'not-a-node' },
    { ...sign, targetType: 4 },
    { ...sign, policyIds: [] },
    { ...sign, name: '混入旧意图字段' },
    { ...sign, contractPlan: { ...sign.contractPlan, unexpected: true } },
    { ...sign, contractPlan: { ...sign.contractPlan, contractId: 'old-contract' } },
    { ...sign, contractPlan: { ...sign.contractPlan, contractId: 'unreceived-contract' } },
    { ...sign, contractPlan: { ...sign.contractPlan, context: { ...exhibitContext, version: '^1.0.0' } } },
    { ...auth, sourceId: 'not-a-node' },
    { ...auth, targetId: 'different-exhibit' },
    { ...auth, policyIds: ['another-policy'] },
    { ...auth, authPlan: undefined },
    { ...auth, desiredStateSha256: 'f'.repeat(64) },
    {
      ...auth,
      authPlan: {
        ...auth.authPlan,
        before: { ...state, applications: [...state.applications, ...state.applications] },
      },
    },
    { ...add, previousIds: [] },
    { ...add, sourceId: 'another-collection' },
    { ...add, itemAddPlan: { ...itemAddPlan, items: [...itemAddPlan.items, ...itemAddPlan.items] } },
    { ...sign, kind: 'dependency-sign', targetType: 1 },
  ])('拒绝不完整、错身份、旧分支混入及伪摘要 %#', (intent) => {
    const scope = owner();
    expect(() => createRemoteOperation(scope, intent as RemoteOperationIntent)).toThrowError(
      expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }),
    );
    expect(listRemoteOperations(scope)).toEqual([]);
  });

  it('真实合同ID只能在sending后CAS记录；旧snapshot不能覆盖已确认ID', () => {
    const scope = owner();
    const prepared = createRemoteOperation(scope, sign);
    expect(() => recordRemoteOperationContract(scope, prepared, 'new-contract')).toThrowError(
      expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }),
    );
    const sending = markRemoteOperationSending(scope, prepared);
    const received = recordRemoteOperationContract(scope, sending, 'new-contract');
    expect(received.operation.contractPlan?.contractId).toBe('new-contract');
    expect(() => recordRemoteOperationContract(scope, sending, 'other-contract')).toThrowError(
      expect.objectContaining({ code: 'REMOTE_OPERATION_CHANGED' }),
    );
    expect(listRemoteOperations(scope)).toEqual([received]);
  });

  it('非签约阶段不能保存合同ID，签前合同也不能伪装本次新建', () => {
    const scope = owner();
    const edit = markRemoteOperationSending(scope, createRemoteOperation(scope, auth));
    expect(() => recordRemoteOperationContract(scope, edit, 'new-contract')).toThrowError(
      expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }),
    );
    const signing = markRemoteOperationSending(scope, createRemoteOperation(scope, sign));
    expect(() => recordRemoteOperationContract(scope, signing, 'old-contract')).toThrowError(
      expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }),
    );
  });

  it('坏持久计划保留原字节，不过滤后允许重签', () => {
    const scope = owner();
    const saved = createRemoteOperation(scope, sign);
    const file = path.join(remoteOperationsDirectory(scope), `${saved.operation.operationId}.json`);
    const raw = JSON.stringify({
      ...saved.operation,
      contractPlan: { ...sign.contractPlan, context: { kind: 'exhibit' } },
    });
    writeFileSync(file, raw);
    expect(() => listRemoteOperations(scope)).toThrowError(
      expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }),
    );
    expect(readFileSync(file, 'utf8')).toBe(raw);
  });

  it('pool应用即使摘要自洽也不能删除策略排除', () => {
    const scope = owner();
    const before = {
      ...state,
      exclusions: [{ resourceId: 'resource', excludedType: 'policyId' as const, excludedValue: 'policy' }],
    };
    const intent = {
      ...auth,
      kind: 'collection-item-auth' as const,
      targetId: 'collection',
      targetType: 4 as const,
      sourceId: 'item',
      editAction: undefined,
      previousStateSha256: authorizationPlanDigest(before),
      authPlan: {
        ...auth.authPlan,
        context: {
          kind: 'collection-item' as const,
          items: [{ itemId: 'item', resourceId: 'resource', version: '1.0.0' }],
        },
        before,
        desired: state,
      },
    };
    expect(() => createRemoteOperation(scope, intent)).toThrowError(
      expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }),
    );
    expect(listRemoteOperations(scope)).toEqual([]);
  });

  it.each([
    { requiredContracts: undefined },
    {
      requiredContracts: [
        { subjectId: 'upstream', subjectType: 1 as const, contractId: 'known', policyId: 'policy' },
        { subjectId: 'upstream', subjectType: 1 as const, contractId: 'known', policyId: 'policy' },
      ],
    },
    {
      requiredContracts: [
        { subjectId: 'upstream', subjectType: 1 as const, contractId: 'known', policyId: 'policy', unexpected: true },
      ],
    },
  ])('目录计划不允许丢失或伪造需核合同 %#', (change) => {
    const scope = owner();
    const items = [{ ...itemAddPlan.items[0]!, ...change }];
    expect(() =>
      createRemoteOperation(scope, {
        ...add,
        desiredStateSha256: authorizationPlanDigest(items),
        itemAddPlan: { ...itemAddPlan, items },
      } as RemoteOperationIntent),
    ).toThrowError(expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }));
  });

  it('多个单品可复用同一合同，持久元组必须一致', () => {
    const scope = owner();
    const requiredContracts = [
      { subjectId: 'upstream', subjectType: 1 as const, contractId: 'known', policyId: 'policy' },
    ];
    const items = [
      { ...itemAddPlan.items[0]!, requiredContracts },
      { resourceId: 'another-resource', itemTitle: '另一个单品', authExcludedItems: [], requiredContracts },
    ];
    expect(
      createRemoteOperation(scope, {
        ...add,
        desiredStateSha256: authorizationPlanDigest(items),
        itemAddPlan: { ...itemAddPlan, items },
      }).operation.kind,
    ).toBe('collection-item-add');
    const differentTypeItems = [
      items[0]!,
      { ...items[1]!, requiredContracts: [{ ...requiredContracts[0]!, subjectType: 4 as const }] },
    ];
    expect(() =>
      createRemoteOperation(owner(), {
        ...add,
        desiredStateSha256: authorizationPlanDigest(differentTypeItems),
        itemAddPlan: { ...itemAddPlan, items: differentTypeItems },
      }),
    ).toThrowError(expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }));
    const badItems = [
      items[0]!,
      { ...items[1]!, requiredContracts: [{ ...requiredContracts[0]!, policyId: 'different-policy' }] },
    ];
    expect(() =>
      createRemoteOperation(owner(), {
        ...add,
        desiredStateSha256: authorizationPlanDigest(badItems),
        itemAddPlan: { ...itemAddPlan, items: badItems },
      }),
    ).toThrowError(expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }));
  });

  it('明确目录分区只能在发送后CAS保存，计划摘要不随部分结果改写', () => {
    const scope = owner();
    const prepared = createRemoteOperation(scope, add);
    const outcome = { added: [], unchanged: [], failed: [{ resourceId: 'new-resource', reason: '平台明确拒绝此项' }] };
    expect(() => recordRemoteOperationItemAddOutcome(scope, prepared, outcome)).toThrowError(
      expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }),
    );
    const sending = markRemoteOperationSending(scope, prepared);
    const received = recordRemoteOperationItemAddOutcome(scope, sending, outcome);
    expect(received.operation.itemAddOutcome).toEqual(outcome);
    expect(received.operation.desiredStateSha256).toBe(add.desiredStateSha256);
    expect(received.operation.itemAddPlan).toEqual(itemAddPlan);
    expect(() => recordRemoteOperationItemAddOutcome(scope, sending, outcome)).toThrowError(
      expect.objectContaining({ code: 'REMOTE_OPERATION_CHANGED' }),
    );
    expect(() => recordRemoteOperationItemAddOutcome(scope, received, outcome)).toThrowError(
      expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }),
    );
  });

  it.each([
    { added: [], unchanged: [], failed: [] },
    {
      added: [{ resourceId: 'new-resource', itemTitle: '新单品' }],
      unchanged: [],
      failed: [{ resourceId: 'new-resource', reason: 'duplicate' }],
    },
    { added: [{ resourceId: 'new-resource', itemTitle: '另一标题' }], unchanged: [], failed: [] },
    { added: [], unchanged: [{ resourceId: 'new-resource', itemId: 'old-item', itemTitle: '新单品' }], failed: [] },
    { added: [], unchanged: [], failed: [{ resourceId: 'another-resource', reason: 'wrong source' }] },
  ])('坏分区不覆盖sending的原字节 %#', (outcome) => {
    const scope = owner();
    const sending = markRemoteOperationSending(scope, createRemoteOperation(scope, add));
    expect(() => recordRemoteOperationItemAddOutcome(scope, sending, outcome)).toThrowError(
      expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }),
    );
    expect(listRemoteOperations(scope)).toEqual([sending]);
  });
});

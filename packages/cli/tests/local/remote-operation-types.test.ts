import { describe, expectTypeOf, it } from 'vitest';
import type {
  RemoteOperationIntent,
  RemoteOperation,
  RemoteOperationIntentWithout,
} from '../../src/local/remoteOperations';
import type { NodeDeletePlan } from '../../src/local/nodeOperationPlans';

describe('远端写意图的编译期边界', () => {
  it('关系证明只属于自建合集移除，普通意图和其它动作不能携带', () => {
    type MarkedRemove = Extract<RemoteOperationIntent, { collectionProof: 'item-relations-v1' }>;
    type NodeInfo = Extract<RemoteOperationIntent, { kind: 'node-info' }>;
    expectTypeOf<MarkedRemove['kind']>().toEqualTypeOf<'exhibit-collection-edit'>();
    expectTypeOf<MarkedRemove['collectionAction']>().toEqualTypeOf<'remove'>();
    expectTypeOf<NodeInfo['collectionProof']>().toEqualTypeOf<undefined>();
    expectTypeOf<
      Omit<MarkedRemove, 'collectionAction'> & { collectionAction: 'add' }
    >().not.toMatchTypeOf<RemoteOperationIntent>();
  });

  it('节点删除必须带自己的计划，不能用资料修改或其它计划代替', () => {
    type Delete = Extract<RemoteOperationIntent, { kind: 'node-delete' }>;
    type Info = Extract<RemoteOperationIntent, { kind: 'node-info' }>;
    expectTypeOf<Delete['nodeDeletePlan']>().toEqualTypeOf<NodeDeletePlan>();
    expectTypeOf<Info['nodeDeletePlan']>().toEqualTypeOf<undefined>();
    expectTypeOf<Omit<Delete, 'nodeDeletePlan'>>().not.toMatchTypeOf<RemoteOperationIntent>();
    expectTypeOf<
      Omit<Info, 'nodeDeletePlan'> & { nodeDeletePlan: NodeDeletePlan }
    >().not.toMatchTypeOf<RemoteOperationIntent>();
  });

  it('策略set不能携带add正文或依赖计划，分配式省略保留其动作关联', () => {
    type SetPolicy = Extract<RemoteOperationIntent, { kind: 'exhibit-policy'; policyAction: 'set' }>;
    type PartialSet = Extract<
      RemoteOperationIntentWithout<'targetId' | 'targetType'>,
      { kind: 'exhibit-policy'; policyAction: 'set' }
    >;
    expectTypeOf<SetPolicy['policyStatus']>().toEqualTypeOf<0 | 1>();
    expectTypeOf<SetPolicy['policyTextSha256']>().toEqualTypeOf<undefined>();
    expectTypeOf<SetPolicy['contractPlan']>().toEqualTypeOf<undefined>();
    expectTypeOf<PartialSet['policyStatus']>().toEqualTypeOf<0 | 1>();
  });

  it('发送前签约意图不能预填合同回执，磁盘读模型仍保持原可选事实', () => {
    type Sign = Extract<RemoteOperationIntent, { kind: 'collection-item-sign' }>;
    expectTypeOf<Sign['contractPlan']['contractId']>().toEqualTypeOf<undefined>();
    expectTypeOf<RemoteOperation['nodeDeletePlan']>().toEqualTypeOf<NodeDeletePlan | undefined>();
    expectTypeOf<RemoteOperation['contractPlan']>().not.toBeNever();
  });

  it('写入主体由业务kind固定，合集合同应用不能写成节点主体', () => {
    expectTypeOf<Extract<RemoteOperationIntent, { kind: 'collection-item-auth' }>['targetType']>().toEqualTypeOf<4>();
    expectTypeOf<Extract<RemoteOperationIntent, { kind: 'node-info' }>['targetType']>().toEqualTypeOf<2>();
    expectTypeOf<Extract<RemoteOperationIntent, { kind: 'dependency-sign' }>['targetType']>().toEqualTypeOf<1 | 4>();
  });
});

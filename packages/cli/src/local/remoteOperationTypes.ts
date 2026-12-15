/**
 * 新写入意图的编译期契约：kind决定可提供的计划和必需事实。
 * 磁盘输入仍由remoteOperations的既有schema解析；此联合类型不改变旧记录的接受域，
 * 也不证明字符串ID、摘要、数组长度或跨字段业务关系已经有效。
 */
import type { AuthPlan, ContractPlan, ItemAddPlan } from './remoteOperationPlans';
import type { NodeAccessPlan, NodeDeletePlan } from './nodeOperationPlans';
import type {
  CollectionEditAction,
  CollectionRemovalProof,
  ExhibitCollectionCreatePlan,
} from './exhibitCollectionOperationPlans';

type CommonIntent<Target extends 1 | 2 | 4> = {
  targetId: string;
  targetType: Target;
  sourceId: string;
  policyIds: string[];
  previousIds: string[];
  requestSha256: string;
  previousStateSha256?: string;
  desiredStateSha256?: string;
};
type StateProof = { previousStateSha256: string; desiredStateSha256: string };
type NodePlan = { nodeTitle: string; nodeName: string; nodeDomain: string };
type ExhibitPlan = {
  presentableTitle: string;
  autoUpdateStatus: 0 | 1;
  sources: Array<{ resourceId: string; subjectType: 1 | 4; policyIds: string[]; contractIds: string[] }>;
};
type InitialContractPlan = Omit<ContractPlan, 'contractId'> & { contractId?: never };
type EditAction = 'info' | 'rewrite' | 'version' | 'auto-update' | 'theme-use';

// 未属于所选kind的字段显式为never，连变量传播和对象展开也不能混入另一类计划。
type DetailFields = {
  contractPlan: InitialContractPlan;
  authPlan: AuthPlan;
  itemAddPlan: ItemAddPlan;
  itemAddOutcome: never;
  nodeAccessPlan: NodeAccessPlan;
  nodeDeletePlan: NodeDeletePlan;
  version: string;
  name: string;
  policyTextSha256: string;
  policyTextComparison: 'exact';
  onlineStatus: 0 | 1;
  shelfStatus: 1 | 4 | 8;
  policyAction: 'add' | 'set';
  policyStatus: 0 | 1;
  editAction: EditAction | 'auth-scope';
  licensorSubjectType: 1 | 4;
  nodePlan: NodePlan;
  exhibitPlan: ExhibitPlan;
  collectionCreatePlan: ExhibitCollectionCreatePlan;
  collectionAction: CollectionEditAction;
  collectionProof: CollectionRemovalProof;
  collectionSelectionIds: string[];
  collectionOutcome: never;
};
type Intent<Kind extends string, Target extends 1 | 2 | 4, Fields> = CommonIntent<Target> & { kind: Kind } & Fields & {
    [Key in Exclude<keyof DetailFields, keyof Fields>]?: never;
  };

/** 各业务写意图；真实合法性还须经过既有运行期schema和最终远端核验。 */
export type RemoteOperationIntent =
  | Intent<'resource-shelf', 1, { shelfStatus: 1 | 4 | 8 }>
  | Intent<'dependency-sign', 1 | 4, Record<never, never>>
  | Intent<'exhibit-create', 2, { version: string; name: string; exhibitPlan: ExhibitPlan }>
  | Intent<'exhibit-collection-create', 2, { collectionCreatePlan: ExhibitCollectionCreatePlan }>
  | Intent<
      'exhibit-collection-edit',
      2,
      StateProof & { collectionSelectionIds: string[] } & (
          | { collectionAction: CollectionEditAction; collectionProof?: never }
          | { collectionAction: 'remove'; collectionProof: CollectionRemovalProof }
        )
    >
  | Intent<
      'exhibit-policy',
      2,
      { policyAction: 'add'; name: string; policyTextSha256: string; policyTextComparison?: 'exact' }
    >
  | Intent<'exhibit-policy', 2, { policyAction: 'set'; policyStatus: 0 | 1 }>
  | Intent<'exhibit-shelf', 2, { onlineStatus: 0 | 1 }>
  | Intent<'exhibit-edit', 2, StateProof & { editAction: EditAction }>
  | Intent<'exhibit-edit', 2, StateProof & { editAction: 'auth-scope'; authPlan: AuthPlan }>
  | Intent<'node-source-sign', 2, { name: string; licensorSubjectType: 1 | 4 }>
  | Intent<'node-create', 2, { nodePlan: NodePlan }>
  | Intent<'node-info', 2, StateProof>
  | Intent<'node-access', 2, StateProof & { nodeAccessPlan: NodeAccessPlan }>
  | Intent<'node-delete', 2, StateProof & { nodeDeletePlan: NodeDeletePlan }>
  | Intent<'exhibit-source-sign', 2, { contractPlan: InitialContractPlan }>
  | Intent<'collection-item-sign', 4, { contractPlan: InitialContractPlan }>
  | Intent<'collection-item-auth', 4, StateProof & { authPlan: AuthPlan }>
  | Intent<'collection-item-add', 4, StateProof & { itemAddPlan: ItemAddPlan }>;

/** 对联合类型逐成员省略字段，避免普通Omit丢失kind与计划字段的对应关系。 */
export type RemoteOperationIntentWithout<Key extends PropertyKey> = RemoteOperationIntent extends infer Member
  ? Member extends RemoteOperationIntent
    ? Omit<Member, Key>
    : never
  : never;

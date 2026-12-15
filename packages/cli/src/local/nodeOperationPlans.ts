/**
 * node-access/node-delete日志的持久化事实契约，由 remoteOperations.ts 在读写时验证。
 * 计划保存确认前快照、允许的请求和目标事实，用于事后比对，不是可自动重放的任务队列。
 * 摘要一致还必须满足账号、节点、字段白名单和业务前置，不能重算摘要来扩大可写范围。
 * 依据：engineering/产品设计/节点与展品/节点访问与删除.md；实际远端核验属于对应domain用例。
 */
import { z } from 'zod';
import { authorizationPlanDigest as digest } from './remoteOperationPlans';

const positive = z.number().int().positive().safe();
const id = z
  .string()
  .regex(/^[A-Za-z0-9_.-]+$/u)
  .refine((value) => value !== '.' && value !== '..');
const mode = z.enum(['public', 'private', 'paused']);
export const nodeSnapshotSchema = z
  .object({
    nodeId: positive,
    ownerUserId: positive,
    status: z.number().int(),
    nodeName: z.string().min(1),
    nodeDomain: z.string().min(1),
    nodeTitle: z.string().min(1),
    nodeShortDescription: z.string().nullable(),
    nodeLogo: z.string().nullable(),
    coverImage: z.string().nullable(),
    nodeThemeId: z.string().nullable(),
    nodeSuspendInfo: z.string().nullable(),
    exhibitMatchTags: z.array(z.string()).nullable(),
    accessMode: mode.nullable(),
  })
  .strict()
  .refine(
    (node) =>
      node.accessMode ===
      (node.status === 1 ? 'public' : node.status === 2 ? 'private' : node.status === 8 ? 'paused' : null),
  );
export const nodeAccessPlanSchema = z
  .object({
    before: nodeSnapshotSchema,
    desired: nodeSnapshotSchema,
    request: z
      .object({
        nodeId: positive,
        status: z.union([z.literal(1), z.literal(2), z.literal(8)]),
        nodeSuspendInfo: z.string().max(100).optional(),
      })
      .strict(),
  })
  .strict();
export const nodeDeleteAccountSchema = z
  .object({
    accountType: z.literal(2),
    ownerId: positive,
    ownerUserId: positive,
    status: z.literal(1),
    totalBalance: z.literal(0),
    availableBalance: z.literal(0),
    freezeBalance: z.literal(0),
  })
  .strict()
  .nullable();
export const nodeDeletedStateSchema = z
  .object({ nodeId: positive, ownerUserId: positive, status: z.literal(-1) })
  .strict();
export const nodeDeletePlanSchema = z
  .object({
    before: nodeSnapshotSchema,
    account: nodeDeleteAccountSchema,
    exhibitIds: z.array(id),
    desired: nodeDeletedStateSchema,
  })
  .strict();
export type NodeSnapshot = z.infer<typeof nodeSnapshotSchema>;
export type NodeAccessPlan = z.infer<typeof nodeAccessPlanSchema>;
export type NodeDeletePlan = z.infer<typeof nodeDeletePlanSchema>;
export type NodeDeleteAccount = z.infer<typeof nodeDeleteAccountSchema>;

/** 删除摘要同时绑定HTTP方法和路径；接口没有body，不能与普通资料修改混用。 */
export function nodeDeleteRequest(nodeId: number) {
  return { method: 'DELETE', path: `/v2/nodes/${nodeId}` };
}
/** 明确拒绝的恢复需比较节点、金融账户和完整展品集合，不能只看节点仍存在。 */
export function nodeDeleteBefore(plan: NodeDeletePlan) {
  return { node: plan.before, account: plan.account, exhibitIds: plan.exhibitIds };
}

type Planned = {
  kind: string;
  userId: number;
  targetId: string;
  sourceId: string;
  targetType: number;
  policyIds: string[];
  previousIds: string[];
  requestSha256: string;
  previousStateSha256?: string;
  desiredStateSha256?: string;
  nodeAccessPlan?: NodeAccessPlan;
  nodeDeletePlan?: NodeDeletePlan;
};
const common = [
  'kind',
  'userId',
  'env',
  'targetId',
  'targetType',
  'sourceId',
  'policyIds',
  'previousIds',
  'requestSha256',
  'previousStateSha256',
  'desiredStateSha256',
  'schemaVersion',
  'operationId',
  'state',
  'rejection',
  'createdAt',
];

/** 验证计划与允许写入的字段/原身份一致；非节点计划返回null，非法节点计划返回false。 */
export function validateNodeOperation(value: Planned): boolean | null {
  if (value.kind !== 'node-access' && value.kind !== 'node-delete')
    return value.nodeAccessPlan || value.nodeDeletePlan ? false : null;
  const plan = value.kind === 'node-access' ? value.nodeAccessPlan : value.nodeDeletePlan;
  if (
    !plan ||
    value.targetType !== 2 ||
    value.targetId !== String(plan.before.nodeId) ||
    value.sourceId !== value.targetId ||
    value.userId !== plan.before.ownerUserId ||
    value.policyIds.length ||
    value.previousIds.length ||
    !Object.keys(value).every((key) =>
      [...common, value.kind === 'node-access' ? 'nodeAccessPlan' : 'nodeDeletePlan'].includes(key),
    )
  )
    return false;
  if (value.kind === 'node-access') {
    const access = value.nodeAccessPlan!;
    const expected = {
      ...access.before,
      status: access.request.status,
      accessMode: access.request.status === 1 ? 'public' : access.request.status === 2 ? 'private' : 'paused',
      ...(access.request.nodeSuspendInfo === undefined ? {} : { nodeSuspendInfo: access.request.nodeSuspendInfo }),
    };
    return (
      [1, 2, 8].includes(access.before.status) &&
      access.request.nodeId === access.before.nodeId &&
      (access.request.nodeSuspendInfo === undefined ||
        access.request.nodeSuspendInfo.trim() === access.request.nodeSuspendInfo) &&
      digest(access.desired) === digest(expected) &&
      value.requestSha256 === digest(access.request) &&
      value.previousStateSha256 === digest(access.before) &&
      value.desiredStateSha256 === digest(access.desired)
    );
  }
  const deletion = value.nodeDeletePlan!;
  return (
    deletion.before.status === 8 &&
    (deletion.account === null ||
      (deletion.account.ownerId === deletion.before.nodeId && deletion.account.ownerUserId === value.userId)) &&
    deletion.desired.nodeId === deletion.before.nodeId &&
    deletion.desired.ownerUserId === value.userId &&
    new Set(deletion.exhibitIds).size === deletion.exhibitIds.length &&
    digest(deletion.exhibitIds) === digest([...deletion.exhibitIds].sort()) &&
    value.requestSha256 === digest(nodeDeleteRequest(deletion.before.nodeId)) &&
    value.previousStateSha256 === digest(nodeDeleteBefore(deletion)) &&
    value.desiredStateSha256 === digest(deletion.desired)
  );
}

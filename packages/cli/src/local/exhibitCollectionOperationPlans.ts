/**
 * 节点自建展品合集的日志契约。它与资源合集/授权创建分开，只保存不可重放的意图和ACK摘要。
 * 批量部分成功及快捷排序必须有绑定原请求的回执，不能用任意读回结果代替预期。
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { normalizePlatformName } from '../core/platformName';

const id = z
  .string()
  .regex(/^[A-Za-z0-9_.-]+$/u)
  .refine((value) => value !== '.' && value !== '..');
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
export const collectionActionSchema = z.enum(['add', 'remove', 'move', 'quick', 'direction', 'rules']);
export type CollectionEditAction = z.infer<typeof collectionActionSchema>;
export const collectionRemovalProofSchema = z.literal('item-relations-v1');
export type CollectionRemovalProof = z.infer<typeof collectionRemovalProofSchema>;
export const exhibitCollectionCreatePlanSchema = z
  .object({
    nodeId: z.number().int().positive().safe(),
    presentableName: z.string().min(1).max(60),
    presentableTitle: z.string().min(1).max(100),
    resourceTypeCode: id,
  })
  .strict();
export type ExhibitCollectionCreatePlan = z.infer<typeof exhibitCollectionCreatePlanSchema>;
export const exhibitCollectionOutcomeSchema = z
  .object({
    requestSha256: digest,
    expectedStateSha256: digest,
    failedIds: z.array(id).max(100),
  })
  .strict()
  .refine((value) => new Set(value.failedIds).size === value.failedIds.length);
export type ExhibitCollectionOutcome = z.infer<typeof exhibitCollectionOutcomeSchema>;

const common = [
  'kind',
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
  'userId',
  'env',
  'state',
  'rejection',
  'createdAt',
];
type Planned = {
  kind: string;
  targetId: string;
  targetType: number;
  sourceId: string;
  policyIds: string[];
  previousIds: string[];
  requestSha256: string;
  previousStateSha256?: string;
  desiredStateSha256?: string;
  state: string;
  collectionCreatePlan?: ExhibitCollectionCreatePlan;
  collectionAction?: CollectionEditAction;
  collectionProof?: CollectionRemovalProof;
  collectionSelectionIds?: string[];
  collectionOutcome?: ExhibitCollectionOutcome;
};
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** 新类型用严格白名单，旧类型不得借新增字段扩大接受域。 */
export function validateExhibitCollectionOperation(value: Planned): boolean | null {
  if (value.kind !== 'exhibit-collection-create' && value.kind !== 'exhibit-collection-edit')
    return value.collectionCreatePlan ||
      value.collectionAction ||
      value.collectionProof ||
      value.collectionSelectionIds ||
      value.collectionOutcome
      ? false
      : null;
  if (
    value.targetType !== 2 ||
    !/^[1-9]\d*$/u.test(value.sourceId) ||
    !Number.isSafeInteger(Number(value.sourceId)) ||
    value.policyIds.length ||
    value.previousIds.length
  )
    return false;
  if (value.kind === 'exhibit-collection-create') {
    const plan = value.collectionCreatePlan;
    return Boolean(
      plan &&
      plan.presentableTitle === plan.presentableTitle.trim() &&
      plan.presentableName === normalizePlatformName(plan.presentableName.trim()) &&
      value.targetId === String(plan.nodeId) &&
      value.sourceId === value.targetId &&
      value.requestSha256 === hash(plan) &&
      Object.keys(value).every((key) => [...common, 'collectionCreatePlan'].includes(key)),
    );
  }
  const selection = value.collectionSelectionIds;
  if (
    !value.collectionAction ||
    !value.previousStateSha256 ||
    !value.desiredStateSha256 ||
    !selection ||
    new Set(selection).size !== selection.length ||
    selection.length > 100 ||
    (value.collectionAction === 'add' ? selection.length === 0 : selection.length !== 0) ||
    (value.collectionProof !== undefined && value.collectionAction !== 'remove') ||
    !Object.keys(value).every((key) =>
      [...common, 'collectionAction', 'collectionProof', 'collectionSelectionIds', 'collectionOutcome'].includes(key),
    )
  )
    return false;
  const outcome = value.collectionOutcome;
  return (
    !outcome ||
    (value.state === 'sending' &&
      outcome.requestSha256 === value.requestSha256 &&
      outcome.failedIds.every((item) => selection.includes(item)) &&
      (value.collectionAction === 'add' || outcome.failedIds.length === 0))
  );
}

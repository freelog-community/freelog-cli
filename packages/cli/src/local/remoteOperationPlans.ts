/** 补签/应用/目录新增的持久事实；仅供精确读回，不是恢复时可重放的请求。 */
import { createHash } from 'node:crypto';
import semver from 'semver';
import { z } from 'zod';

const id = z
  .string()
  .regex(/^[A-Za-z0-9_.-]+$/u)
  .refine((value) => value !== '.' && value !== '..');
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const version = z.string().refine((value) => semver.valid(value) === value);
const unique = (values: string[]) => new Set(values).size === values.length;
const exclusion = z
  .object({ resourceId: id, excludedType: z.enum(['contractId', 'policyId']), excludedValue: id })
  .strict();
const contract = z.object({ contractId: id, policyId: id }).strict();
const application = z
  .object({ resourceId: id, valid: z.array(contract), excluded: z.array(contract) })
  .strict()
  .refine((value) => unique([...value.valid, ...value.excluded].map((item) => item.contractId)));
const authState = z
  .object({ exclusions: z.array(exclusion), applications: z.array(application) })
  .strict()
  .refine(
    (value) =>
      unique(value.applications.map((item) => item.resourceId)) &&
      unique(value.exclusions.map((item) => JSON.stringify(item))),
  );
const itemContext = z.object({ itemId: id.optional(), resourceId: id, version }).strict();
const context = z
  .discriminatedUnion('kind', [
    z
      .object({
        kind: z.literal('exhibit'),
        exhibitId: id,
        rootResourceId: id,
        rootSubjectType: z.union([z.literal(1), z.literal(4)]),
        version,
      })
      .strict(),
    z.object({ kind: z.literal('collection-item'), items: z.array(itemContext).min(1).max(100) }).strict(),
  ])
  .refine(
    (value) =>
      value.kind === 'exhibit' ||
      (unique(value.items.map((item) => item.resourceId)) &&
        unique(value.items.flatMap((item) => (item.itemId ? [item.itemId] : [])))),
  );

export const contractPlanSchema = z
  .object({
    context,
    subjectType: z.union([z.literal(1), z.literal(4)]),
    policyTextSha256: digest,
    contractId: id.optional(),
  })
  .strict();
export const authPlanSchema = z
  .object({
    context,
    action: z.enum(['apply', 'shelve']),
    subjectId: id,
    subjectType: z.union([z.literal(1), z.literal(4)]),
    contractId: id,
    policyId: id,
    before: authState,
    desired: authState,
  })
  .strict();
export const itemAddPlanSchema = z
  .object({
    before: z.array(
      z.object({ itemId: id, resourceId: id, itemTitle: z.string(), sortId: z.number().finite() }).strict(),
    ),
    items: z
      .array(
        z
          .object({
            resourceId: id,
            itemTitle: z.string().min(1),
            authExcludedItems: z.array(exclusion),
            requiredContracts: z
              .array(
                z
                  .object({
                    subjectId: id,
                    // Old journals lacked this field; read them without inventing a type or rewriting their digest.
                    subjectType: z.union([z.literal(1), z.literal(4)]).optional(),
                    contractId: id,
                    policyId: id,
                  })
                  .strict(),
              )
              .refine((items) => unique(items.map((item) => item.contractId))),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict()
  .refine(
    (value) =>
      unique(value.before.map((item) => item.itemId)) &&
      unique(value.before.map((item) => item.resourceId)) &&
      unique(value.items.map((item) => item.resourceId)) &&
      value.items.every((item) => !value.before.some((old) => old.resourceId === item.resourceId)) &&
      value.items
        .flatMap((item) => item.requiredContracts)
        .every((contract, _, all) =>
          all.every(
            (other) =>
              (other.subjectId !== contract.subjectId || other.subjectType === contract.subjectType) &&
              (other.contractId !== contract.contractId ||
                (other.subjectId === contract.subjectId &&
                  other.subjectType === contract.subjectType &&
                  other.policyId === contract.policyId)),
          ),
        ),
  );

export type ContractPlan = z.infer<typeof contractPlanSchema>;
export type AuthPlan = z.infer<typeof authPlanSchema>;
export type ItemAddPlan = z.infer<typeof itemAddPlanSchema>;
export const itemAddOutcomeSchema = z
  .object({
    added: z.array(z.object({ resourceId: id, itemTitle: z.string() }).strict()),
    unchanged: z.array(z.object({ resourceId: id, itemId: id, itemTitle: z.string() }).strict()),
    failed: z.array(z.object({ resourceId: id, reason: z.string() }).strict()),
  })
  .strict();
export type ItemAddOutcome = z.infer<typeof itemAddOutcomeSchema>;

function validItemAddOutcome(plan: ItemAddPlan, outcome: ItemAddOutcome): boolean {
  const ids = [...outcome.added, ...outcome.unchanged, ...outcome.failed].map((item) => item.resourceId);
  return (
    unique(ids) &&
    ids.length === plan.items.length &&
    plan.items.every((item) => ids.includes(item.resourceId)) &&
    outcome.added.every(
      (item) => plan.items.find((planned) => planned.resourceId === item.resourceId)?.itemTitle === item.itemTitle,
    ) &&
    unique(outcome.unchanged.map((item) => item.itemId)) &&
    outcome.unchanged.every((item) => !plan.before.some((old) => old.itemId === item.itemId))
  );
}

/** 对象键不影响摘要；数组仍由领域按集合/目录各自语义规范化，不能盲目排序目录。 */
export function authorizationPlanDigest(value: unknown): string {
  const canonical = (item: unknown): unknown =>
    Array.isArray(item)
      ? item.map(canonical)
      : item !== null && typeof item === 'object'
        ? Object.fromEntries(
            Object.entries(item)
              .sort(([a], [b]) => a.localeCompare(b, 'en'))
              .map(([key, child]) => [key, canonical(child)]),
          )
        : item;
  return createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex');
}

type PlannedIntent = {
  kind: string;
  targetId: string;
  targetType: number;
  sourceId: string;
  policyIds: string[];
  previousIds: string[];
  editAction?: string;
  previousStateSha256?: string;
  desiredStateSha256?: string;
  contractPlan?: ContractPlan;
  authPlan?: AuthPlan;
  itemAddPlan?: ItemAddPlan;
  itemAddOutcome?: ItemAddOutcome;
};
const common = [
  'kind',
  'targetId',
  'targetType',
  'sourceId',
  'policyIds',
  'previousIds',
  'requestSha256',
  'schemaVersion',
  'operationId',
  'userId',
  'env',
  'state',
  'rejection',
  'createdAt',
];
const node = (value: string) => /^[1-9]\d*$/u.test(value) && Number.isSafeInteger(Number(value));

/** 合集应用只可移除本合同的排除；不把自洽摘要当成任意映射修改的许可。 */
function validPoolApplication(plan: AuthPlan): boolean {
  const selectedExclusion = (item: AuthPlan['before']['exclusions'][number]) =>
    item.resourceId === plan.subjectId && item.excludedType === 'contractId' && item.excludedValue === plan.contractId;
  if (
    plan.before.exclusions.some(
      (item) =>
        item.resourceId === plan.subjectId && item.excludedType === 'policyId' && item.excludedValue === plan.policyId,
    )
  )
    return false;
  if (
    authorizationPlanDigest(plan.before.exclusions.filter((item) => !selectedExclusion(item))) !==
    authorizationPlanDigest(plan.desired.exclusions)
  )
    return false;
  const unselected = (state: AuthPlan['before']) =>
    state.applications.map((row) => ({
      resourceId: row.resourceId,
      valid: row.valid.filter((item) => row.resourceId !== plan.subjectId || item.contractId !== plan.contractId),
      excluded: row.excluded.filter((item) => row.resourceId !== plan.subjectId || item.contractId !== plan.contractId),
    }));
  if (authorizationPlanDigest(unselected(plan.before)) !== authorizationPlanDigest(unselected(plan.desired)))
    return false;
  const before = plan.before.applications.find((row) => row.resourceId === plan.subjectId);
  const desired = plan.desired.applications.find((row) => row.resourceId === plan.subjectId);
  return (
    !!before &&
    !!desired &&
    [...before.valid, ...before.excluded].some(
      (item) => item.contractId === plan.contractId && item.policyId === plan.policyId,
    ) &&
    desired.valid.some((item) => item.contractId === plan.contractId && item.policyId === plan.policyId) &&
    !desired.excluded.some((item) => item.contractId === plan.contractId)
  );
}

/** null表示旧分支；false表示不能持久发送的新计划，不能退回旧宽松分支。 */
export function validateAuthorizationOperation(value: PlannedIntent): boolean | null {
  const only = (...extra: string[]) => Object.keys(value).every((key) => [...common, ...extra].includes(key));
  if (value.kind === 'exhibit-source-sign' || value.kind === 'collection-item-sign') {
    const plan = value.contractPlan;
    if (
      !plan ||
      value.policyIds.length !== 1 ||
      !only('contractPlan') ||
      (plan.contractId && value.previousIds.includes(plan.contractId))
    )
      return false;
    if (value.kind === 'exhibit-source-sign')
      return value.targetType === 2 && node(value.targetId) && plan.context.kind === 'exhibit';
    return value.targetType === 4 && value.targetId !== value.sourceId && plan.context.kind === 'collection-item';
  }
  if ((value.kind === 'exhibit-edit' && value.editAction === 'auth-scope') || value.kind === 'collection-item-auth') {
    const plan = value.authPlan;
    if (
      !plan ||
      value.policyIds.length !== 1 ||
      value.policyIds[0] !== plan.policyId ||
      value.previousIds.length !== 0 ||
      value.previousStateSha256 !== authorizationPlanDigest(plan.before) ||
      value.desiredStateSha256 !== authorizationPlanDigest(plan.desired) ||
      !only('authPlan', 'editAction', 'previousStateSha256', 'desiredStateSha256')
    )
      return false;
    if (value.kind === 'exhibit-edit')
      return (
        value.targetType === 2 &&
        node(value.sourceId) &&
        plan.context.kind === 'exhibit' &&
        plan.context.exhibitId === value.targetId
      );
    return (
      value.targetType === 4 &&
      value.editAction === undefined &&
      plan.action === 'apply' &&
      plan.context.kind === 'collection-item' &&
      plan.context.items.length === 1 &&
      plan.context.items[0]!.itemId === value.sourceId &&
      validPoolApplication(plan)
    );
  }
  if (value.kind === 'collection-item-add') {
    const plan = value.itemAddPlan;
    return (
      !!plan &&
      value.targetType === 4 &&
      value.targetId === value.sourceId &&
      value.policyIds.length === 0 &&
      value.previousIds.length === plan.before.length &&
      plan.before.every((item) => value.previousIds.includes(item.itemId)) &&
      value.previousStateSha256 === authorizationPlanDigest(plan.before) &&
      value.desiredStateSha256 === authorizationPlanDigest(plan.items) &&
      (value.itemAddOutcome === undefined || validItemAddOutcome(plan, value.itemAddOutcome)) &&
      only('itemAddPlan', 'itemAddOutcome', 'previousStateSha256', 'desiredStateSha256')
    );
  }
  return value.contractPlan || value.authPlan || value.itemAddPlan || value.itemAddOutcome ? false : null;
}

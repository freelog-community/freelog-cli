/** 仅用于读取历史远端操作的附属字段；不再生成或推进依赖同步记录。 */
import { z } from 'zod';
import { candidateConfigurationSchema } from './authorizationDataSchema';

const id = z
  .string()
  .regex(/^[A-Za-z0-9_.-]+$/u)
  .refine((value) => value !== '.' && value !== '..');
const sha = z.string().regex(/^[a-f0-9]{64}$/u);
const unique = (values: readonly string[]) => new Set(values).size === values.length;

export const dependencySyncBindingSchema = z
  .object({
    workspaceId: sha,
    candidateKey: sha.nullable(),
    configurationKey: sha,
    licensee: z.object({ resourceId: id, subjectType: z.union([z.literal(1), z.literal(4)]) }).strict(),
    dependencyIds: z.array(id).min(1).refine(unique),
    scope: z.enum(['candidate', 'resource', 'published']),
  })
  .strict();

// stage和changeId都不含冒号，持久键stage:changeId才能无歧义；不按operationId吞掉后续付款阶段。
export const dependencySyncChangeInputSchema = z
  .object({
    changeId: id,
    stage: id,
    // 宿主私有的阶段预期修订；同一操作后续付款不能退回最初配置，也不能借别阶段覆盖新选择。
    expectedConfigurationKey: sha.optional(),
    // 是否仍需包精确读回候选配置由包声明，宿主不从stage名称或普通摘要推断。
    configurationRequired: z.literal(true).optional(),
    configuration: candidateConfigurationSchema.optional(),
  })
  .strict();

export const dependencySyncTerminalStatusSchema = z.enum(['synced', 'not-applicable', 'acknowledged-unapplied']);
export const dependencySyncChangeSchema = dependencySyncChangeInputSchema
  .extend({
    status: z.enum(['pending', 'synced', 'not-applicable', 'acknowledged-unapplied']),
  })
  .strict();

export const dependencySynchronizationSchema = z
  .object({
    binding: dependencySyncBindingSchema,
    changes: z
      .array(dependencySyncChangeSchema)
      .refine((changes) => unique(changes.map((change) => `${change.stage}:${change.changeId}`))),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (
      value.changes.some(
        (change) =>
          change.configuration !== undefined && change.configuration.subjectType !== value.binding.licensee.subjectType,
      )
    )
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: '同步配置与绑定主体不一致' });
  });

export type DependencySyncBinding = z.infer<typeof dependencySyncBindingSchema>;
export type DependencySyncChange = z.infer<typeof dependencySyncChangeSchema>;

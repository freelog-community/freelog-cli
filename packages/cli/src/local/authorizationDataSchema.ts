/** 版本数据和历史发布记录的形状边界；仅校验既有字段，不编辑依赖或执行授权工作流。 */
import { z } from 'zod';

const id = z
  .string()
  .regex(/^[A-Za-z0-9_.-]+$/u)
  .refine((value) => value !== '.' && value !== '..');
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const exclusion = z.object({ resourceId: id, excludedType: z.literal('contractId'), excludedValue: id }).strict();

/** 两类候选完整选择，不接受局部patch、未知字段或重复上抛/排除元组。 */
export const candidateConfigurationSchema = z
  .discriminatedUnion('subjectType', [
    z
      .object({
        subjectType: z.literal(1),
        baseUpcastResources: z.array(z.object({ resourceId: id }).strict()),
        authExcludedItems: z.array(exclusion),
      })
      .strict(),
    z.object({ subjectType: z.literal(4), authExcludedItems: z.array(exclusion) }).strict(),
  ])
  .superRefine((value, ctx) => {
    const excluded = value.authExcludedItems.map((item) =>
      JSON.stringify([item.resourceId, item.excludedType, item.excludedValue]),
    );
    if (new Set(excluded).size !== excluded.length)
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: '排除选择重复' });
    if (
      value.subjectType === 1 &&
      new Set(value.baseUpcastResources.map((item) => item.resourceId)).size !== value.baseUpcastResources.length
    )
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: '上抛选择重复' });
  });

/** 仅解析旧发行记录中的选择引用；当前流程不再创建或消费依赖授权选择。 */
export const dependencyPublicationConsumptionSchema = z
  .object({
    userId: z.number().int().positive().safe(),
    configuration: candidateConfigurationSchema,
    selection: z
      .object({ candidateKey: digest, configurationKey: digest, selectionRevision: z.string().uuid() })
      .strict()
      .optional(),
  })
  .strict();
export type DependencyPublicationConsumption = z.infer<typeof dependencyPublicationConsumptionSchema>;

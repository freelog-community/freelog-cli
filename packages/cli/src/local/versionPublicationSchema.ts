/** 新发行记录的完整写DTO边界；不从任意JSON或文件SHA推导授权配置已经保存。 */
import { z } from 'zod';
import { candidateConfigurationSchema, dependencyPublicationConsumptionSchema } from './authorizationDataSchema';

const id = z.string().min(1);
const property = z
  .object({
    key: id,
    name: id,
    defaultValue: z.string(),
    type: z.enum(['readonlyText', 'editableText', 'select']),
    remark: z.string().optional(),
    candidateItems: z.array(z.string()).optional(),
  })
  .strict();
export const versionPublicationPayloadSchema = z
  .object({
    resourceId: id,
    version: id,
    fileSha1: id,
    filename: id,
    description: z.string(),
    customPropertyDescriptors: z.array(property),
    dependencies: z.array(z.object({ resourceId: id, versionRange: id }).strict()),
    inputAttrs: z.array(z.object({ key: id, value: z.string() }).strict()),
    baseUpcastResources: z.array(z.object({ resourceId: id }).strict()),
    authExcludedItems: z.array(
      z.object({ resourceId: id, excludedType: z.literal('contractId'), excludedValue: id }).strict(),
    ),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (
      !candidateConfigurationSchema.safeParse({
        subjectType: 1,
        baseUpcastResources: value.baseUpcastResources,
        authExcludedItems: value.authExcludedItems,
      }).success
    )
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: '完整授权选择无效' });
  });
export type VersionPublicationPayload = z.infer<typeof versionPublicationPayloadSchema>;
export const versionPublicationSchema = z
  .object({
    resourceTypeCode: id,
    expectedPayload: versionPublicationPayloadSchema,
    consumption: dependencyPublicationConsumptionSchema,
  })
  .strict()
  .superRefine((value, ctx) => {
    const configuration = value.consumption.configuration;
    if (
      configuration.subjectType !== 1 ||
      JSON.stringify(configuration) !==
        JSON.stringify({
          subjectType: 1,
          baseUpcastResources: value.expectedPayload.baseUpcastResources,
          authExcludedItems: value.expectedPayload.authExcludedItems,
        })
    )
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: '发行配置与消费引用不同' });
  });
export type VersionPublication = z.infer<typeof versionPublicationSchema>;

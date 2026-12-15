/**
 * 合集表单的数据协议和纯转换：外部JSON、草稿元数据、校验、指纹与发布DTO。
 * 不读取文件、环境或平台；磁盘状态由store持有，平台与交互编排由service持有。
 * 表单/草稿schema及JSON字段顺序保持原协议，不在模型层补造线上缺失字段。
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { CliError } from '../../../core/errors';

export const formSchema = z
  .object({
    $schema: z.literal('freelog-cli.collection-form.v1'),
    inputs: z.array(z.object({ key: z.string(), value: z.string() }).strict()),
    properties: z.array(
      z.object({ key: z.string(), name: z.string(), value: z.string(), description: z.string() }).strict(),
    ),
    options: z.array(
      z
        .object({
          key: z.string(),
          name: z.string(),
          kind: z.enum(['input', 'select']),
          value: z.string().optional(),
          values: z.array(z.string()).optional(),
          description: z.string(),
        })
        .strict(),
    ),
    description: z.string(),
    display: z
      .object({
        sort: z.enum(['ascending', 'descending']),
        title: z.enum(['resource-title', 'serial-number', 'custom', 'hidden']),
        number: z.boolean(),
        image: z.boolean(),
        description: z.boolean(),
        view: z.enum(['list', 'card']),
      })
      .strict(),
    dependencies: z.array(z.object({ resourceId: z.string(), versionRange: z.string() }).strict()),
  })
  .strict();

export type CollectionForm = z.infer<typeof formSchema>;

export type AuthExcludedItem = { resourceId: string; excludedType: 'contractId' | 'policyId'; excludedValue: string };

export type FormDraft = {
  schemaVersion: 1;
  resourceId: string;
  resourceTypeCode: string;
  env: string;
  publishedBaselineFingerprint: string;
  baseline: CollectionForm;
  form: CollectionForm;
  authExcludedItems: AuthExcludedItem[];
  authState: 'known-empty' | 'unknown';
  createdAt: string;
  updatedAt: string;
};

export const draftSchema: z.ZodType<FormDraft> = z
  .object({
    schemaVersion: z.literal(1),
    resourceId: z.string().min(1),
    resourceTypeCode: z.string().min(1),
    env: z.string().min(1),
    publishedBaselineFingerprint: z.string().length(64),
    baseline: formSchema,
    form: formSchema,
    authExcludedItems: z.array(
      z
        .object({ resourceId: z.string(), excludedType: z.enum(['contractId', 'policyId']), excludedValue: z.string() })
        .strict(),
    ),
    authState: z.enum(['known-empty', 'unknown']),
    createdAt: z.string().min(1),
    updatedAt: z.string().min(1),
  })
  .strict();

/** 对规范化表单生成发布前冲突检测用 SHA-256 指纹。 */
export function collectionFormFingerprint(value: CollectionForm): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function defaultDisplay(): CollectionForm['display'] {
  return { sort: 'ascending', title: 'resource-title', number: true, image: true, description: true, view: 'list' };
}

/** 尚无已发快照时的稳定空基线；当前类型的新字段由用例另补到编辑稿。 */
export function emptyForm(): CollectionForm {
  return {
    $schema: 'freelog-cli.collection-form.v1',
    inputs: [],
    properties: [],
    options: [],
    description: '',
    display: defaultDisplay(),
    dependencies: [],
  };
}

function normalizeDisplay(raw: unknown): CollectionForm['display'] {
  const value = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const allowed: Record<string, string[]> = {
    collection_sort_list: ['collection_sort_ascending', 'collection_sort_descending'],
    collection_item_title: [
      'collection_item_title_rtitle',
      'collection_item_title_sn',
      'collection_item_title_custom',
      'collection_item_title_empty',
    ],
    collection_item_no_display: ['collection_item_no_display_show', 'collection_item_no_display_hide'],
    collection_item_image_display: ['collection_item_image_display_show', 'collection_item_image_display_hide'],
    collection_item_descr_display: ['collection_item_descr_display_show', 'collection_item_descr_display_hide'],
    collection_view: ['collection_view_list', 'collection_view_card'],
  };
  for (const [key, values] of Object.entries(allowed)) {
    if (key in value && (typeof value[key] !== 'string' || !values.includes(value[key] as string)))
      throw new CliError('已发布合集含未知展示设置，不能无损恢复', 'COLLECTION_FORM_RESPONSE_INVALID');
  }
  const sort = value.collection_sort_list === 'collection_sort_descending' ? 'descending' : 'ascending';
  const titleMap: Record<string, CollectionForm['display']['title']> = {
    collection_item_title_rtitle: 'resource-title',
    collection_item_title_sn: 'serial-number',
    collection_item_title_custom: 'custom',
    collection_item_title_empty: 'hidden',
  };
  return {
    sort,
    title: titleMap[String(value.collection_item_title)] ?? 'resource-title',
    number: value.collection_item_no_display !== 'collection_item_no_display_hide',
    image: value.collection_item_image_display !== 'collection_item_image_display_hide',
    description: value.collection_item_descr_display !== 'collection_item_descr_display_hide',
    view: value.collection_view === 'collection_view_card' ? 'card' : 'list',
  };
}

/** 将完整线上快照转换为外部表单；未知或不完整字段拒绝，不补空覆盖。 */
export function fromPublished(raw: Record<string, unknown>): CollectionForm {
  if (
    !Array.isArray(raw.customPropertyDescriptors) ||
    !Array.isArray(raw.systemPropertyDescriptors) ||
    !Array.isArray(raw.dependencies) ||
    typeof raw.description !== 'string' ||
    !raw.catalogueProperty ||
    typeof raw.catalogueProperty !== 'object' ||
    Array.isArray(raw.catalogueProperty)
  ) {
    throw new CliError('已发布合集表单字段不完整，拒绝补空覆盖', 'COLLECTION_FORM_RESPONSE_INVALID');
  }
  const descriptors = raw.customPropertyDescriptors;
  const properties: CollectionForm['properties'] = [];
  const options: CollectionForm['options'] = [];
  for (const descriptor of descriptors) {
    if (!descriptor || typeof descriptor !== 'object')
      throw new CliError('已发布表单含无效属性描述符', 'COLLECTION_FORM_UNKNOWN_DESCRIPTOR');
    const item = descriptor as Record<string, unknown>;
    const key = item.key;
    const name = item.name;
    const description = item.remark ?? '';
    if (
      typeof key !== 'string' ||
      !key ||
      typeof name !== 'string' ||
      !name ||
      typeof description !== 'string' ||
      typeof item.defaultValue !== 'string'
    )
      throw new CliError('已发布表单含不完整属性描述符', 'COLLECTION_FORM_UNKNOWN_DESCRIPTOR');
    if (item.type === 'readonlyText') properties.push({ key, name, value: item.defaultValue, description });
    else if (item.type === 'editableText')
      options.push({ key, name, kind: 'input', value: item.defaultValue, description });
    else if (
      item.type === 'select' &&
      Array.isArray(item.candidateItems) &&
      item.candidateItems.every((value) => typeof value === 'string')
    ) {
      if (item.defaultValue !== item.candidateItems[0])
        throw new CliError('下拉配置默认值不在候选首项，不能无损恢复', 'COLLECTION_FORM_UNKNOWN_DESCRIPTOR');
      options.push({ key, name, kind: 'select', values: item.candidateItems, description });
    } else
      throw new CliError(
        `已发布表单包含当前协议不支持的描述符类型 ${String(item.type)}`,
        'COLLECTION_FORM_UNKNOWN_DESCRIPTOR',
      );
  }
  const inputs: CollectionForm['inputs'] = [];
  for (const item of raw.systemPropertyDescriptors) {
    if (!item || typeof item !== 'object' || Array.isArray(item))
      throw new CliError('系统属性描述符无效', 'COLLECTION_FORM_RESPONSE_INVALID');
    const field = item as Record<string, unknown>;
    if (field.insertMode === 2) {
      if (typeof field.key !== 'string' || typeof field.valueDisplay !== 'string')
        throw new CliError('系统附加值字段无效', 'COLLECTION_FORM_RESPONSE_INVALID');
      inputs.push({ key: field.key, value: field.valueDisplay });
    } else if (field.insertMode !== 1) throw new CliError('系统属性来源无效', 'COLLECTION_FORM_RESPONSE_INVALID');
  }
  const dependencies = raw.dependencies.map((item) => {
    if (
      !item ||
      typeof item !== 'object' ||
      Array.isArray(item) ||
      typeof item.resourceId !== 'string' ||
      typeof item.versionRange !== 'string'
    )
      throw new CliError('依赖读取字段无效', 'COLLECTION_FORM_RESPONSE_INVALID');
    return { resourceId: item.resourceId, versionRange: item.versionRange };
  });
  return validateForm(
    {
      $schema: 'freelog-cli.collection-form.v1',
      inputs,
      properties,
      options,
      description: raw.description,
      display: normalizeDisplay(raw.catalogueProperty),
      dependencies,
    },
    true,
  );
}

/** 校验授权排除映射；无法证明格式有效时返回未知，不补造空映射。 */
export function parseAuthExcludedItems(value: unknown): AuthExcludedItem[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const result: AuthExcludedItem[] = [];
  const identifier = (raw: unknown): raw is string =>
    typeof raw === 'string' && raw.length > 0 && !/[\s\p{Cc}\p{Cf}]/u.test(raw);
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return undefined;
    const raw = item as Record<string, unknown>;
    if (
      !identifier(raw.resourceId) ||
      (raw.excludedType !== 'contractId' && raw.excludedType !== 'policyId') ||
      !identifier(raw.excludedValue)
    )
      return undefined;
    result.push({ resourceId: raw.resourceId, excludedType: raw.excludedType, excludedValue: raw.excludedValue });
  }
  return result;
}

function assertKey(key: string): void {
  if (!/^[a-zA-Z]([a-zA-Z0-9_]{1,29})?$/.test(key))
    throw new CliError('属性 key 必须为 2-30 位字母开头的字母、数字或下划线', 'COLLECTION_FORM_KEY_INVALID');
}

/** 外部 JSON 与发布前共用校验；strict schema 先拒绝未知顶层字段。 */
export function validateForm(value: unknown, allowEmptyInputs = false, supportsOptions = true): CollectionForm {
  const parsed = formSchema.safeParse(value);
  if (!parsed.success)
    throw new CliError('合集表单 JSON 不符合 freelog-cli.collection-form.v1', 'COLLECTION_FORM_INVALID');
  const form = parsed.data;
  if (form.properties.length > 30 || form.options.length > 30)
    throw new CliError('属性和可选配置各最多30项', 'COLLECTION_FORM_TOO_MANY');
  if (!supportsOptions && form.options.length > 0)
    throw new CliError('当前合集类型不支持可选配置', 'COLLECTION_FORM_OPTIONS_UNSUPPORTED');
  const keys = new Set<string>();
  const names = new Set<string>();
  for (const input of form.inputs) {
    if (!input.key)
      throw new CliError('系统属性 key 不能为空；值范围由当前系统配置决定', 'COLLECTION_FORM_INPUT_INVALID');
    if (keys.has(input.key)) throw new CliError('属性和配置 key 不能重复', 'COLLECTION_FORM_KEY_DUPLICATE');
    keys.add(input.key);
  }
  for (const entry of [...form.properties, ...form.options]) {
    assertKey(entry.key);
    if (
      !entry.name ||
      entry.name.length > 50 ||
      entry.description.length > 50 ||
      keys.has(entry.key) ||
      names.has(entry.name)
    ) {
      throw new CliError('属性/配置名称、说明、key 不符合长度或重复约束', 'COLLECTION_FORM_FIELD_INVALID');
    }
    keys.add(entry.key);
    names.add(entry.name);
    if ('value' in entry && entry.value !== undefined && entry.value.length > 140)
      throw new CliError('属性/文本配置值不能超过140字符', 'COLLECTION_FORM_VALUE_LONG');
    if ('kind' in entry && entry.kind === 'input' && (entry.value === undefined || entry.values !== undefined))
      throw new CliError('input 配置必须给 value，不能附带 values', 'COLLECTION_FORM_OPTION_INVALID');
    if ('kind' in entry && entry.kind === 'select') {
      const values = entry.values;
      if (
        entry.value !== undefined ||
        !values ||
        values.length === 0 ||
        values.length > 30 ||
        values.some((item) => !item || item.length > 140) ||
        new Set(values).size !== values.length
      ) {
        throw new CliError('select 配置必须有 1-30 个不重复且不超过140字符的候选值', 'COLLECTION_FORM_OPTION_INVALID');
      }
    }
  }
  if (
    form.dependencies.some((item) => !item.resourceId || !item.versionRange) ||
    new Set(form.dependencies.map((item) => item.resourceId)).size !== form.dependencies.length
  ) {
    throw new CliError('依赖必须有 resourceId、versionRange 且不能重复', 'COLLECTION_FORM_DEP_INVALID');
  }
  if (!allowEmptyInputs && form.inputs.some((item) => !item.key))
    throw new CliError('系统属性不能为空', 'COLLECTION_FORM_INPUT_INVALID');
  return form;
}

/** 将稳定外部表单协议完整映射为 updateCollection 的平台 payload。 */
export function toCollectionUpdatePayload(
  form: CollectionForm,
  resourceId: string,
  authExcludedItems: AuthExcludedItem[],
  isMergeCatalogueDraft: 0 | 1,
): Record<string, unknown> {
  return {
    resourceId,
    inputAttrs: form.inputs,
    customPropertyDescriptors: [
      ...form.properties.map((item) => ({
        key: item.key,
        name: item.name,
        defaultValue: item.value,
        type: 'readonlyText' as const,
        remark: item.description,
      })),
      ...form.options.map((item) =>
        item.kind === 'input'
          ? {
              key: item.key,
              name: item.name,
              defaultValue: item.value!,
              type: 'editableText' as const,
              remark: item.description,
            }
          : {
              key: item.key,
              name: item.name,
              defaultValue: item.values![0]!,
              type: 'select' as const,
              candidateItems: item.values!,
              remark: item.description,
            },
      ),
    ],
    description: form.description,
    catalogueProperty: {
      collection_sort_list:
        form.display.sort === 'ascending' ? 'collection_sort_ascending' : 'collection_sort_descending',
      collection_item_title: {
        'resource-title': 'collection_item_title_rtitle',
        'serial-number': 'collection_item_title_sn',
        custom: 'collection_item_title_custom',
        hidden: 'collection_item_title_empty',
      }[form.display.title],
      collection_item_no_display: form.display.number
        ? 'collection_item_no_display_show'
        : 'collection_item_no_display_hide',
      collection_item_image_display: form.display.image
        ? 'collection_item_image_display_show'
        : 'collection_item_image_display_hide',
      collection_item_descr_display: form.display.description
        ? 'collection_item_descr_display_show'
        : 'collection_item_descr_display_hide',
      collection_view: form.display.view === 'list' ? 'collection_view_list' : 'collection_view_card',
    },
    dependencies: form.dependencies,
    authExcludedItems,
    isMergeCatalogueDraft,
  };
}

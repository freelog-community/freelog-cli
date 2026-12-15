/**
 * 属性表单：自定义属性（readonlyText）与系统附加 value。
 * 键写下后不能改；自定义 ≤30 条、值 ≤140（对照 Console 版本创建页 140，创建向导为 100，取宽者）；
 * 改附加value须已有文件，按类型字段元数据及格式校验，不依赖只读文件解析完成。
 */

import { CliError } from '../../../../core/errors';
import { headlessPrompts } from '../../../../core/headlessInteraction';
import type { PromptPort } from '../../../../ports/interaction';
import { readDraft, writeDraft } from '../../../../local/draft';
import { resolveIdentity } from '../../../../local/resolve';
import { withProjectLock } from '../../../../local/lock';
import { beginDraftEdit, type DraftEditApis } from '../draftEdit';
import { assertKeyUnchanged, parseLine } from './parseLine';
import { assertValidKey } from '../../../resourceProperties/key';
import { previewLine } from './preview';
import {
  assertNoSystemAttributeConflict,
  assertSystemAttributeValue,
  loadAttributeNamespace,
  loadTypeSystemAttributes,
  type SystemAttributeApis,
} from '../../../resourceProperties/systemAttributes';
import { reconcileInputAttrs } from '../inputAttrs';
import {
  assertCustomPropertyDescriptors,
  MAX_PROPERTY_ITEMS as MAX_CUSTOM,
  MAX_PROPERTY_VALUE as MAX_VALUE,
  MAX_PROPERTY_NAME as MAX_NAME,
  MAX_PROPERTY_REMARK as MAX_REMARK,
} from './customProperties';

/** 保存结果只在写盘正常返回后生成；preview由命令层决定是否展示。 */
export type AttributeWriteReceipt = {
  action: 'add' | 'set' | 'rm' | 'discard';
  key: string;
  resourceId: string;
  draftFile: string;
  draftCreated: boolean;
  published: false;
  preview: string;
} & ({ saved: true; cancelled?: never } | { saved: false; cancelled: true });

export type AttributeList = {
  customAttributes: Record<string, unknown>[];
  systemAttributes: {
    key: string;
    name: string;
    value: unknown;
    format: number;
    editable: boolean;
    contentRule: Record<string, unknown>;
  }[];
  definitionsAvailable: boolean;
};

const attributeFormats: Record<number, string> = {
  4: '日期',
  5: '日期时间',
  6: '文本',
  7: '多行文本',
  8: '整数',
  9: '小数',
  10: '枚举',
};

/** 属性名称 ≤50（对照 Console fResourcePropertyEditorDrawer alert_naming_convention_attribute_name）。 */
function assertValidName(name: string): void {
  if (name.length > MAX_NAME) {
    // i18n: alert_naming_convention_attribute_name
    throw new CliError('名称不能超过50个字符', 'ATTR_NAME_LONG');
  }
}

/** 属性说明 ≤50（对照 Console alert_key_remark_length）。 */
function assertValidRemark(remark: string): void {
  if (remark.length > MAX_REMARK) {
    // i18n: alert_key_remark_length
    throw new CliError('不能超过50个字符。', 'ATTR_REMARK_LONG');
  }
}

function isCustom(item: Record<string, unknown>): boolean {
  return item.type !== 'editableText' && item.type !== 'select';
}

/** 加自定义属性：校验键/值/30 条上限/重复后确认写稿；系统附加走 set（须已有 fileSha1）。 */
export async function attrAdd(
  cwd: string,
  input: {
    line?: string;
    file?: string;
    yes?: boolean;
    prompts?: PromptPort;
    homeDir?: string;
    apis?: SystemAttributeApis & DraftEditApis;
  },
): Promise<AttributeWriteReceipt> {
  return withProjectLock(cwd, () => attrAddLocked(cwd, input), 'version-attr-add');
}

async function attrAddLocked(
  cwd: string,
  input: {
    line?: string;
    file?: string;
    yes?: boolean;
    prompts?: PromptPort;
    homeDir?: string;
    apis?: SystemAttributeApis & DraftEditApis;
  },
): Promise<AttributeWriteReceipt> {
  const edit = await beginDraftEdit(cwd, { ...input, allowCreate: true });
  const { identity, draft } = edit;
  const parsed = parseLine(input.line ?? '');
  if (!parsed.name || !parsed.key) {
    // i18n: cli.attr.name_key_required
    throw new CliError('自定义属性需要名称和键', 'ATTR_FIELDS');
  }
  assertValidKey(parsed.key);
  assertValidName(parsed.name);
  assertValidRemark(parsed.remark ?? '');
  if (parsed.value !== undefined && parsed.value.length > MAX_VALUE) {
    // i18n: cli.attr.value_too_long
    throw new CliError('自定义属性值最长 140', 'ATTR_VALUE_LONG');
  }
  const list = draft.customPropertyDescriptors ?? [];
  const custom = list.filter((item) => isCustom(item) && item.type !== 'select');
  if (custom.length >= MAX_CUSTOM) {
    // i18n: cli.attr.full
    throw new CliError('最多可添加30个属性', 'ATTR_FULL');
  }
  if (list.some((item) => item.key === parsed.key)) {
    // i18n: cli.attr.duplicate
    throw new CliError(`键 ${parsed.key} 已存在`, 'ATTR_DUPLICATE');
  }
  if (
    parsed.name &&
    list.some((item) => item.name === parsed.name) &&
    !list.some((item) => item.key === parsed.key && item.name === parsed.name)
  ) {
    // i18n: alert_key_name_exist
    throw new CliError('名称已存在', 'ATTR_NAME_DUPLICATE');
  }
  const system = await loadAttributeNamespace({
    typeCode: identity.typeCode,
    metadataSource: 'type',
    apis: input.apis,
    includeDefinitions: false,
  });
  assertNoSystemAttributeConflict(system, { key: parsed.key, name: parsed.name });
  const preview = await (input.prompts ?? headlessPrompts).confirmWrite(previewLine(parsed), input.yes);
  list.push({
    name: parsed.name,
    key: parsed.key,
    remark: parsed.remark ?? '',
    defaultValue: parsed.value ?? '',
    type: 'readonlyText',
  });
  assertCustomPropertyDescriptors(list);
  draft.customPropertyDescriptors = list;
  await edit.commitCheck();
  writeDraft(cwd, identity.n, draft);
  return {
    action: 'add',
    key: parsed.key,
    resourceId: identity.resourceId!,
    draftFile: `.freelog/${identity.n}.version.json`,
    draftCreated: edit.draftCreated,
    saved: true,
    published: false,
    preview,
  };
}

/** 改属性：先按键定位自定义属性改值/名/说明；定位不到且键对应附加属性时改 inputAttrs（须 fileSha1）。 */
export async function attrSet(
  cwd: string,
  input: {
    line?: string;
    file?: string;
    yes?: boolean;
    prompts?: PromptPort;
    homeDir?: string;
    apis?: SystemAttributeApis & DraftEditApis;
  },
): Promise<AttributeWriteReceipt> {
  return withProjectLock(cwd, () => attrSetLocked(cwd, input), 'version-attr-set');
}

async function attrSetLocked(
  cwd: string,
  input: {
    line?: string;
    file?: string;
    yes?: boolean;
    prompts?: PromptPort;
    homeDir?: string;
    apis?: SystemAttributeApis & DraftEditApis;
  },
): Promise<AttributeWriteReceipt> {
  const edit = await beginDraftEdit(cwd, input);
  const { identity, draft } = edit;
  const parsed = parseLine(input.line ?? '');
  const list = draft.customPropertyDescriptors ?? [];
  const found = list.find((item) => item.key === parsed.key || item.name === parsed.name);
  if (found && (found.type === 'editableText' || found.type === 'select')) {
    // i18n: cli.attr.use_option
    throw new CliError('可选配置请用 version option set', 'ATTR_USE_OPTION');
  }
  if (found) {
    assertKeyUnchanged(String(found.key), parsed.key);
    assertValidName(parsed.name ?? String(found.name ?? ''));
    assertValidRemark(parsed.remark ?? String(found.remark ?? ''));
    if (parsed.value !== undefined) {
      if (parsed.value.length > MAX_VALUE) {
        // i18n: cli.attr.value_too_long
        throw new CliError('自定义属性值最长 140', 'ATTR_VALUE_LONG');
      }
      found.defaultValue = parsed.value;
    }
    if (parsed.name && list.some((item) => item.name === parsed.name && item.key !== found.key)) {
      // i18n: alert_key_name_exist
      throw new CliError('名称已存在', 'ATTR_NAME_DUPLICATE');
    }
    const system = await loadAttributeNamespace({
      typeCode: identity.typeCode,
      metadataSource: 'type',
      apis: input.apis,
      includeDefinitions: false,
    });
    assertNoSystemAttributeConflict(system, { key: String(found.key), name: parsed.name ?? String(found.name ?? '') });
    if (parsed.name) {
      found.name = parsed.name;
    }
    if (parsed.remark !== undefined) {
      found.remark = parsed.remark;
    }
    const preview = await (input.prompts ?? headlessPrompts).confirmWrite(previewLine(parsed), input.yes);
    assertCustomPropertyDescriptors(list);
    await edit.commitCheck();
    writeDraft(cwd, identity.n, draft);
    return {
      action: 'set',
      key: String(found.key),
      resourceId: identity.resourceId!,
      draftFile: `.freelog/${identity.n}.version.json`,
      draftCreated: edit.draftCreated,
      saved: true,
      published: false,
      preview,
    };
  }

  if (!parsed.key) {
    // i18n: cli.attr.not_found
    throw new CliError('找不到这条属性', 'ATTR_NOT_FOUND');
  }
  if (!draft.fileSha1) {
    // i18n: cli.attr.need_file
    throw new CliError('改附加属性须已有准备好的文件，请先 create-version --prepare 或拉取版本稿', 'ATTR_NEED_FILE');
  }
  if (parsed.value === undefined) {
    throw new CliError('附加属性必须提供值；清空请显式使用 值=', 'ATTR_SYSTEM_VALUE_REQUIRED');
  }
  if (
    parsed.name !== undefined ||
    parsed.remark !== undefined ||
    parsed.defaultValue !== undefined ||
    parsed.mode !== undefined ||
    parsed.options !== undefined
  ) {
    throw new CliError('系统附加属性只允许使用 键=... 值=...，不能修改名称、说明或输入方式', 'ATTR_SYSTEM_FIELDS');
  }
  const system = await loadTypeSystemAttributes({ typeCode: identity.typeCode, apis: input.apis });
  const definition = system.find((item) => item.key === parsed.key);
  if (!definition)
    throw new CliError(`当前类型没有系统附加属性 ${parsed.key}；请先 version attr list`, 'ATTR_SYSTEM_UNKNOWN');
  assertSystemAttributeValue(definition, parsed.value);
  const extras = draft.inputAttrs ?? [];
  const extra = extras.find((item) => item.key === parsed.key);
  if (extra) {
    extra.value = parsed.value ?? '';
  } else {
    extras.push({ key: parsed.key, value: parsed.value ?? '' });
  }
  const reconciled = reconcileInputAttrs({
    inputAttrs: extras,
    orphanedInputAttrs: draft.orphanedInputAttrs,
    attributes: system,
  });
  draft.inputAttrs = reconciled.inputAttrs;
  draft.orphanedInputAttrs = reconciled.orphanedInputAttrs;
  // 仅校验了字段定义，不把一次附加值编辑冒充文件解析完成。
  const preview = await (input.prompts ?? headlessPrompts).confirmWrite(previewLine(parsed), input.yes);
  await edit.commitCheck();
  writeDraft(cwd, identity.n, draft);
  return {
    action: 'set',
    key: definition.key,
    resourceId: identity.resourceId!,
    draftFile: `.freelog/${identity.n}.version.json`,
    draftCreated: edit.draftCreated,
    saved: true,
    published: false,
    preview,
  };
}

/** 删自定义属性；可选配置（select/editableText）不受影响，找不到报错。 */
export async function attrRm(
  cwd: string,
  key: string,
  input: { file?: string; yes?: boolean; prompts?: PromptPort } = {},
): Promise<AttributeWriteReceipt> {
  return withProjectLock(cwd, () => attrRmLocked(cwd, key, input), 'version-attr-rm');
}

async function attrRmLocked(
  cwd: string,
  key: string,
  input: { file?: string; yes?: boolean; prompts?: PromptPort },
): Promise<AttributeWriteReceipt> {
  const edit = await beginDraftEdit(cwd, input);
  const { identity, draft } = edit;
  const list = draft.customPropertyDescriptors ?? [];
  const next = list.filter((item) => {
    if (item.key !== key) {
      return true;
    }
    if (item.type === 'editableText' || item.type === 'select') {
      return true;
    }
    return false;
  });
  if (next.length === list.length) {
    // i18n: cli.attr.not_found
    throw new CliError('找不到这条属性', 'ATTR_NOT_FOUND');
  }
  const preview = await (input.prompts ?? headlessPrompts).confirmWrite(
    `删除自定义属性\n目标：${identity.name ?? identity.resourceId}\n键：${JSON.stringify(key)}`,
    input.yes,
  );
  draft.customPropertyDescriptors = next;
  await edit.commitCheck();
  writeDraft(cwd, identity.n, draft);
  return {
    action: 'rm',
    key,
    resourceId: identity.resourceId!,
    draftFile: `.freelog/${identity.n}.version.json`,
    draftCreated: edit.draftCreated,
    saved: true,
    published: false,
    preview,
  };
}

/** 读取稿内自定义属性和当前类型附加字段；不等待只读文件解析，不写标记或用户稿。 */
export async function getAttributeList(cwd: string, file?: string, apis?: SystemAttributeApis): Promise<AttributeList> {
  const identity = resolveIdentity(cwd, file);
  const draft = readDraft(cwd, identity.n);
  const customAttributes = (draft?.customPropertyDescriptors ?? []).filter(
    (item) => item.type !== 'select' && item.type !== 'editableText',
  );
  if (!draft?.fileSha1) {
    return { customAttributes, systemAttributes: [], definitionsAvailable: false };
  }
  const system = await loadTypeSystemAttributes({ typeCode: identity.typeCode, apis });
  const systemAttributes = system
    .filter((item) => item.insertMode === 2)
    .map((item) => {
      const saved = (draft.inputAttrs ?? []).find((entry) => entry.key === item.key);
      // loadSystemAttributes已拒绝缺失或非整数格式，此处沿用平台已校验的格式号。
      const format = Number(item.definition?.format);
      return {
        key: item.key,
        name: item.name,
        value: saved?.value ?? null,
        format,
        editable: attributeFormats[format] !== undefined,
        contentRule: (item.definition?.contentRule ?? {}) as Record<string, unknown>,
      };
    });
  return { customAttributes, systemAttributes, definitionsAvailable: true };
}

/** 普通文本查询保留行格式；无文件时提示准备，JSON直接消费字段定义与已有值。 */
export async function attrList(cwd: string, file?: string, apis?: SystemAttributeApis): Promise<string> {
  const result = await getAttributeList(cwd, file, apis);
  const custom = result.customAttributes
    .map((item) => `${item.key}=${item.defaultValue ?? ''} ${item.name ?? ''}`)
    .join('\n');
  if (!result.definitionsAvailable) {
    return [custom, '尚无已准备的文件；首版请先 create-version --prepare，再查看系统附加属性。']
      .filter(Boolean)
      .join('\n');
  }
  const additional = result.systemAttributes.map((item) => {
    const mode = attributeFormats[item.format];
    const value =
      item.value === null ? '（未填写）' : `${JSON.stringify(item.value)}${item.value === '' ? '（空）' : ''}`;
    return `  ${item.name} (${item.key}) = ${value}；${item.editable ? `可编辑 / ${mode} / 允许清空；规则=${JSON.stringify(item.contentRule)}` : '只读：平台未提供支持的编辑格式'}`;
  });
  return [custom, '系统附加属性：', ...(additional.length ? additional : ['  当前文件没有系统附加字段。'])]
    .filter(Boolean)
    .join('\n');
}

/** 列类型字段定义变化后待复核的附加属性；空态也保持可脚本解析。 */
export function attrReview(cwd: string, file?: string): string {
  const identity = resolveIdentity(cwd, file);
  const draft = readDraft(cwd, identity.n);
  if (!draft) {
    throw new CliError('没有工作稿，请先 version draft pull', 'DRAFT_MISSING');
  }
  const items = draft.orphanedInputAttrs ?? [];
  if (items.length === 0) return '没有待复核的附加属性';
  return [
    '以下附加属性不符合当前类型字段定义，不能提交：',
    ...items.map((item) => `  ${String(item.key ?? '（无键）')}=${String(item.value ?? '')}`),
    '当前类型重新允许该字段且原值通过校验时，准备文件或修改附加属性会自动恢复该值。',
    '确认不再需要时，执行 freelog-cli version attr review discard <属性键> --yes。',
  ].join('\n');
}

/** 明确丢弃一项待复核附加属性；必须确认，避免文件变化时静默丢用户输入。 */
export async function attrReviewDiscard(
  cwd: string,
  input: {
    key: string;
    file?: string;
    yes?: boolean;
    prompts?: PromptPort;
  },
): Promise<AttributeWriteReceipt> {
  return withProjectLock(cwd, () => attrReviewDiscardLocked(cwd, input), 'version-attr-review-discard');
}

async function attrReviewDiscardLocked(
  cwd: string,
  input: {
    key: string;
    file?: string;
    yes?: boolean;
    prompts?: PromptPort;
  },
): Promise<AttributeWriteReceipt> {
  const edit = await beginDraftEdit(cwd, input);
  const { identity, draft } = edit;
  const key = input.key.trim();
  const items = draft.orphanedInputAttrs ?? [];
  if (!key || !items.some((item) => item.key === key)) {
    throw new CliError('找不到待复核附加属性', 'ATTR_REVIEW_NOT_FOUND');
  }
  const preview = `即将丢弃待复核附加属性：${key}`;
  if (!(await (input.prompts ?? headlessPrompts).confirmDestructive(preview, '丢弃待复核附加属性', input.yes))) {
    return {
      action: 'discard',
      key,
      resourceId: identity.resourceId!,
      draftFile: `.freelog/${identity.n}.version.json`,
      draftCreated: edit.draftCreated,
      saved: false,
      cancelled: true,
      published: false,
      preview,
    };
  }
  draft.orphanedInputAttrs = items.filter((item) => item.key !== key);
  await edit.commitCheck();
  writeDraft(cwd, identity.n, draft);
  return {
    action: 'discard',
    key,
    resourceId: identity.resourceId!,
    draftFile: `.freelog/${identity.n}.version.json`,
    draftCreated: edit.draftCreated,
    saved: true,
    published: false,
    preview,
  };
}

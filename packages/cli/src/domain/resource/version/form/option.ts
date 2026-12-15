/**
 * 可选配置表单：仅 supportOptionalConfig===2 的类型可用。
 * 文本方式不带选项；下拉方式默认取第一项；条目 ≤30；键不可改。
 */

import { CliError } from '../../../../core/errors';
import { headlessPrompts } from '../../../../core/headlessInteraction';
import type { PromptPort } from '../../../../ports/interaction';
import { readDraft, writeDraft } from '../../../../local/draft';
import { resolveIdentity } from '../../../../local/resolve';
import { withProjectLock } from '../../../../local/lock';
import { beginDraftEdit, type DraftEditApis } from '../draftEdit';
import { requireAuth } from '../../../account/requireAuth';
import { getTypeInfo, type TypeApis } from '../../../resourceTypes/service';
import { assertKeyUnchanged, parseLine } from './parseLine';
import { assertValidKey } from '../../../resourceProperties/key';
import { normalizeEditedOptionKey, normalizeOptionKey } from '../../../resourceProperties/optionKey';
import { previewLine } from './preview';
import {
  assertNoSystemAttributeConflict,
  loadAttributeNamespace,
  type SystemAttributeApis,
} from '../../../resourceProperties/systemAttributes';
import {
  assertCustomPropertyDescriptors,
  MAX_PROPERTY_ITEMS as MAX_OPTION,
  MAX_PROPERTY_ITEMS as MAX_OPTION_ITEM,
  MAX_PROPERTY_VALUE as MAX_TEXT_DEFAULT,
  MAX_PROPERTY_NAME as MAX_NAME,
  MAX_PROPERTY_REMARK as MAX_REMARK,
} from './customProperties';

/** 回执仅在本地写盘完成后返回；preview由命令层决定是否展示，不代表版本发行。 */
export type OptionWriteReceipt = {
  key: string;
  saved: true;
  published: false;
  draftFile: string;
  draftCreated: boolean;
  preview: string;
};

/** 名称 ≤50（对照 Console fResourceOptionEditorDrawer alert_naming_convention_attribute_name）。 */
function assertValidName(name: string): void {
  if (name.length > MAX_NAME) {
    // i18n: alert_naming_convention_attribute_name
    throw new CliError('名称不能超过50个字符', 'OPTION_NAME_LONG');
  }
}

/** 说明 ≤50（对照 Console alert_key_remark_length）。 */
function assertValidRemark(remark: string): void {
  if (remark.length > MAX_REMARK) {
    // i18n: alert_key_remark_length
    throw new CliError('不能超过50个字符。', 'OPTION_REMARK_LONG');
  }
}

/** 选项值 / 文本默认值 ≤140（对照 Console「不超过140个字符」硬编码）。 */
function assertOptionValueLength(value: string): void {
  if (value.length > MAX_TEXT_DEFAULT) {
    // i18n: cli.option.value_too_long
    throw new CliError('不超过140个字符', 'OPTION_VALUE_LONG');
  }
}

function isOption(item: Record<string, unknown>): boolean {
  return item.type === 'editableText' || item.type === 'select';
}

async function assertTypeAllowsOption(input: {
  cwd: string;
  typeCode: string;
  supportOptionalConfig?: boolean;
  homeDir?: string;
  apis?: TypeApis & SystemAttributeApis & DraftEditApis;
}): Promise<void> {
  if (input.supportOptionalConfig === true) return;
  if (input.supportOptionalConfig === false) {
    throw new CliError('当前类型不支持可选配置', 'OPTION_UNSUPPORTED');
  }
  requireAuth({ cwd: input.cwd, homeDir: input.homeDir });
  const type = await getTypeInfo(input.typeCode, input.apis);
  if (type.supportOptionalConfig !== 2) {
    throw new CliError('当前类型不支持可选配置', 'OPTION_UNSUPPORTED');
  }
}

/** 稿内仍有可选配置时，发行前再以当前类型事实确认；空稿不引入额外平台查询。 */
export async function assertDraftOptionsAllowed(input: {
  cwd: string;
  typeCode: string;
  customPropertyDescriptors?: Record<string, unknown>[];
  homeDir?: string;
  apis?: TypeApis & SystemAttributeApis & DraftEditApis;
}): Promise<void> {
  if (!(input.customPropertyDescriptors ?? []).some((item) => isOption(item))) return;
  await assertTypeAllowsOption(input);
}

function optionListFromDraft(draft: { customPropertyDescriptors?: Record<string, unknown>[] }) {
  return (draft.customPropertyDescriptors ?? []).filter((item) => isOption(item));
}

function normalizeMode(mode: string | undefined): 'editableText' | 'select' | undefined {
  if (mode === undefined) return undefined;
  if (mode === '下拉' || mode === '下拉列表' || mode === 'select') return 'select';
  if (mode === '文本' || mode === '文本输入框' || mode === 'input') return 'editableText';
  throw new CliError('方式只能是文本或下拉', 'OPTION_MODE');
}

function parseCandidates(raw: string | undefined): string[] {
  const items = (raw ?? '')
    .split('|')
    .map((item) => item.trim())
    .filter(Boolean);
  if (items.length === 0) throw new CliError('下拉至少需要 1 个选项', 'OPTION_OPTIONS');
  if (items.length > MAX_OPTION_ITEM) throw new CliError('选项个数不能超过30项', 'OPTION_OPTIONS');
  for (const item of items) assertOptionValueLength(item);
  if (items.some((item, index) => items.indexOf(item) !== index)) {
    throw new CliError('该选项已存在', 'OPTION_DUPLICATE_OPTION');
  }
  return items;
}

/** 加可选配置：类型门禁 + 行校验（方式=文本/下拉、下拉默认取第一项）→ 确认写稿。 */
export async function optionAdd(
  cwd: string,
  input: {
    line?: string;
    file?: string;
    yes?: boolean;
    prompts?: PromptPort;
    supportOptionalConfig?: boolean;
    homeDir?: string;
    apis?: TypeApis & SystemAttributeApis & DraftEditApis;
  },
): Promise<OptionWriteReceipt> {
  return withProjectLock(cwd, () => optionAddLocked(cwd, input), 'version-option-add');
}

async function optionAddLocked(
  cwd: string,
  input: {
    line?: string;
    file?: string;
    yes?: boolean;
    prompts?: PromptPort;
    supportOptionalConfig?: boolean;
    homeDir?: string;
    apis?: TypeApis & SystemAttributeApis & DraftEditApis;
  },
): Promise<OptionWriteReceipt> {
  const edit = await beginDraftEdit(cwd, { ...input, allowCreate: true });
  const { identity, draft } = edit;
  await assertTypeAllowsOption({ cwd, typeCode: identity.typeCode, ...input });
  const parsed = parseLine(input.line ?? '');
  if (!parsed.name || !parsed.key) {
    // i18n: cli.option.name_key_required
    throw new CliError('可选配置需要名称和键', 'OPTION_FIELDS');
  }
  parsed.key = normalizeOptionKey(parsed.key);
  assertValidKey(parsed.key);
  const list = draft.customPropertyDescriptors ?? [];
  if (optionListFromDraft(draft).length >= MAX_OPTION) {
    // i18n: cli.option.full
    throw new CliError('最多可添加30个可选配置', 'OPTION_FULL');
  }
  if (list.some((item) => item.key === parsed.key)) {
    // i18n: cli.option.duplicate
    throw new CliError(`键 ${parsed.key} 已存在`, 'OPTION_DUPLICATE');
  }
  if (list.some((item) => item.name === parsed.name)) {
    // i18n: alert_key_name_exist
    throw new CliError('名称已存在', 'OPTION_NAME_DUPLICATE');
  }

  const normalizedMode = normalizeMode(parsed.mode);
  if (!normalizedMode) {
    throw new CliError('方式只能是文本或下拉', 'OPTION_MODE');
  }
  const isSelect = normalizedMode === 'select';
  const isText = normalizedMode === 'editableText';
  if (isSelect && parsed.defaultValue) {
    // i18n: cli.option.select_default
    throw new CliError('下拉默认值固定为第一项，请把要默认的选项放在第一位', 'OPTION_SELECT_DEFAULT');
  }
  if (isText && parsed.options) {
    // i18n: cli.option.text_options
    throw new CliError('文本方式不要写选项', 'OPTION_TEXT_OPTIONS');
  }
  if (!isSelect && !isText) {
    // i18n: cli.option.mode_invalid
    throw new CliError('方式只能是文本或下拉', 'OPTION_MODE');
  }

  let type = 'editableText';
  let defaultValue = parsed.defaultValue ?? parsed.value ?? '';
  let candidateItems: string[] | undefined;
  assertValidName(parsed.name);
  assertValidRemark(parsed.remark ?? '');
  if (isSelect) {
    const options = parseCandidates(parsed.options);
    type = 'select';
    defaultValue = options[0] ?? '';
    candidateItems = options;
  } else {
    assertOptionValueLength(defaultValue);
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
    defaultValue,
    type,
    ...(candidateItems ? { candidateItems } : {}),
  });
  assertCustomPropertyDescriptors(list);
  draft.customPropertyDescriptors = list;
  await edit.commitCheck();
  writeDraft(cwd, identity.n, draft);
  return {
    key: parsed.key,
    saved: true,
    published: false,
    draftFile: `.freelog/${identity.n}.version.json`,
    draftCreated: edit.draftCreated,
    preview,
  };
}

/** 改可选配置：键不可改；一行式可改方式和整份候选项，select 默认始终是第一项。 */
export async function optionSet(
  cwd: string,
  input: {
    line?: string;
    file?: string;
    yes?: boolean;
    prompts?: PromptPort;
    supportOptionalConfig?: boolean;
    homeDir?: string;
    apis?: TypeApis & SystemAttributeApis & DraftEditApis;
  },
): Promise<OptionWriteReceipt> {
  return withProjectLock(cwd, () => optionSetLocked(cwd, input), 'version-option-set');
}

async function optionSetLocked(
  cwd: string,
  input: {
    line?: string;
    file?: string;
    yes?: boolean;
    prompts?: PromptPort;
    supportOptionalConfig?: boolean;
    homeDir?: string;
    apis?: TypeApis & SystemAttributeApis & DraftEditApis;
  },
): Promise<OptionWriteReceipt> {
  const edit = await beginDraftEdit(cwd, input);
  const { identity, draft } = edit;
  const parsed = parseLine(input.line ?? '');
  if (!parsed.key) throw new CliError('修改可选配置请提供列表中的完整键', 'OPTION_KEY_REQUIRED');
  const found = (draft.customPropertyDescriptors ?? []).find((item) => isOption(item) && item.key === parsed.key);
  if (!found) {
    // i18n: cli.option.not_found
    throw new CliError('找不到这条可选配置', 'OPTION_NOT_FOUND');
  }
  await assertTypeAllowsOption({ cwd, typeCode: identity.typeCode, ...input });
  assertKeyUnchanged(String(found.key), parsed.key);
  const previousKey = String(found.key);
  const nextKey = normalizeEditedOptionKey(previousKey);
  if ((draft.customPropertyDescriptors ?? []).some((item) => item !== found && item.key === nextKey)) {
    throw new CliError(`键 ${nextKey} 已存在`, 'OPTION_DUPLICATE');
  }
  assertValidName(parsed.name ?? String(found.name ?? ''));
  assertValidRemark(parsed.remark ?? String(found.remark ?? ''));
  const nextType = normalizeMode(parsed.mode) ?? (String(found.type) === 'select' ? 'select' : 'editableText');
  const nextDefault = parsed.defaultValue ?? parsed.value;
  if (nextType === 'select' && nextDefault !== undefined) {
    throw new CliError('下拉默认值固定为第一项，请把要默认的选项放在第一位', 'OPTION_SELECT_DEFAULT');
  }
  if (nextType === 'editableText') {
    if (parsed.options !== undefined) {
      throw new CliError('文本方式不要写选项', 'OPTION_TEXT_OPTIONS');
    }
    if (nextDefault !== undefined) assertOptionValueLength(nextDefault);
  }
  if (
    parsed.name &&
    (draft.customPropertyDescriptors ?? []).some((item) => item.name === parsed.name && item.key !== found.key)
  ) {
    // i18n: alert_key_name_exist
    throw new CliError('名称已存在', 'OPTION_NAME_DUPLICATE');
  }
  const system = await loadAttributeNamespace({
    typeCode: identity.typeCode,
    metadataSource: 'type',
    apis: input.apis,
    includeDefinitions: false,
  });
  assertNoSystemAttributeConflict(system, { key: previousKey, name: parsed.name ?? String(found.name ?? '') });
  assertNoSystemAttributeConflict(system, { key: nextKey, name: parsed.name ?? String(found.name ?? '') });
  if (parsed.name) {
    found.name = parsed.name;
  }
  if (parsed.remark !== undefined) {
    found.remark = parsed.remark;
  }
  if (nextType === 'select') {
    const candidates =
      parsed.options !== undefined
        ? parseCandidates(parsed.options)
        : Array.isArray(found.candidateItems)
          ? found.candidateItems.map(String)
          : [];
    if (candidates.length === 0) {
      throw new CliError('下拉至少需要 1 个选项', 'OPTION_OPTIONS');
    }
    found.type = 'select';
    found.candidateItems = candidates;
    found.defaultValue = candidates[0]!;
  } else {
    found.type = 'editableText';
    delete found.candidateItems;
    if (nextDefault !== undefined) {
      found.defaultValue = nextDefault;
    }
  }
  const preview = await (input.prompts ?? headlessPrompts).confirmWrite(
    `${previousKey === nextKey ? '' : `配置键：${previousKey} → ${nextKey}\n`}${previewLine({ ...parsed, key: nextKey })}`,
    input.yes,
  );
  found.key = nextKey;
  assertCustomPropertyDescriptors(draft.customPropertyDescriptors ?? []);
  await edit.commitCheck();
  writeDraft(cwd, identity.n, draft);
  return {
    key: nextKey,
    saved: true,
    published: false,
    draftFile: `.freelog/${identity.n}.version.json`,
    draftCreated: edit.draftCreated,
    preview,
  };
}

/** 删可选配置；自定义属性不受影响，找不到报错。 */
export async function optionRm(
  cwd: string,
  key: string,
  input: { file?: string; yes?: boolean; prompts?: PromptPort } = {},
): Promise<OptionWriteReceipt> {
  return withProjectLock(cwd, () => optionRmLocked(cwd, key, input), 'version-option-rm');
}

async function optionRmLocked(
  cwd: string,
  key: string,
  input: { file?: string; yes?: boolean; prompts?: PromptPort },
): Promise<OptionWriteReceipt> {
  const edit = await beginDraftEdit(cwd, input);
  const { identity, draft } = edit;
  const list = draft.customPropertyDescriptors ?? [];
  const next = list.filter((item) => !(isOption(item) && item.key === key));
  if (next.length === list.length) {
    // i18n: cli.option.not_found
    throw new CliError('找不到这条可选配置', 'OPTION_NOT_FOUND');
  }
  const preview = await (input.prompts ?? headlessPrompts).confirmWrite(
    `删除可选配置\n目标：${identity.name ?? identity.resourceId}\n键：${JSON.stringify(key)}`,
    input.yes,
  );
  draft.customPropertyDescriptors = next;
  await edit.commitCheck();
  writeDraft(cwd, identity.n, draft);
  return {
    key,
    saved: true,
    published: false,
    draftFile: `.freelog/${identity.n}.version.json`,
    draftCreated: edit.draftCreated,
    preview,
  };
}

/** 只读返回稿内可选配置描述符，不请求平台或改变本地状态。 */
export function getOptionList(cwd: string, file?: string): Record<string, unknown>[] {
  const identity = resolveIdentity(cwd, file);
  const draft = readDraft(cwd, identity.n);
  return optionListFromDraft(draft ?? {});
}

/** 普通文本列表保留既有key=默认值 名称格式。 */
export function optionList(cwd: string, file?: string): string {
  return getOptionList(cwd, file)
    .map((item) => `${item.key}=${item.defaultValue ?? ''} ${item.name ?? ''}`)
    .join('\n');
}

/**
 * 展品来源属性/配置只读展示和options/custom完整意图保存，依据发行后编辑正式设计。
 * 当前描述符决定只读、可写和自定义分类；不迁移来源旧键，也不触碰作者版本或其它实例。
 * 写入与恢复使用同一details完整投影；只读旧覆盖保留，未知远端请求仅核验、不重发。
 */
import { closeSync, constants, fstatSync, openSync, readSync, statSync } from 'node:fs';
import path from 'node:path';
import { TextDecoder } from 'node:util';
import { CliError } from '../../core/errors';
import { FServiceAPI } from '../../platform/api';
import { object } from '../../platform/response';
import type { RemoteOperationSnapshot } from '../../local/remoteOperations';
import { assertValidKey } from '../resourceProperties/key';
import { assertNodeAccount } from '../node/service';
import { digest, operationScope, type ExhibitInput } from './access';
import {
  readExhibitEditFacts,
  type ExhibitEditFacts,
  type ExhibitRewriteProperty,
  type SourcePropertyDescriptor,
} from './details';
import { runExhibitMutation } from './mutation';

type OptionsIntent = { key: string; value: string };
type PropertiesIntent = { options: OptionsIntent[]; custom: ExhibitRewriteProperty[] };
const MAX_INTENT_BYTES = 1024 * 1024;

function fileInvalid(): never {
  throw new CliError(
    '配置文件须完整包含options和custom数组，各项仅使用约定字段及字符串值',
    'EXHIBIT_PROPERTIES_FILE_INVALID',
  );
}
function exactFields(value: unknown, keys: string[]): value is Record<string, unknown> {
  return object(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}
/** 普通文件打开后按同一fd有界读取，拒绝增长越界；严格UTF8解码同时接受正常BOM。 */
function readIntentText(cwd: string, file: string): string {
  if (typeof file !== 'string' || !file.trim() || (/^[a-z][a-z0-9+.-]*:/iu.test(file) && !/^[a-z]:[\\/]/iu.test(file)))
    fileInvalid();
  const absolute = path.resolve(cwd, file);
  if (!statSync(absolute).isFile()) fileInvalid();
  const fd = openSync(absolute, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) fileInvalid();
    if (stat.size > MAX_INTENT_BYTES)
      throw new CliError('展品配置文件不能超过1MiB', 'EXHIBIT_PROPERTIES_FILE_TOO_LARGE');
    const buffer = Buffer.alloc(MAX_INTENT_BYTES + 1);
    let used = 0;
    while (used < buffer.length) {
      const count = readSync(fd, buffer, used, buffer.length - used, null);
      if (count === 0) break;
      used += count;
    }
    if (used > MAX_INTENT_BYTES) throw new CliError('展品配置文件不能超过1MiB', 'EXHIBIT_PROPERTIES_FILE_TOO_LARGE');
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, used));
  } finally {
    closeSync(fd);
  }
}
function readIntent(cwd: string, file: string): PropertiesIntent {
  let value: unknown;
  try {
    value = JSON.parse(readIntentText(cwd, file));
  } catch (error) {
    if (error instanceof CliError) throw error;
    fileInvalid();
  }
  if (!exactFields(value, ['options', 'custom']) || !Array.isArray(value.options) || !Array.isArray(value.custom))
    fileInvalid();
  const options = value.options.map((row: unknown) => {
    if (!exactFields(row, ['key', 'value']) || typeof row.key !== 'string' || typeof row.value !== 'string')
      fileInvalid();
    return { key: row.key, value: row.value };
  });
  const custom = value.custom.map((row: unknown) => {
    if (
      !exactFields(row, ['key', 'name', 'value', 'remark']) ||
      ['key', 'name', 'value', 'remark'].some((key) => typeof row[key] !== 'string')
    )
      fileInvalid();
    return {
      key: row.key as string,
      name: row.name as string,
      value: row.value as string,
      remark: row.remark as string,
    };
  });
  return { options, custom };
}
function splitProperties(facts: ExhibitEditFacts) {
  const byKey = new Map(facts.resourceCustomPropertyDescriptors.map((row) => [row.key, row]));
  return {
    readOnlyOverrides: facts.presentableRewriteProperty.filter((row) => byKey.get(row.key)?.type === 'readonlyText'),
    custom: facts.presentableRewriteProperty.filter((row) => !byKey.has(row.key)),
    options: facts.resourceCustomPropertyDescriptors.filter((row) => row.type !== 'readonlyText'),
  };
}
function displayProperties(facts: ExhibitEditFacts) {
  const groups = splitProperties(facts);
  const options = groups.options.map((descriptor) => {
    const override = facts.presentableRewriteProperty.find((row) => row.key === descriptor.key) ?? null;
    return {
      ...descriptor,
      override,
      effectiveValue: override ? override.value : descriptor.defaultValue,
      valueSource: override ? ('override' as const) : ('default' as const),
    };
  });
  return {
    exhibitId: facts.exhibit.presentableId,
    nodeId: facts.exhibit.nodeId,
    subjectType: facts.exhibit.subjectType,
    source: {
      resourceId: facts.exhibit.resourceId,
      resourceTypeCode: facts.exhibit.resourceTypeCode,
      version: facts.exhibit.subjectType === 5 ? null : facts.exhibit.version,
    },
    info: {
      presentableTitle: facts.exhibit.presentableTitle,
      presentableIntro: facts.presentableIntro,
      tags: facts.tags,
      coverImages: facts.coverImages,
    },
    readOnly: {
      system: facts.resourceSystemPropertyDescriptors,
      custom: facts.resourceCustomPropertyDescriptors.filter((row) => row.type === 'readonlyText'),
    },
    options,
    readOnlyOverrides: groups.readOnlyOverrides,
    custom: groups.custom,
    intent: {
      options: options.flatMap((row) => (row.override ? [{ key: row.key, value: row.override.value }] : [])),
      custom: groups.custom,
    },
  };
}

/** 只读来源、有效值和旧覆盖分开展示；intent为可编辑的完整文件，不含作者绑定或远端副作用。 */
export async function readExhibitProperties(input: ExhibitInput & { exhibitId: string }) {
  const scope = operationScope(input);
  try {
    const facts = await readExhibitEditFacts(input);
    assertNodeAccount(input, scope.userId, scope.env);
    return displayProperties(facts);
  } finally {
    assertNodeAccount(input, scope.userId, scope.env);
  }
}

function validateOptionValue(descriptor: SourcePropertyDescriptor, value: string): void {
  if (descriptor.type === 'editableText' && value.length <= 140) return;
  if (
    descriptor.type === 'select' &&
    (descriptor.candidateItems.includes(value) || (value === '' && descriptor.defaultValue === ''))
  )
    return;
  throw new CliError('可选配置值不符合当前来源文本长度或候选项限制', 'EXHIBIT_OPTION_VALUE_INVALID');
}
function buildRewrite(facts: ExhibitEditFacts, intent: PropertiesIntent): ExhibitRewriteProperty[] {
  const preserved = splitProperties(facts).readOnlyOverrides;
  const sourceFields = [
    ...facts.resourceSystemPropertyDescriptors,
    ...facts.resourceCustomPropertyDescriptors,
    ...preserved,
  ];
  const reservedKeys = new Set(sourceFields.map((row) => row.key));
  const reservedNames = new Set(sourceFields.map((row) => row.name));
  const usedKeys = new Set<string>();
  const usedNames = new Set<string>();
  if (intent.custom.length > 30) throw new CliError('自定义信息最多30项', 'EXHIBIT_CUSTOM_INVALID');
  const custom = intent.custom.map((row) => {
    assertValidKey(row.key);
    if (
      !row.name ||
      row.name.length > 50 ||
      row.remark.length > 50 ||
      row.value.length > 140 ||
      reservedKeys.has(row.key) ||
      reservedNames.has(row.name) ||
      usedKeys.has(row.key) ||
      usedNames.has(row.name)
    )
      throw new CliError('自定义信息字段不合法或与来源/其它条目键名冲突', 'EXHIBIT_CUSTOM_INVALID');
    usedKeys.add(row.key);
    usedNames.add(row.name);
    return row;
  });
  const descriptors = new Map(facts.resourceCustomPropertyDescriptors.map((row) => [row.key, row]));
  const optionKeys = new Set<string>();
  const options = intent.options.map((row) => {
    const descriptor = descriptors.get(row.key);
    if (facts.exhibit.subjectType === 5 || !descriptor || descriptor.type === 'readonlyText' || optionKeys.has(row.key))
      throw new CliError('options只允许当前来源的可写配置键且不得重复', 'EXHIBIT_OPTION_KEY_INVALID');
    optionKeys.add(row.key);
    validateOptionValue(descriptor, row.value);
    return { key: row.key, name: descriptor.name, value: row.value, remark: descriptor.remark };
  });
  return [...preserved, ...options, ...custom].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** 校验完整意图后一次PUT整表；缺省组不是清空。只有精确读回后收尾，异常保留恢复意图。 */
export async function setExhibitProperties(input: ExhibitInput & { exhibitId: string; file: string }) {
  const scope = operationScope(input);
  try {
    const intent = readIntent(input.cwd, input.file);
    const before = await readExhibitEditFacts(input);
    assertNodeAccount(input, scope.userId, scope.env);
    const rewriteProperty = buildRewrite(before, intent);
    const expected = { ...before, presentableRewriteProperty: rewriteProperty };
    const after = await runExhibitMutation(input, {
      exhibitId: input.exhibitId,
      node: before.exhibit.nodeId,
      action: 'rewrite',
      before,
      expected,
      body: { presentableId: input.exhibitId, rewriteProperty },
      read: () => readExhibitEditFacts(input),
      send:
        input.apis?.updateRewriteProperty ?? ((params) => FServiceAPI.Exhibit.updateRewriteProperty(params as never)),
      preview: {
        action: 'rewrite',
        exhibitId: input.exhibitId,
        nodeId: before.exhibit.nodeId,
        before: displayProperties(before),
        after: displayProperties(expected),
        rewriteProperty,
      },
    });
    assertNodeAccount(input, scope.userId, scope.env);
    return { ...displayProperties(after), changed: digest(before) !== digest(after) };
  } catch (error) {
    // 发送后主体漂移已是安全UNKNOWN，复验不得抹掉原操作ID；此分支始终拒绝返回成功。
    try {
      assertNodeAccount(input, scope.userId, scope.env);
    } catch (contextError) {
      if (!(error instanceof CliError && error.code === 'EXHIBIT_WRITE_UNKNOWN')) throw contextError;
    }
    throw error;
  }
}

/** 复用保存时的完整投影核验；prepared可证未发送，其它状态必须与原/预期摘要精确一致。 */
export async function verifyExhibitRewriteOperation(input: ExhibitInput, record: RemoteOperationSnapshot) {
  const scope = operationScope(input);
  try {
    const op = record.operation;
    if (op.editAction !== 'rewrite') throw new CliError('展品配置恢复动作不匹配', 'EXHIBIT_RECOVERY_UNSUPPORTED');
    const state = await readExhibitEditFacts({ ...input, exhibitId: op.targetId });
    assertNodeAccount(input, scope.userId, scope.env);
    if (state.exhibit.nodeId !== Number(op.sourceId))
      throw new CliError('恢复记录与展品节点不匹配', 'EXHIBIT_RECOVERY_CONFLICT');
    return {
      confirmed:
        op.state === 'prepared' ||
        digest(state) === (op.state === 'rejected' ? op.previousStateSha256 : op.desiredStateSha256),
      exhibitId: state.exhibit.presentableId,
    };
  } finally {
    assertNodeAccount(input, scope.userId, scope.env);
  }
}

/**
 * 系统属性的单一读取/校验边界。来源为类型 attrs 或当前 SHA 的分析结果；
 * 附加格式复用 Console getAttrsInfoByKeys 的平台定义与默认值，不复制其宽松数字转换。
 * 同时供普通资源表单、合集表单/公开schema及发行校验使用，改默认值需核全部消费者。
 * contentRule先归一，再由同一解释器生成约束与校验；坏JSON不能降级为“无约束”。
 * 本模块读取平台规则并返回数据，不自行落稿；失败由调用用例决定保留原稿和停止后续写入。
 * 规则入口：engineering/产品设计/PHASE/单资源/版本表单/01-属性.md、engineering/产品设计/字段级校验对照表.md。
 */
import { CliError } from '../../core/errors';
import { FServiceAPI, classifyApiResponse } from '../../platform/api';
import { platformResponseMessage } from '../../core/platformError';
import { throwPlatformReadError } from '../../platform/readRequest';
import { waitAnalyze } from '../artifacts/analyze';

export type SystemAttributeApis = {
  getByCode?: (params: { code: string }) => Promise<unknown>;
  getAttrsInfoByKey?: (params: { key: string }) => Promise<unknown>;
  filesInfo?: (params: { resourceTypeCode: string }) => Promise<unknown>;
  filesListInfoSse?: (params: {
    sha1: string;
    resourceTypeCode: string;
  }) => Promise<AsyncIterable<Uint8Array | string>>;
};

export type SystemAttribute = {
  key: string;
  name: string;
  insertMode: number;
  valueDisplay?: unknown;
  definition?: Record<string, unknown>;
};

type ClearableConstraint = { emptyString: 'clear' };
export type SystemAttributeConstraints = ClearableConstraint &
  (
    | {
        kind: 'date';
        syntax: 'YYYY-MM-DD';
        calendar: 'gregorian';
        startDate: string;
        limitDate: string;
        inclusive: true;
      }
    | {
        kind: 'dateTime';
        syntax: 'YYYY-MM-DD HH:mm:ss';
        calendar: 'gregorian';
        startDateTime: string;
        limitDateTime: string;
        inclusive: true;
      }
    | {
        kind: 'singleLineText' | 'multiLineText';
        lengthUnit: 'utf16-code-units';
        minLength: number;
        maxLength: number;
        allowLineBreaks: boolean;
      }
    | {
        kind: 'integer';
        pattern: '^-?\\d+$';
        finite: true;
        safeInteger: true;
        min: number;
        max: number;
        absoluteLimit: 99999999999;
        inclusive: true;
      }
    | {
        kind: 'decimal';
        pattern: '^-?\\d+(?:\\.\\d+)?$';
        finite: true;
        minDecimal: number;
        maxDecimal: number;
        precision: number;
        comparison: 'exact-decimal';
        inclusive: true;
      }
    | { kind: 'enum'; allowedElements: string[] }
  );

export type SystemAttributeValueDescription = {
  format: number;
  inputType: 'string';
  nullable: true;
  constraints: SystemAttributeConstraints;
};

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function loadError(message: string): never {
  throw new CliError(`读取系统属性失败：${message}`, 'ATTR_SYSTEM_LOAD');
}

/** API要求完整成功信封；已解析SSE metadata是独立数据边界。 */
function unwrap(value: unknown, requireEnvelope = false): Record<string, unknown> {
  if (!record(value)) return loadError('平台响应不是对象');
  const envelope = requireEnvelope || ['ret', 'errCode', 'errcode'].some((key) => Object.hasOwn(value, key));
  if (envelope && (classifyApiResponse(value).kind !== 'success' || !Object.hasOwn(value, 'data'))) {
    return loadError(platformResponseMessage(value) ?? '平台返回错误');
  }
  const data = envelope ? value.data : value;
  if (!record(data)) return loadError('平台响应缺少有效数据');
  return data;
}

async function requestData(request: () => Promise<unknown>): Promise<Record<string, unknown>> {
  try {
    return unwrap(await request(), true);
  } catch (error) {
    throwPlatformReadError(error, { code: 'ATTR_SYSTEM_LOAD', message: '读取系统属性失败：请求失败' });
  }
}

function numberRule(rules: Record<string, unknown>, key: string, fallback: number): number {
  const value = rules[key];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value)) return loadError(`规则 ${key} 不是有限数值`);
  return value;
}

function calendarValue(value: string, datetime: boolean): boolean {
  const pattern = datetime ? /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/u : /^(\d{4})-(\d{2})-(\d{2})$/u;
  const match = pattern.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return (
    year > 0 &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= days[month - 1]! &&
    (!datetime || (Number(match[4]) <= 23 && Number(match[5]) <= 59 && Number(match[6]) <= 59))
  );
}

function valueType(value: unknown): string {
  return value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
}

/** 平台精确空串表示无规则；JSON对象字符串只解析一层，不把坏规则降级为空规则。 */
function normalizeContentRule(definition: Record<string, unknown>): Record<string, unknown> {
  const original = definition.contentRule;
  if (original === null || original === undefined || original === '') return {};
  const key = typeof definition.key === 'string' ? definition.key : '（未知）';
  const safeKey = JSON.stringify(key.length > 80 ? `${key.slice(0, 80)}…` : key);
  const invalid = (actualType: string): never =>
    loadError(`系统属性 ${safeKey} 的 contentRule 预期为非数组对象或JSON对象字符串，实际类型 ${actualType}`);
  let rules: unknown = original;
  if (typeof original === 'string') {
    try {
      rules = JSON.parse(original);
    } catch {
      // JSON.parse异常可能包含规则原文；诊断只保留类型。
      return invalid('string（无效JSON）');
    }
  }
  if (!record(rules)) {
    return invalid(typeof original === 'string' ? `string（JSON解析后为 ${valueType(rules)}）` : valueType(rules));
  }
  return rules;
}

/** 归一平台规则并解释有效默认值；加载、公开描述和值校验只共享这一套解释。 */
function interpretDefinition(definition: Record<string, unknown>): {
  contentRule: Record<string, unknown>;
  constraints?: SystemAttributeConstraints;
} {
  const rules = normalizeContentRule(definition);
  const format = definition.format;
  const range = (minKey: string, maxKey: string, minDefault: number, maxDefault: number, integer = false) => {
    const min = numberRule(rules, minKey, minDefault);
    const max = numberRule(rules, maxKey, maxDefault);
    if (min > max || (integer && (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 0))) {
      loadError(`${minKey}/${maxKey} 区间无效`);
    }
    return { min, max };
  };
  let constraints: SystemAttributeConstraints | undefined;
  if (format === 4 || format === 5) {
    const datetime = format === 5;
    const minKey = datetime ? 'startDateTime' : 'startDate';
    const maxKey = datetime ? 'limitDateTime' : 'limitDate';
    const min = rules[minKey] ?? (datetime ? '1000-01-01 00:00:00' : '1000-01-01');
    const max = rules[maxKey] ?? (datetime ? '9999-12-31 23:59:59' : '9999-12-31');
    if (
      typeof min !== 'string' ||
      typeof max !== 'string' ||
      !calendarValue(min, datetime) ||
      !calendarValue(max, datetime) ||
      min > max
    ) {
      loadError('日期规则无效');
    }
    constraints = datetime
      ? {
          kind: 'dateTime',
          emptyString: 'clear',
          syntax: 'YYYY-MM-DD HH:mm:ss',
          calendar: 'gregorian',
          startDateTime: min,
          limitDateTime: max,
          inclusive: true,
        }
      : {
          kind: 'date',
          emptyString: 'clear',
          syntax: 'YYYY-MM-DD',
          calendar: 'gregorian',
          startDate: min,
          limitDate: max,
          inclusive: true,
        };
  } else if (format === 6 || format === 7) {
    const { min, max } = range('minLength', 'maxLength', 0, 140, true);
    constraints = {
      kind: format === 6 ? 'singleLineText' : 'multiLineText',
      emptyString: 'clear',
      lengthUnit: 'utf16-code-units',
      minLength: min,
      maxLength: max,
      allowLineBreaks: format === 7,
    };
  } else if (format === 8) {
    const { min, max } = range('min', 'max', Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
    constraints = {
      kind: 'integer',
      emptyString: 'clear',
      pattern: '^-?\\d+$',
      finite: true,
      safeInteger: true,
      min,
      max,
      absoluteLimit: 99999999999,
      inclusive: true,
    };
  } else if (format === 9) {
    const { min, max } = range('minDecimal', 'maxDecimal', Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
    const precision = numberRule(rules, 'precision', Number.MAX_SAFE_INTEGER);
    if (!Number.isSafeInteger(precision) || precision < 0) loadError('precision 必须是非负整数');
    constraints = {
      kind: 'decimal',
      emptyString: 'clear',
      pattern: '^-?\\d+(?:\\.\\d+)?$',
      finite: true,
      minDecimal: min,
      maxDecimal: max,
      precision,
      comparison: 'exact-decimal',
      inclusive: true,
    };
  } else if (format === 10) {
    const allowedElements = rules.allowedElements;
    if (
      allowedElements !== undefined &&
      (!Array.isArray(allowedElements) || !allowedElements.every((value) => typeof value === 'string'))
    ) {
      loadError('下拉候选不是字符串列表');
    }
    constraints = {
      kind: 'enum',
      emptyString: 'clear',
      allowedElements: [...((allowedElements as string[] | undefined) ?? [])],
    };
  }
  return { contentRule: rules, ...(constraints ? { constraints } : {}) };
}

function metadataAttribute(value: unknown, fromType: boolean): SystemAttribute {
  if (!record(value) || typeof value.key !== 'string' || value.key.trim() === '') return loadError('系统属性缺少 key');
  if (value.name !== undefined && typeof value.name !== 'string') return loadError(`系统属性 ${value.key} 的名称无效`);
  const insertMode = fromType ? 0 : Number(value.insertMode ?? 0);
  if (!Number.isInteger(insertMode) || insertMode < 0) return loadError(`系统属性 ${value.key} 的 insertMode 无效`);
  return {
    key: value.key,
    name: typeof value.name === 'string' ? value.name : value.key,
    insertMode,
    ...(Object.hasOwn(value, 'valueDisplay') ? { valueDisplay: value.valueDisplay } : {}),
  };
}

/** 元数据按统一格式定义补齐附加字段；不补只读值，也不吞掉规则查询失败。 */
async function loadAttributeDefinitions(
  attributes: SystemAttribute[],
  includeDefinitions: boolean | undefined,
  apis: SystemAttributeApis,
): Promise<SystemAttribute[]> {
  if (includeDefinitions === false) return attributes;
  const getDefinition =
    apis.getAttrsInfoByKey ??
    ((params) => {
      return FServiceAPI.Resource.getAttrsInfoByKey(params);
    });
  return Promise.all(
    attributes.map(async (attribute) => {
      if (attribute.insertMode !== 2) return attribute;
      const definition = await requestData(() => getDefinition({ key: attribute.key }));
      if (
        definition.key !== attribute.key ||
        typeof definition.format !== 'number' ||
        !Number.isInteger(definition.format)
      ) {
        return loadError(`附加属性 ${attribute.key} 的格式定义无效`);
      }
      const { contentRule } = interpretDefinition(definition);
      return { ...attribute, definition: { ...definition, contentRule } };
    }),
  );
}

/**
 * 无SHA读取目标类型的系统定义，不请求或等待文件解析。
 * filesInfo的占位valueDisplay不是当前文件值，不向消费者冒充解析结果；可写字段仍逐项校验规则。
 */
export async function loadTypeSystemAttributes(input: {
  typeCode: string;
  includeDefinitions?: boolean;
  apis?: SystemAttributeApis;
}): Promise<SystemAttribute[]> {
  const apis = input.apis ?? {};
  const filesInfo = apis.filesInfo ?? ((params) => FServiceAPI.Storage.filesInfo(params));
  const typeMetadata = await requestData(async () => {
    const response = await filesInfo({ resourceTypeCode: input.typeCode });
    if (!record(response) || classifyApiResponse(response).kind !== 'success' || !record(response.data))
      return loadError(platformResponseMessage(response) ?? '类型元数据响应无效');
    return response;
  });
  if (!Array.isArray(typeMetadata.metaInfoArray)) return loadError('类型元数据 metaInfoArray 不是列表');
  const keys = new Set<string>();
  const attributes = typeMetadata.metaInfoArray.map((row): SystemAttribute => {
    if (!record(row) || (row.insertMode !== 1 && row.insertMode !== 2))
      return loadError('类型系统属性缺少明确插入模式');
    const attribute = metadataAttribute(row, false);
    if (attribute.key !== attribute.key.trim() || keys.has(attribute.key))
      return loadError('类型系统属性 key 无效或重复');
    keys.add(attribute.key);
    return { key: attribute.key, name: attribute.name, insertMode: attribute.insertMode };
  });
  return loadAttributeDefinitions(attributes, input.includeDefinitions, apis);
}

/** 有分析结果优先消费终态，否则按 SHA 或类型读取；纯命名空间可跳过格式，但不能据此编辑值。 */
export async function loadSystemAttributes(input: {
  typeCode: string;
  sha1?: string;
  analysis?: Record<string, unknown>;
  includeDefinitions?: boolean;
  apis?: SystemAttributeApis;
}): Promise<SystemAttribute[]> {
  const apis = input.apis ?? {};
  if (input.analysis === undefined && !input.sha1) {
    const getByCode =
      apis.getByCode ??
      ((params) => {
        return FServiceAPI.Resource.getResourceTypeInfoByCode(params);
      });
    const type = await requestData(() => getByCode({ code: input.typeCode }));
    const attrs = type.attrs;
    if (!Array.isArray(attrs)) return loadError('资源类型 attrs 不是列表');
    return attrs.map((item) => metadataAttribute(item, true));
  }
  let analysis: Record<string, unknown>;
  try {
    analysis = unwrap(input.analysis ?? (await waitAnalyze(input.sha1!, input.typeCode, apis)));
  } catch (error) {
    throwPlatformReadError(error, { code: 'ATTR_SYSTEM_LOAD', message: '读取系统属性失败：文件分析请求失败' });
  }
  const metadata = analysis.metaInfoArray;
  if (!Array.isArray(metadata)) return loadError('metaInfoArray 不是列表');
  const attributes = metadata.map((item) => metadataAttribute(item, false));
  return loadAttributeDefinitions(attributes, input.includeDefinitions, apis);
}

/** 冲突命名空间必须包括类型保留字段，不能只依赖解析服务展示的非空 raw。 */
export async function loadAttributeNamespace(input: {
  typeCode: string;
  sha1?: string;
  metadataSource?: 'file' | 'type';
  includeDefinitions?: boolean;
  apis?: SystemAttributeApis;
}): Promise<SystemAttribute[]> {
  const typeAttributes = await loadSystemAttributes({ typeCode: input.typeCode, apis: input.apis });
  if (input.metadataSource === 'type') {
    const definitions = await loadTypeSystemAttributes(input);
    return [...new Map([...typeAttributes, ...definitions].map((attribute) => [attribute.key, attribute])).values()];
  }
  if (!input.sha1) return typeAttributes;
  const parsedAttributes = await loadSystemAttributes(input);
  return [...new Map([...typeAttributes, ...parsedAttributes].map((attribute) => [attribute.key, attribute])).values()];
}

/** 系统保留键与名称都不能重建为用户字段；冲突应显式处理，不静默删除用户输入。 */
export function assertNoSystemAttributeConflict(
  attributes: readonly SystemAttribute[],
  input: { key?: string; name?: string },
): void {
  const conflict = attributes.find(
    (attribute) =>
      (input.key !== undefined && attribute.key === input.key) ||
      (input.name !== undefined && attribute.name === input.name),
  );
  if (conflict) {
    throw new CliError(
      `名称或键与系统属性 ${conflict.name} (${conflict.key}) 冲突；系统附加值请用 version attr set 修改，原始属性只读`,
      'ATTR_SYSTEM_CONFLICT',
    );
  }
}

/**
 * 输入字符串精确比较平台数字边界。仅比较符号、十进制数量级与数字序列，
 * 支持 Number.toString() 的科学记数法，不转浮点、不生成 10 的超大幂或补零大串。
 */
function compareDecimal(left: string, right: string): number {
  const normalize = (value: string) => {
    const match = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/u.exec(value)!;
    const unsigned = `${match[2]}${match[3] ?? ''}`.replace(/^0+/u, '');
    if (unsigned === '') return { negative: false, digits: '0', magnitude: 0 };
    const digits = unsigned.replace(/0+$/u, '');
    const scale = (match[3]?.length ?? 0) - Number(match[4] ?? 0) - (unsigned.length - digits.length);
    return { negative: match[1] === '-', digits, magnitude: digits.length - scale };
  };
  const first = normalize(left);
  const second = normalize(right);
  if (first.negative !== second.negative) return first.negative ? -1 : 1;
  const direction = first.negative ? -1 : 1;
  if (first.digits === '0' || second.digits === '0') {
    return first.digits === second.digits ? 0 : first.digits === '0' ? -direction : direction;
  }
  if (first.magnitude !== second.magnitude) return Math.sign(first.magnitude - second.magnitude) * direction;
  for (let index = 0; index < Math.max(first.digits.length, second.digits.length); index += 1) {
    const difference = (first.digits.charCodeAt(index) || 48) - (second.digits.charCodeAt(index) || 48);
    if (difference !== 0) return Math.sign(difference) * direction;
  }
  return 0;
}

/** 只投影可写格式的有效规则，不暴露定义扩展字段或原始contentRule；候选列表独立复制。 */
export function describeSystemAttributeValue(attribute: SystemAttribute): SystemAttributeValueDescription {
  const definition = attribute.definition;
  const format = definition?.format;
  if (
    attribute.insertMode !== 2 ||
    typeof format !== 'number' ||
    !Number.isInteger(format) ||
    format < 4 ||
    format > 10
  ) {
    throw new CliError(`系统属性 ${attribute.key} 只读或暂不支持该格式`, 'ATTR_SYSTEM_READONLY');
  }
  const { constraints } = interpretDefinition(definition!);
  if (!constraints) throw new CliError(`系统属性 ${attribute.key} 只读或暂不支持该格式`, 'ATTR_SYSTEM_READONLY');
  return { format, inputType: 'string', nullable: true, constraints };
}

/** 值始终保留原字符串；校验消费公开描述的同一有效规则，不截断精度或将空串转换为0。 */
export function assertSystemAttributeValue(attribute: SystemAttribute, value: string): void {
  const { constraints } = describeSystemAttributeValue(attribute);
  const invalid = (reason: string): never => {
    throw new CliError(`附加属性 ${attribute.key}：${reason}`, 'ATTR_SYSTEM_VALUE');
  };
  if (typeof value !== 'string') invalid('值必须是字符串');
  // Console 为 4–10 全部构造 nullable:true。空串明确清空，不受最小长度或区间约束。
  if (value === '') return;
  if (constraints.kind === 'date' || constraints.kind === 'dateTime') {
    const datetime = constraints.kind === 'dateTime';
    const min = constraints.kind === 'dateTime' ? constraints.startDateTime : constraints.startDate;
    const max = constraints.kind === 'dateTime' ? constraints.limitDateTime : constraints.limitDate;
    if (!calendarValue(value, datetime) || value < min || value > max)
      invalid(`请输入 ${min} 至 ${max} 内的合法${datetime ? '日期时间' : '日期'}`);
  } else if (constraints.kind === 'singleLineText' || constraints.kind === 'multiLineText') {
    const { minLength: min, maxLength: max, allowLineBreaks } = constraints;
    if (value.length < min || value.length > max || (!allowLineBreaks && /[\r\n]/u.test(value)))
      invalid(`文本长度须在 ${min}–${max} 内${!allowLineBreaks ? '且不能换行' : ''}`);
  } else if (constraints.kind === 'integer' || constraints.kind === 'decimal') {
    const integer = constraints.kind === 'integer';
    const pattern = new RegExp(constraints.pattern, 'u');
    const numeric = Number(value);
    if (!pattern.test(value) || !Number.isFinite(numeric) || (integer && !Number.isSafeInteger(numeric)))
      invalid(`请输入完整有效的${integer ? '整数' : '小数'}`);
    const min = constraints.kind === 'integer' ? constraints.min : constraints.minDecimal;
    const max = constraints.kind === 'integer' ? constraints.max : constraints.maxDecimal;
    const outsideRange =
      constraints.kind === 'integer'
        ? numeric < min || numeric > max || Math.abs(numeric) > constraints.absoluteLimit
        : compareDecimal(value, String(min)) < 0 || compareDecimal(value, String(max)) > 0;
    if (outsideRange)
      invalid(
        `数值超出允许范围 ${constraints.kind === 'integer' ? Math.max(min, -constraints.absoluteLimit) : min}–${constraints.kind === 'integer' ? Math.min(max, constraints.absoluteLimit) : max}`,
      );
    if (constraints.kind === 'decimal' && (value.split('.')[1]?.length ?? 0) > constraints.precision)
      invalid('小数位超过允许精度，请明确修改输入，不会自动截断');
  } else if (constraints.kind === 'enum' && !constraints.allowedElements.includes(value)) {
    invalid('值必须是平台下拉候选之一');
  }
}

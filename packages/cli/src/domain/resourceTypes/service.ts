/** 普通资源类型解析：init 与 create 只通过此模块取得已启用的最终叶子。 */

import { CliError } from '../../core/errors';
import { FServiceAPI, classifyApiResponse } from '../../platform/api';
import { throwPlatformReadError } from '../../platform/readRequest';
import { platformResponseMessage } from '../../core/platformError';

export type TypeNode = {
  code: string;
  name: string;
  nameChain?: string;
  isTerminate?: boolean;
  status?: number;
  /** 旧接口兼容字段；当前详情接口的权威值在 resourceConfig 内。 */
  supportOptionalConfig?: number;
  resourceConfig?: {
    fileCommitMode?: number[];
    fileMaxSize?: number;
    fileMaxSizeUnit?: 1 | 2;
    /** Console 与当前详情接口的权威字段：仅值为 2 时允许版本可选配置。 */
    supportOptionalConfig?: number | string;
  };
  /** 平台在不同接口中会返回 1、"1"、[1] 或 ["1"]。 */
  subjectType?: number | string | Array<number | string>;
  /** 类型树的叶子有时为 []，有时为 ""；详情接口才稳定给 isTerminate。 */
  children?: TypeNode[] | string;
};

export type TypeApis = {
  resourceTypes?: (params: Record<string, unknown>) => Promise<unknown>;
  searchLeaves?: (params: Record<string, unknown>) => Promise<unknown>;
  getByCode?: (params: { code: string }) => Promise<unknown>;
};

function responseError(): CliError {
  return new CliError('平台资源类型查询失败或响应不完整，请核对后重试', 'TYPE_RESPONSE_INVALID');
}

async function readType(request: () => Promise<unknown>): Promise<unknown> {
  try {
    return await request();
  } catch (error) {
    throwPlatformReadError(error, { code: 'TYPE_RESPONSE_INVALID', message: responseError().message });
  }
}

/** 类型API只消费完整成功信封；裸类型对象不能证明接口成功。 */
function responseData(result: unknown): unknown {
  if (result === null || typeof result !== 'object') throw responseError();
  const envelope = result as Record<string, unknown>;
  if (classifyApiResponse(result).kind !== 'success' || !Object.hasOwn(envelope, 'data'))
    throw new CliError(platformResponseMessage(result) ?? responseError().message, 'TYPE_RESPONSE_INVALID');
  return envelope.data;
}

function unwrapList(result: unknown): unknown[] {
  const data = responseData(result);
  if (Array.isArray(data)) {
    return data;
  }
  if (data && typeof data === 'object' && 'dataList' in data && Array.isArray(data.dataList)) {
    return data.dataList;
  }
  throw responseError();
}

function readTypeIdentity(value: unknown): TypeNode {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw responseError();
  const node = value as TypeNode;
  if (typeof node.code !== 'string' || !node.code.trim() || typeof node.name !== 'string' || !node.name.trim()) {
    throw responseError();
  }
  return node;
}

/** 类型路径依赖每一级的编号和名称，先验证整棵树再读取任何路径。 */
function readTreeNode(value: unknown): TypeNode {
  const node = readTypeIdentity(value);
  if (node.subjectType !== undefined && !validSubjects(node.subjectType)) throw responseError();
  if (Array.isArray(node.children)) {
    node.children.forEach(readTreeNode);
  } else if (node.children !== undefined && node.children !== '') {
    throw responseError();
  }
  return node;
}

function unwrapOne(result: unknown): TypeNode | undefined {
  const data = responseData(result);
  if (data === null) return undefined;
  return readTypeIdentity(data);
}

/**
 * 类型能力 DTO 归一化：当前详情接口把能力放在 resourceConfig；顶层字段仅兼容旧响应。
 * 所有调用方只读归一化后的 top-level 值，避免 type info、表单门禁和验收发现器出现分歧。
 */
function normalizeTypeInfo(node: TypeNode): TypeNode {
  const support = node.resourceConfig?.supportOptionalConfig ?? node.supportOptionalConfig;
  if (support === undefined || support === null || support === '') return node;
  const numeric = readInteger(support);
  if (numeric === undefined) throw responseError();
  return { ...node, supportOptionalConfig: numeric };
}

/** 平台可选配置能力：详情的 resourceConfig 优先，顶层字段仅兼容旧接口。 */
export function supportsOptionalConfig(node: Pick<TypeNode, 'resourceConfig' | 'supportOptionalConfig'>): boolean {
  return readInteger(node.resourceConfig?.supportOptionalConfig ?? node.supportOptionalConfig) === 2;
}

/** 最终判定：平台显示值也必须满足启用、普通资源、最终叶子三个条件。 */
export function isEnabledResourceLeaf(node: TypeNode): boolean {
  return node.isTerminate === true && node.status === 1 && supportsResourceSubject(node.subjectType);
}

/** 类型树接口不提供 isTerminate 时，用“无子节点”仅作选择候选；最终仍由详情接口复验。 */
export function isEnabledResourceLeafCandidate(node: TypeNode): boolean {
  return (
    node.status === 1 &&
    supportsResourceSubject(node.subjectType) &&
    (node.isTerminate === true || (node.isTerminate === undefined && !hasChildren(node)))
  );
}

function supportsResourceSubject(subjectType: TypeNode['subjectType']): boolean {
  const values = Array.isArray(subjectType) ? subjectType : [subjectType];
  return values.some((value) => readInteger(value) === 1);
}

function readInteger(value: unknown): number | undefined {
  const numeric = typeof value === 'string' && /^\d+$/u.test(value) ? Number(value) : value;
  return typeof numeric === 'number' && Number.isSafeInteger(numeric) ? numeric : undefined;
}

function validSubjects(subjectType: unknown): boolean {
  const values = Array.isArray(subjectType) ? subjectType : [subjectType];
  return values.every((value) => readInteger(value) !== undefined);
}

/** Determine whether a type node exposes child candidates. */
export function hasChildren(node: TypeNode): node is TypeNode & { children: TypeNode[] } {
  return Array.isArray(node.children) && node.children.length > 0;
}

/**
 * 将叶子转换为可直接展示的类型。`nameChain` 不能相信接口偶然返回的值：
 * 完整路径必须由同一棵类型树逐级推导，才能区分同名叶子。
 */
function flattenLeaves(
  nodes: readonly TypeNode[],
  ancestors: readonly TypeNode[] = [],
  acc: TypeNode[] = [],
): TypeNode[] {
  for (const node of nodes) {
    const path = [...ancestors, node];
    if (hasChildren(node)) {
      flattenLeaves(node.children, path, acc);
    }
    if (isEnabledResourceLeafCandidate(node)) {
      acc.push({ ...node, nameChain: path.map((item) => item.name.trim()).join(' / ') });
    }
  }
  return acc;
}

/** Load the enabled single-resource type tree used by the command picker. */
export async function resourceTypeTree(apis: TypeApis): Promise<TypeNode[]> {
  const request = apis.resourceTypes ?? ((params) => FServiceAPI.Resource.resourceTypes(params));
  const response = await readType(() => request({ category: 1, status: 1, subjectType: 1 }));
  return unwrapList(response).map(readTreeNode);
}

/** 在平台类型树中定位一个节点，并保留从根到它的所有祖先。 */
function findTypePath(
  nodes: readonly TypeNode[],
  code: string,
  ancestors: readonly TypeNode[] = [],
): TypeNode[] | undefined {
  for (const node of nodes) {
    const path = [...ancestors, node];
    if (node.code === code) return path;
    if (hasChildren(node)) {
      const found = findTypePath(node.children, code, path);
      if (found) return found;
    }
  }
  return undefined;
}

/**
 * 返回从根到指定类型的完整名称链。列表展示不能把 `nameChain` 或单个叶子名
 * 当作可信祖先：必须在同一棵平台树中实际找到每一级节点。
 */
export async function getTypeHierarchy(code: string, apis: TypeApis = {}): Promise<string[]> {
  const normalized = code.trim();
  if (!normalized) throw new CliError('请提供资源类型编号', 'TYPE_CODE_REQUIRED');
  const path = findTypePath(await resourceTypeTree(apis), normalized);
  if (!path) throw new CliError(`平台类型树不包含当前类型 ${normalized}`, 'TYPE_HIERARCHY_NOT_FOUND');
  return path.map((node) => node.name.trim());
}

/** 全量启用的普通资源最终叶子。 */
export async function listLeafTypes(apis: TypeApis = {}): Promise<TypeNode[]> {
  return flattenLeaves(await resourceTypeTree(apis));
}

/** 按名称链检索；平台返回值仍须在本地严格复验。 */
export async function searchLeafTypes(keyword: string, apis: TypeApis = {}): Promise<TypeNode[]> {
  const request = apis.searchLeaves ?? ((params) => FServiceAPI.Resource.ListSimpleByParentCode(params));
  const [tree, response] = await Promise.all([
    resourceTypeTree(apis),
    readType(() =>
      request({
        category: 1,
        nameChain: keyword,
        isTerminate: true,
        status: 1,
        subjectType: 1,
      }),
    ),
  ]);
  const codes = new Set<string>();
  return unwrapList(response).flatMap((value): TypeNode[] => {
    // 搜索接口真实只返回 code/name，不稳定携带 isTerminate、status、subjectType；
    // 它只能当候选集，叶子资格必须回到同一棵完整类型树复验。
    const { code } = readTypeIdentity(value);
    if (codes.has(code)) return [];
    codes.add(code);
    const path = findTypePath(tree, code);
    // 搜索服务偶尔混入当前 category=1 类型树之外的候选；没有可信完整路径
    // 的项目不能展示、更不能作为最终类型，因此只忽略该条而不中断其它匹配。
    if (!path) return [];
    const leaf = path[path.length - 1]!;
    if (!isEnabledResourceLeafCandidate(leaf)) return [];
    return [{ ...leaf, nameChain: path.map((node) => node.name.trim()).join(' / ') }];
  });
}

/** 直接 code 与选择器的最终校验共用；没有精确、启用叶子即失败。 */
export async function getTypeInfo(code: string, apis: TypeApis = {}): Promise<TypeNode> {
  const normalized = code.trim();
  if (!normalized) {
    throw new CliError('请提供资源类型编号', 'TYPE_CODE_REQUIRED');
  }
  const request = apis.getByCode ?? ((params) => FServiceAPI.Resource.getResourceTypeInfoByCode(params));
  const info = unwrapOne(await readType(() => request({ code: normalized })));
  // 精简树只用于选候选。详情缺少决定字段时，无法判定具体类型是否存在或可用。
  if (
    info &&
    (typeof info.isTerminate !== 'boolean' || !Number.isSafeInteger(info.status) || !validSubjects(info.subjectType))
  ) {
    throw responseError();
  }
  if (!info || info.code !== normalized) {
    throw new CliError(`找不到类型 ${normalized}`, 'TYPE_NOT_FOUND');
  }
  if (!isEnabledResourceLeaf(info)) {
    throw new CliError('必须是启用中的普通资源最终叶子类型', 'TYPE_NOT_LEAF');
  }
  return normalizeTypeInfo(info);
}

/** type list/search/pick 的固定页大小；不暴露 page/page-size 参数。 */
export const TYPE_LIST_PAGE_SIZE = 50;

export type TypeListPage = {
  page: number;
  pageCount: number;
  total: number;
  hasPrevious: boolean;
  hasNext: boolean;
  items: TypeNode[];
};

/** 已取到的叶子类型纯本地翻页，不在切换页面时重复请求平台。 */
export function typeListPage(items: readonly TypeNode[], page: number): TypeListPage {
  const pageCount = Math.max(1, Math.ceil(items.length / TYPE_LIST_PAGE_SIZE));
  if (!Number.isInteger(page) || page < 1 || page > pageCount) {
    throw new CliError(`类型页码超出范围，当前共 ${pageCount} 页`, 'TYPE_LIST_PAGE');
  }
  return {
    page,
    pageCount,
    total: items.length,
    hasPrevious: page > 1,
    hasNext: page < pageCount,
    items: items.slice((page - 1) * TYPE_LIST_PAGE_SIZE, page * TYPE_LIST_PAGE_SIZE),
  };
}

/** 将类型结果转为稳定的 CLI 列表行，始终包含根到叶子的完整路径。 */
export function formatTypeList(items: readonly TypeNode[]): string {
  return items.map((item) => `${item.code}\t${item.nameChain ?? item.name}`).join('\n');
}

/** 单个类型列表页，页头明确当前范围，空搜索结果也保持稳定输出。 */
export function formatTypeListPage(page: TypeListPage): string {
  const header = `第 ${page.page}/${page.pageCount} 页，共 ${page.total} 个可用最终叶子类型`;
  const rows = formatTypeList(page.items);
  return rows ? `${header}\n${rows}` : `${header}\n没有匹配的启用最终叶子类型`;
}

/** 类型详情的稳定展示行；能力只能使用详情接口最终复验后的值。 */
export function formatTypeInfo(item: TypeNode, hierarchy?: readonly string[]): string {
  const optionalConfig = supportsOptionalConfig(item) ? '支持' : '不支持';
  const label = hierarchy?.join(' / ') || item.nameChain || item.name;
  return `${item.code}\t${label}\t可选配置：${optionalConfig}`;
}

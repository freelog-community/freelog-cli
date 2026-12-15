/** 合集专用类型选择；不复用普通资源选择器，固定只接受 subjectType=4。 */

import { CliError } from '../../core/errors';
import { FServiceAPI } from '../../platform/api';
import { responseData } from '../../platform/response';
import { throwPlatformReadError } from '../../platform/readRequest';

export type CollectionTypeNode = {
  code: string;
  name: string;
  isTerminate?: boolean;
  status?: number;
  subjectType?: number | string | Array<number | string>;
  children?: CollectionTypeNode[];
  attrs?: unknown;
  resourceConfig?: {
    supportOptionalConfig?: number | string;
  };
};

export type ResolvedCollectionType = CollectionTypeNode & { pathLabel: string };

export type CollectionTypeApis = {
  resourceTypes?: (params: Record<string, unknown>) => Promise<unknown>;
  searchLeaves?: (params: Record<string, unknown>) => Promise<unknown>;
  getByCode?: (params: { code: string }) => Promise<unknown>;
};

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function responseError(): CliError {
  return new CliError('平台合集类型查询失败或响应不完整，请核对后重试', 'COLLECTION_TYPE_RESPONSE_INVALID');
}

async function readType(request: () => Promise<unknown>): Promise<unknown> {
  try {
    return await request();
  } catch (error) {
    throwPlatformReadError(error, {
      code: 'COLLECTION_TYPE_RESPONSE_INVALID',
      message: '平台合集类型查询失败或响应不完整，请核对后重试',
    });
  }
}

function data(result: unknown): unknown {
  return responseData(result, 'COLLECTION_TYPE_RESPONSE_INVALID');
}

function unwrapList(result: unknown): CollectionTypeNode[] {
  const list = data(result);
  if (!Array.isArray(list) || list.some((node) => !record(node) || typeof node.code !== 'string' || !node.code.trim()))
    throw responseError();
  return list as CollectionTypeNode[];
}

function unwrapOne(result: unknown): CollectionTypeNode | undefined {
  const info = data(result);
  if (info === null) return undefined;
  if (!record(info)) throw responseError();
  return info as CollectionTypeNode;
}

/** 树是路径的唯一依据；失败、缺层或重复code不能退化成可选择的候选。 */
function assertTree(nodes: unknown, seen = new Set<string>()): asserts nodes is CollectionTypeNode[] {
  if (!Array.isArray(nodes)) throw responseError();
  for (const node of nodes) {
    if (
      !record(node) ||
      typeof node.code !== 'string' ||
      !node.code.trim() ||
      typeof node.name !== 'string' ||
      !node.name.trim() ||
      seen.has(node.code)
    )
      throw responseError();
    seen.add(node.code);
    if (node.children !== undefined) assertTree(node.children, seen);
  }
}

function supportsCollection(subjectType: CollectionTypeNode['subjectType']): boolean {
  const values = Array.isArray(subjectType) ? subjectType : [subjectType];
  return values.some((value) => value === 4 || value === '4');
}

/** 供命令侧选择器读取候选；最终发行类型仍须详情复验。 */
export function hasCollectionTypeChildren(
  node: CollectionTypeNode,
): node is CollectionTypeNode & { children: CollectionTypeNode[] } {
  return Array.isArray(node.children) && node.children.length > 0;
}

/** 供命令侧选择器读取候选；最终发行类型仍须详情复验。 */
export function isCollectionTypeCandidate(node: CollectionTypeNode): boolean {
  return (
    node.status === 1 &&
    supportsCollection(node.subjectType) &&
    !hasCollectionTypeChildren(node) &&
    (node.isTerminate === true || node.isTerminate === undefined)
  );
}

function isLeaf(node: CollectionTypeNode): boolean {
  return node.status === 1 && node.isTerminate === true && supportsCollection(node.subjectType);
}

/** 供命令侧选择器读取候选；最终发行类型仍须详情复验。 */
export async function readCollectionTypeTree(apis: CollectionTypeApis): Promise<CollectionTypeNode[]> {
  const request = apis.resourceTypes ?? ((params) => FServiceAPI.Resource.resourceTypes(params));
  const nodes = unwrapList(await readType(() => request({ category: 1, status: 1, subjectType: 4 })));
  assertTree(nodes);
  return nodes;
}

function findPath(
  nodes: readonly CollectionTypeNode[],
  code: string,
  ancestors: readonly CollectionTypeNode[] = [],
): CollectionTypeNode[] | undefined {
  for (const node of nodes) {
    const next = [...ancestors, node];
    if (node.code === code) return next;
    if (hasCollectionTypeChildren(node)) {
      const found = findPath(node.children, code, next);
      if (found) return found;
    }
  }
  return undefined;
}

/** 直接 code 的最终复验：详情与同一次 subjectType=4 树都必须认可。 */
export async function getCollectionTypeInfo(
  code: string,
  apis: CollectionTypeApis = {},
): Promise<ResolvedCollectionType> {
  const normalized = code.trim();
  if (!normalized) throw new CliError('请提供合集类型编号', 'COLLECTION_TYPE_REQUIRED');
  const request = apis.getByCode ?? ((params) => FServiceAPI.Resource.getResourceTypeInfoByCode(params));
  const [nodes, raw] = await Promise.all([readCollectionTypeTree(apis), readType(() => request({ code: normalized }))]);
  const info = unwrapOne(raw);
  if (!info?.code || info.code !== normalized) {
    throw new CliError(`找不到合集类型 ${normalized}`, 'COLLECTION_TYPE_NOT_FOUND');
  }
  const path = findPath(nodes, normalized);
  if (!isLeaf(info) || !path || !isCollectionTypeCandidate(path[path.length - 1]!)) {
    throw new CliError('必须是启用中的合集最终叶子类型', 'COLLECTION_TYPE_NOT_LEAF');
  }
  return { ...info, pathLabel: label(path) };
}

function label(path: readonly CollectionTypeNode[]): string {
  const names = path.map((node) => node.name?.trim());
  if (names.some((name) => !name)) throw new CliError('平台合集类型链缺少名称', 'COLLECTION_TYPE_HIERARCHY');
  return names.join(' / ');
}

/** 供命令侧选择器读取候选；最终发行类型仍须详情复验。 */
export async function searchCollectionTypeLeaves(
  keyword: string,
  apis: CollectionTypeApis,
): Promise<Array<{ code: string; label: string }>> {
  const request = apis.searchLeaves ?? ((params) => FServiceAPI.Resource.ListSimpleByParentCode(params));
  const [nodes, response] = await Promise.all([
    readCollectionTypeTree(apis),
    readType(() => request({ category: 1, nameChain: keyword, isTerminate: true, status: 1, subjectType: 4 })),
  ]);
  const seen = new Set<string>();
  return unwrapList(response).flatMap((item) => {
    if (!item.code || seen.has(item.code)) return [];
    seen.add(item.code);
    const path = findPath(nodes, item.code);
    if (!path || !isCollectionTypeCandidate(path[path.length - 1]!)) return [];
    return [{ code: item.code, label: label(path) }];
  });
}

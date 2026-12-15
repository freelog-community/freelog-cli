/**
 * 节点自建展品合集的精确读取边界。成员/编排由本目录管理，资源合集和授权合同不进入此处。
 * 只读请求核本人节点、主体5和成功信封；不建立作者本地身份或版本工作稿。
 */
import { CliError } from '../../../core/errors';
import { pageNumber } from '../../../core/pagination';
import { FServiceAPI } from '../../../platform/api';
import { pageData } from '../../../platform/pagination';
import { object, request, type PlatformRead } from '../../../platform/response';
import { assertNodeAccount, loadOwnedNode } from '../../node/service';
import {
  exactId,
  operationScope,
  parseExhibit,
  type ExhibitApis,
  type ExhibitFact,
  type ExhibitInput,
} from '../access';

export type CollectionApis = {
  createCollection?: PlatformRead;
  collectionItems?: PlatformRead;
  addCollectionItems?: PlatformRead;
  removeCollectionItems?: PlatformRead;
  manualSort?: PlatformRead;
  quickSort?: PlatformRead;
  updateCollection?: PlatformRead;
  getCollectRule?: PlatformRead;
  setCollectRule?: PlatformRead;
  resourceTypes?: PlatformRead;
  getTypeInfo?: PlatformRead;
};
export type CollectionInput = Omit<ExhibitInput, 'apis'> & { apis?: ExhibitApis & CollectionApis };
export type CollectionFact = {
  exhibit: ExhibitFact;
  sortDirection: 'ascending' | 'descending';
  resourceTypeCode: string;
};

/** 将一次完整用例的原始账号/环境固定到所有await之后，包括早期失败和取消。 */
export async function withCollectionActor<T>(
  input: CollectionInput,
  action: (assertActor: () => void) => Promise<T>,
): Promise<T> {
  const scope = operationScope(input);
  const assertActor = () => assertNodeAccount(input, scope.userId, scope.env);
  try {
    return await action(assertActor);
  } finally {
    assertActor();
  }
}

/** 只接受节点自建主体；来源展品合集4不能使用本目录的成员编辑。 */
export function parseCollection(raw: unknown, expectedId?: string): CollectionFact {
  const exhibit = parseExhibit(raw, expectedId);
  if (exhibit.subjectType !== 5) throw new CliError('该对象不是节点自建展品合集', 'EXHIBIT_COLLECTION_REQUIRED');
  if (!exhibit.resourceTypeCode)
    throw new CliError('展品合集类型缺失，不能猜测', 'EXHIBIT_COLLECTION_RESPONSE_INVALID');
  const version = object(raw) && object(raw.versionProperty) ? raw.versionProperty : {};
  if (version.catalogueProperty !== undefined && !object(version.catalogueProperty))
    throw new CliError('展品合集目录配置不完整', 'EXHIBIT_COLLECTION_RESPONSE_INVALID');
  const catalogue = object(version.catalogueProperty) ? version.catalogueProperty : {};
  const direction = catalogue.collection_sort_list;
  if (
    direction !== undefined &&
    direction !== 'collection_sort_ascending' &&
    direction !== 'collection_sort_descending'
  )
    throw new CliError('展品合集展示方向无效', 'EXHIBIT_COLLECTION_RESPONSE_INVALID');
  return {
    exhibit,
    resourceTypeCode: exhibit.resourceTypeCode,
    sortDirection: direction === 'collection_sort_descending' ? 'descending' : 'ascending',
  };
}

/** 精确读取主体5并复核节点归属；等候期间换号不得返回旧主体事实。 */
async function readCollectionWith<T>(
  input: CollectionInput,
  collectionId: string,
  project: (collection: CollectionFact, raw: unknown) => T,
): Promise<T> {
  const scope = operationScope(input);
  exactId(collectionId);
  try {
    const raw = await request(
      input.apis?.presentableDetails ?? ((p) => FServiceAPI.Exhibit.presentableDetails(p as never)),
      {
        presentableId: collectionId,
        isLoadPolicyInfo: 1,
        isLoadAuthContract: 1,
        isTranslate: 1,
        isLoadResourceDetailInfo: 1,
        isLoadVersionProperty: 1,
      },
      'EXHIBIT_COLLECTION_RESPONSE_INVALID',
    );
    assertNodeAccount(input, scope.userId, scope.env);
    const collection = parseCollection(raw, collectionId);
    await loadOwnedNode({ ...input, node: collection.exhibit.nodeId });
    return project(collection, raw);
  } finally {
    assertNodeAccount(input, scope.userId, scope.env);
  }
}

/** 供创建读回、成员操作和恢复使用的精确主体事实，排除可选展示资料。 */
export function readCollection(input: CollectionInput, collectionId: string): Promise<CollectionFact> {
  return readCollectionWith(input, collectionId, (collection) => collection);
}

/** 用户详情读取平台顶层展示资料。成员、创建和恢复继续只使用 CollectionFact。 */
export function readCollectionDetails(input: CollectionInput, collectionId: string) {
  return readCollectionWith(input, collectionId, (collection, raw) => {
    const invalid = () => new CliError('展品合集封面、简介或标签格式不可信', 'EXHIBIT_COLLECTION_METADATA_INVALID');
    if (!object(raw)) throw invalid();
    const presentableIntro = raw.presentableIntro ?? null;
    if (presentableIntro !== null && typeof presentableIntro !== 'string') throw invalid();
    const readStrings = (value: unknown): string[] | null => {
      if (value == null) return null;
      if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) throw invalid();
      return [...value];
    };
    return {
      ...collection,
      presentableIntro,
      tags: readStrings(raw.tags),
      coverImages: readStrings(raw.coverImages),
    };
  });
}

/** 在平台侧限定主体5后分页，不能过滤普通展品页伪造合集分页。 */
export async function listExhibitCollections(input: CollectionInput & { node: number; page?: number }) {
  const scope = operationScope(input);
  try {
    const node = await loadOwnedNode(input);
    const page = pageNumber(input.page);
    const raw = await request(
      input.apis?.presentableList ?? ((p) => FServiceAPI.Exhibit.presentables(p as never)),
      {
        nodeId: node.nodeId,
        subjectType: 5,
        skip: (page - 1) * 50,
        limit: 50,
        onlineStatus: 2,
        isLoadPolicyInfo: 1,
        isLoadResourceDetailInfo: 1,
        isLoadVersionProperty: 1,
      },
      'EXHIBIT_COLLECTION_LIST_INVALID',
    );
    const { rows, total } = pageData(raw, page, 'EXHIBIT_COLLECTION_LIST_INVALID');
    const data = rows.map((row) => parseCollection(row));
    if (
      data.some((row) => row.exhibit.nodeId !== node.nodeId) ||
      new Set(data.map((row) => row.exhibit.presentableId)).size !== data.length
    )
      throw new CliError('展品合集列表包含其他节点或重复身份', 'EXHIBIT_COLLECTION_LIST_INVALID');
    return { page, pageSize: 50, total, hasPrevious: page > 1, hasNext: page * 50 < total, data };
  } finally {
    assertNodeAccount(input, scope.userId, scope.env);
  }
}

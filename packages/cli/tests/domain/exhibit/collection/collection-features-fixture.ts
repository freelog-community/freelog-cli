/** 合成节点与真实Console DTO形状；不使用真账号，预期序列在各测试独立写定。 */
import { vi } from 'vitest';
import type { CollectionInput } from '../../../../src/domain/exhibit/collection/access';
import { editOk } from '../exhibit-edit-fixture';

export const member = (id: string, sortId = 1) => ({
  itemId: `item-${id}`,
  itemTitle: `标题${id}`,
  sortId,
  createDate: '2026-01-01T00:00:00.000Z',
  resourceFirstVersionReleaseDate: '2025-01-01T00:00:00.000Z',
  mountPresentableInfo: {
    presentableId: id,
    presentableName: id,
    nodeId: 12,
    resourceInfo: { resourceId: `resource-${id}`, resourceType: ['图片'] },
  },
});
export type MemberRow = ReturnType<typeof member>;
export const exhibit = (id: string, overrides: Record<string, unknown> = {}) => ({
  presentableId: id,
  nodeId: 12,
  presentableName: id,
  presentableTitle: id,
  version: '1.0.0',
  subjectType: id === 'collection' ? 5 : 1,
  onlineStatus: 0,
  policies: [],
  resourceInfo: {
    resourceId: `resource-${id}`,
    resourceType: [id === 'collection' ? '图片合集' : '图片'],
    resourceTypeCode: id === 'collection' ? 'CT1' : 'RT006',
    status: 0,
  },
  versionProperty: { catalogueProperty: { collection_sort_list: 'collection_sort_ascending' } },
  ...overrides,
});

/** 所有API均显式注入；可写状态只是平台装置，不作为独立业务预期。 */
export function featuresFixture(initial: MemberRow[] = []) {
  let rows = structuredClone(initial);
  let collection = exhibit('collection');
  const details = new Map<string, ReturnType<typeof exhibit>>();
  let rule: unknown = null;
  let failed: string[] = [];
  const collectionItems = vi.fn(async (params: Record<string, unknown>) => {
    const matching = [...rows]
      .sort((a, b) => (a.sortId - b.sortId) * Number(params.sortType))
      .filter((row) => !params.keywords || row.itemTitle.includes(String(params.keywords)));
    const skip = Number(params.skip);
    return editOk({ totalItem: matching.length, dataList: matching.slice(skip, skip + Number(params.limit)) });
  });
  const addCollectionItems = vi.fn(async (params: Record<string, unknown>) => {
    const added = params.addCollectionItems as { presentableId: string }[];
    for (const { presentableId } of added)
      if (!failed.includes(presentableId)) rows.push(member(presentableId, rows.length + 1));
    return editOk({ addFailedItems: failed.map((presentableId) => ({ presentableId, reason: '平台拒绝该成员' })) });
  });
  const removeCollectionItems = vi.fn(async (params: Record<string, unknown>) => {
    rows = rows.filter((row) => !String(params.removeIds).split(',').includes(row.itemId));
    return editOk(null);
  });
  const manualSort = vi.fn(async (_params: Record<string, unknown>): Promise<unknown> => editOk(null));
  const quickSort = vi.fn(async (_params: Record<string, unknown>): Promise<unknown> => editOk(null));
  const updateCollection = vi.fn(async (params: Record<string, unknown>) => {
    collection = {
      ...collection,
      versionProperty: {
        catalogueProperty: params.catalogueProperty as typeof collection.versionProperty.catalogueProperty,
      },
    };
    return editOk(null);
  });
  const getCollectRule = vi.fn(async (_params: Record<string, unknown>) => editOk(structuredClone(rule)));
  const setCollectRule = vi.fn(async (params: Record<string, unknown>) => {
    const { presentableId: _id, ...rest } = params;
    rule = structuredClone(rest);
    return editOk(null);
  });
  const getTypeInfo = vi.fn(async (params: Record<string, unknown>) =>
    editOk({
      code: params.code,
      name: '图片',
      status: 1,
      isTerminate: true,
      subjectType: [1],
      attrs: [],
    }),
  );
  const batchAuth = vi.fn(async (params: Record<string, unknown>) =>
    editOk(
      String(params.presentableIds)
        .split(',')
        .map((presentableId) => ({ presentableId, isAuth: false })),
    ),
  );
  const apis: NonNullable<CollectionInput['apis']> = {
    presentableDetails: vi.fn(async (params) =>
      editOk(
        params.presentableId === 'collection'
          ? structuredClone(collection)
          : structuredClone(details.get(String(params.presentableId)) ?? exhibit(String(params.presentableId))),
      ),
    ),
    nodeDetails: vi.fn(async () =>
      editOk({ nodeId: 12, ownerUserId: 7, status: 1, nodeTitle: '节点', nodeName: 'node' }),
    ),
    collectionItems,
    addCollectionItems,
    removeCollectionItems,
    manualSort,
    quickSort,
    updateCollection,
    getCollectRule,
    setCollectRule,
    getTypeInfo,
    batchAuth,
  };
  return {
    apis,
    collectionItems,
    addCollectionItems,
    removeCollectionItems,
    manualSort,
    quickSort,
    updateCollection,
    getCollectRule,
    setCollectRule,
    getTypeInfo,
    batchAuth,
    rows: () => structuredClone(rows),
    setRows: (next: MemberRow[]) => {
      rows = structuredClone(next);
    },
    setRule: (next: unknown) => {
      rule = structuredClone(next);
    },
    rule: () => structuredClone(rule),
    setFailed: (ids: string[]) => {
      failed = ids;
    },
    setMember: (id: string, value: ReturnType<typeof exhibit>) => {
      details.set(id, value);
    },
    setCollection: (value: ReturnType<typeof exhibit>) => {
      collection = value;
    },
  };
}

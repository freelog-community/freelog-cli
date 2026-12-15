/** 对照Console最终提交链固定真实SDK路径/写体；不以领域mock成功代替接口接线。 */
import { afterEach, expect, it } from 'vitest';
import { FServiceAPI, FUtil } from '../../src/platform/api';
import { applyCliEnv, resetEnvForTests } from '../../src/domain/env';

const previousAdapter = FUtil.Axios.defaults.adapter;
afterEach(() => {
  FUtil.Axios.defaults.adapter = previousAdapter;
  resetEnvForTests();
});

it('EC01–06创建/成员/排序/规则独立接口不误入作者catalogues或签约路径', async () => {
  applyCliEnv({ flag: 'test' });
  const calls: unknown[] = [];
  FUtil.Axios.defaults.adapter = async (config) => {
    calls.push({
      method: config.method,
      url: config.url,
      ...(config.params ? { params: config.params } : {}),
      ...(config.data ? { data: JSON.parse(config.data) } : {}),
    });
    return { config, status: 200, statusText: 'OK', headers: {}, data: { ret: 0, errCode: 0, data: true } };
  };
  const sdk = FServiceAPI.Exhibit;
  await sdk.createPresentableCollection({
    nodeId: 12,
    presentableName: 'featured',
    presentableTitle: '精选',
    resourceTypeCode: 'RT031',
  });
  await sdk.getItemsFromPresentableCollection({
    presentableId: 'group',
    skip: 50,
    limit: 50,
    sortField: 'sortId',
    sortType: -1,
    keywords: '图片',
    isLoadLatestVersionInfo: 1,
  });
  await sdk.addItemsToPresentableCollection({
    presentableId: 'group',
    addCollectionItems: [{ presentableId: 'member' }],
  });
  await sdk.removeItemsFromPresentableCollection({ presentableId: 'group', removeIds: 'item', idType: 'itemId' });
  await sdk.setItemsSortFromPresentableCollectionManual({ presentableId: 'group', itemIds: ['item'], targetSortId: 1 });
  await sdk.setItemsSortFromPresentableCollectionQuick({ presentableId: 'group', sortField: 'itemTitle', sortType: 1 });
  await sdk.updatePresentableCollection({
    presentableId: 'group',
    catalogueProperty: { collection_sort_list: 'collection_sort_descending' },
  });
  await sdk.getItemsAutoCollectRule({ presentableId: 'group' });
  await sdk.setItemsAutoCollectRule({
    presentableId: 'group',
    status: 1,
    conditionType: 2,
    filterConditions: [{ key: 'presentableTitle', limitOperatorType: 'INCLUDES', value: '精选' }],
  });
  expect(calls).toEqual([
    {
      method: 'post',
      url: '/v2/presentables/catalogues',
      data: { nodeId: 12, presentableName: 'featured', presentableTitle: '精选', resourceTypeCode: 'RT031' },
    },
    {
      method: 'get',
      url: '/v2/presentables/catalogues/group/items',
      params: { skip: 50, limit: 50, sortField: 'sortId', sortType: -1, keywords: '图片', isLoadLatestVersionInfo: 1 },
    },
    {
      method: 'post',
      url: '/v2/presentables/catalogues/group/items',
      data: { addCollectionItems: [{ presentableId: 'member' }] },
    },
    {
      method: 'delete',
      url: '/v2/presentables/catalogues/group/items',
      params: { removeIds: 'item', idType: 'itemId' },
    },
    {
      method: 'put',
      url: '/v2/presentables/catalogues/group/manualSort',
      data: { itemIds: ['item'], targetSortId: 1 },
    },
    { method: 'put', url: '/v2/presentables/catalogues/group/reorder', data: { sortField: 'itemTitle', sortType: 1 } },
    {
      method: 'put',
      url: '/v2/presentables/catalogues/group',
      data: { catalogueProperty: { collection_sort_list: 'collection_sort_descending' } },
    },
    { method: 'get', url: '/v2/presentables/catalogues/group/items/collectRules' },
    {
      method: 'post',
      url: '/v2/presentables/catalogues/group/items/collectRules',
      data: {
        status: 1,
        conditionType: 2,
        filterConditions: [{ key: 'presentableTitle', limitOperatorType: 'INCLUDES', value: '精选' }],
      },
    },
  ]);
});

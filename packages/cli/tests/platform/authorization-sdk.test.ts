import { afterEach, beforeEach, expect, it } from 'vitest';
import { FServiceAPI, FUtil } from '../../src/platform/api';
import { applyCliEnv, resetEnvForTests } from '../../src/domain/env';
let previous: typeof FUtil.Axios.defaults.adapter;
let requests: unknown[];
beforeEach(() => {
  applyCliEnv({ flag: 'test' });
  previous = FUtil.Axios.defaults.adapter;
  requests = [];
  FUtil.Axios.defaults.adapter = async (config) => {
    requests.push({
      method: config.method,
      url: config.url,
      ...(config.params ? { params: config.params } : {}),
      ...(config.data ? { data: typeof config.data === 'string' ? JSON.parse(config.data) : config.data } : {}),
    });
    return { config, status: 200, statusText: 'OK', headers: {}, data: { ret: 0, errCode: 0, data: true } };
  };
});
afterEach(() => {
  FUtil.Axios.defaults.adapter = previous;
  resetEnvForTests();
});
it('matches the authorization microfrontend three exact SDK routes and unwrapped array bodies', async () => {
  await FServiceAPI.Resource.getCollectionItemDetail_Draft({ resourceId: 'collection', itemId: 'item' });
  await FServiceAPI.Resource.batchSetCollectionItemAuthorization_Draft({
    resourceId: 'collection',
    data: [
      {
        itemId: 'item',
        removeAuthExcludedItems: [{ resourceId: 'source', excludedType: 'contractId', excludedValue: 'contract' }],
      },
    ],
  });
  await FServiceAPI.Exhibit.batchSetAuthorizationRange([
    {
      presentableId: 'exhibit',
      appendAuthExcludedItems: [{ resourceId: 'source', excludedType: 'contractId', excludedValue: 'contract' }],
    },
  ]);
  expect(requests).toEqual([
    {
      method: 'get',
      url: '/v2/resources/catalogues/drafts/collection/items/item',
      params: { isLoadPolicyInfo: 1, isTranslate: 1, isLoadAuthContract: 1 },
    },
    {
      method: 'put',
      url: '/v2/resources/catalogues/drafts/collection/items/authExcludedItems/batch',
      data: [
        {
          itemId: 'item',
          removeAuthExcludedItems: [{ resourceId: 'source', excludedType: 'contractId', excludedValue: 'contract' }],
        },
      ],
    },
    {
      method: 'put',
      url: '/v2/presentables/authExcludedItems/batch',
      data: [
        {
          presentableId: 'exhibit',
          appendAuthExcludedItems: [{ resourceId: 'source', excludedType: 'contractId', excludedValue: 'contract' }],
        },
      ],
    },
  ]);
});

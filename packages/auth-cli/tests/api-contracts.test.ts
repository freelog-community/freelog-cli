/** 在真实 SDK 的 Axios 边界核对请求，不访问网络或宿主凭据。 */
import { afterEach, expect, it, vi } from 'vitest';
import { ApiResponseError, FUtil } from '@freelog-cli/tools-lib2/node';
import { showResource } from '../src/domain/resource-to-node/queries.js';
import { getNode, getNodes, fetchNodeInfo } from '../src/api/nodes.js';
import {
  getResource,
  getResourceType,
  getResourceVersions,
  fetchResourceInfo,
  fetchAutoUpdateStatus,
} from '../src/api/resources.js';
import {
  getPresentable,
  getPresentables,
  postPresentable,
  createPresentable,
  findPresentableByName,
  listPresentablesByResource,
} from '../src/api/presentables.js';
import type { HttpClient } from '../src/http/client.js';
import type { CreatePresentableBody } from '../src/types.js';

const originalAdapter = FUtil.Axios.defaults.adapter;
it.each([undefined, '', 'id:', 'id:undefined', 'name:null'])(
  'invalid signing source %j is rejected before resource lookup',
  async (source) => {
    const resourceInfo = vi.fn();
    await expect(
      showResource({
        // Deliberately include a missing external value despite the typed command contract.
        source: source as string,
        apis: { resourceInfo },
        get runtime(): never {
          throw new Error('Invalid source must be rejected before runtime access');
        },
      }),
    ).rejects.toMatchObject({ code: 'RESOURCE_ID_INVALID', category: 'input' });
    expect(resourceInfo).not.toHaveBeenCalled();
  },
);
it.each([undefined, null, '', '  ', 'undefined', 'null', 42])(
  'invalid resource target %j makes no HTTP request',
  (target) => {
    const adapter = vi.fn();
    FUtil.Axios.defaults.adapter = adapter;
    expect(() => getResource({ resourceIdOrName: target })).toThrow(
      expect.objectContaining({ code: 'INVALID_SCENE_PARAMS' }),
    );
    expect(adapter).not.toHaveBeenCalled();
  },
);
afterEach(() => {
  FUtil.Axios.defaults.adapter = originalAdapter;
});

const reads = [
  { run: getNodes, input: { skip: 50, limit: 50 }, url: '/v2/nodes', query: { skip: 50, limit: 50 } },
  { run: getNode, input: { nodeId: 12 }, url: '/v2/nodes/12', query: undefined },
  {
    run: getResource,
    input: { resourceIdOrName: 'author/资源', isLoadLatestVersionInfo: 1, isLoadPolicyInfo: 1 },
    url: '/v2/resources/author%2F%E8%B5%84%E6%BA%90',
    query: { isLoadLatestVersionInfo: 1, isLoadPolicyInfo: 1 },
  },
  {
    run: getResourceVersions,
    input: { resourceId: 'source', projection: 'version' },
    url: '/v2/resources/source/versions',
    query: { projection: 'version' },
  },
  {
    run: getResourceType,
    input: { code: 'RT006' },
    url: '/v2/resources/types/getInfoByCode',
    query: { code: 'RT006' },
  },
  {
    run: getPresentable,
    input: {
      presentableId: 'exhibit',
      isLoadAuthContract: 1,
      isLoadPolicyInfo: 1,
      isTranslate: 1,
      isLoadResourceDetailInfo: 1,
    },
    url: '/v2/presentables/exhibit',
    query: { isLoadAuthContract: 1, isLoadPolicyInfo: 1, isTranslate: 1, isLoadResourceDetailInfo: 1 },
  },
  {
    run: getPresentable,
    input: { nodeId: 12, presentableName: 'demo', isLoadPolicyInfo: 1, isLoadAuthContract: 1 },
    url: '/v2/presentables/detail',
    query: { nodeId: 12, presentableName: 'demo', isLoadPolicyInfo: 1, isLoadAuthContract: 1 },
  },
  {
    run: getPresentables,
    input: { nodeId: 12, resourceIds: 'source', isLoadPolicyInfo: 1 },
    url: '/v2/presentables/list',
    query: { nodeId: 12, resourceIds: 'source', isLoadPolicyInfo: 1 },
  },
];

it.each(reads)('preserves GET $url query, envelope and deadline', async ({ run, input, url, query }) => {
  const signal = new AbortController().signal;
  const envelope = { ret: 0, errCode: 0, data: { marker: 'unchanged' } };
  const adapter = vi.fn(async (config) => {
    expect(config.method).toBe('get');
    expect(config.url).toBe(url);
    expect(config.params).toEqual(query);
    expect(config.data).toBeUndefined();
    expect(config.timeout).toBe(15000);
    expect(config.signal?.aborted).toBe(false);
    return { config, status: 200, statusText: 'OK', headers: {}, data: envelope };
  });
  FUtil.Axios.defaults.adapter = adapter;
  expect(await run(input, { timeout: 15000, signal })).toEqual(envelope);
  expect(adapter).toHaveBeenCalledOnce();
});

it('sends the complete create body once and preserves the SDK rejection instance', async () => {
  const signal = new AbortController().signal;
  const data = {
    nodeId: 12,
    resourceId: 'source',
    version: '1.0.0',
    presentableName: 'demo',
    presentableTitle: '标题',
    autoUpdateStatus: 0,
    authExcludedItems: [],
    batchSignContracts: [{ resourceId: 'source', subjectType: 1, policyIds: ['policy'] }],
  };
  const failure = new ApiResponseError('synthetic', { ret: 1, errCode: 2 });
  const adapter = vi.fn(async (config) => {
    expect(config.method).toBe('post');
    expect(config.url).toBe('/v2/presentables');
    expect(config.params).toBeUndefined();
    expect(JSON.parse(config.data)).toEqual(data);
    expect(config.timeout).toBe(15000);
    expect(config.signal?.aborted).toBe(false);
    throw failure;
  });
  FUtil.Axios.defaults.adapter = adapter;
  await expect(postPresentable(data, { timeout: 15000, signal })).rejects.toBe(failure);
  expect(adapter).toHaveBeenCalledOnce();
});

it('keeps all form requests in their endpoint modules', async () => {
  const get = vi.fn(async () => null as never);
  const post = vi.fn(async () => ({ presentableId: 'exhibit', nodeId: 12 }) as never);
  const http: HttpClient = { get, post };
  get.mockResolvedValueOnce([
    {
      resourceId: 'source',
      resourceName: 'author/source',
      resourceTitle: '标题',
      resourceTypeCode: 'RT006',
      subjectType: 1,
      policies: [],
    },
  ] as never);
  await fetchResourceInfo(http, 'source');
  expect(get).toHaveBeenLastCalledWith('/v2/resources/list', {
    resourceIds: 'source',
    isLoadPolicyInfo: 1,
    isTranslate: 1,
  });
  get.mockResolvedValueOnce({ nodeId: 12 } as never);
  await fetchNodeInfo(http, 12);
  expect(get).toHaveBeenLastCalledWith('/v2/nodes/12');
  get.mockResolvedValueOnce({ presentableConfig: { versionShowMode: 0 } } as never);
  await fetchAutoUpdateStatus(http, 'RT006');
  expect(get).toHaveBeenLastCalledWith('/v2/resources/types/getInfoByCode', { code: 'RT006' });
  get.mockResolvedValueOnce([] as never);
  await listPresentablesByResource(http, 'author/source', 12);
  expect(get).toHaveBeenLastCalledWith('/v2/presentables/resolveResources/author%2Fsource', {
    nodeId: 12,
    isLoadPolicyInfo: 1,
    isTranslate: 1,
  });
  await findPresentableByName(http, 12, 'demo');
  expect(get).toHaveBeenLastCalledWith('/v2/presentables/detail', {
    nodeId: '12',
    presentableName: 'demo',
    isLoadAuthContract: 1,
  });
  const body: CreatePresentableBody = {
    nodeId: 12,
    resourceId: 'source',
    version: '1.0.0',
    presentableName: 'demo',
    presentableTitle: '标题',
    autoUpdateStatus: 0,
    authExcludedItems: [],
    batchSignContracts: [],
  };
  await createPresentable(http, body);
  expect(post).toHaveBeenCalledExactlyOnceWith('/v2/presentables', body);
});

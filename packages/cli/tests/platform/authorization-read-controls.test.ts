import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FServiceAPI, FUtil } from '../../src/platform/api';
import { allowUnitLoopback } from '../helpers/unit-network-guard.mjs';

type Controls = { timeout?: number; signal?: AbortSignal };
const cases = [
  { name: 'node id', method: FServiceAPI.Node.details, params: { nodeId: 12 }, url: '/v2/nodes/12' },
  {
    name: 'node lookup',
    method: FServiceAPI.Node.details,
    params: { nodeName: 'synthetic' },
    url: '/v2/nodes/detail',
    query: { nodeName: 'synthetic' },
  },
  {
    name: 'source info',
    method: FServiceAPI.Resource.info,
    params: { resourceIdOrName: 'author/source', isLoadPolicyInfo: 1 },
    url: '/v2/resources/author%2Fsource',
    query: { isLoadPolicyInfo: 1 },
  },
  {
    name: 'source versions',
    method: FServiceAPI.Resource.getVersionListByResourceID,
    params: { resourceId: 'source', projection: 'version' },
    url: '/v2/resources/source/versions',
    query: { projection: 'version' },
  },
  {
    name: 'type config',
    method: FServiceAPI.ResourceType.getInfoByCode,
    params: { code: 'RT006' },
    url: '/v2/resources/types/getInfoByCode',
    query: { code: 'RT006' },
  },
  {
    name: 'exhibit id',
    method: FServiceAPI.Exhibit.presentableDetails,
    params: { presentableId: 'exhibit', isLoadAuthContract: 1 },
    url: '/v2/presentables/exhibit',
    query: { isLoadAuthContract: 1 },
  },
  {
    name: 'exhibit name',
    method: FServiceAPI.Exhibit.presentableDetails,
    params: { nodeId: 12, presentableName: 'demo' },
    url: '/v2/presentables/detail',
    query: { nodeId: 12, presentableName: 'demo' },
  },
  {
    name: 'exhibit source lookup',
    method: FServiceAPI.Exhibit.presentableList,
    params: { nodeId: 12, resourceIds: 'source' },
    url: '/v2/presentables/list',
    query: { nodeId: 12, resourceIds: 'source' },
  },
  {
    name: 'node contracts',
    method: FServiceAPI.Contract.batchContracts,
    params: { subjectIds: 'source', licenseeId: 12, licenseeIdentityType: 2 },
    url: '/v2/contracts/list',
    query: { subjectIds: 'source', licenseeId: 12, licenseeIdentityType: 2 },
  },
];

// Reflect lets the negative test execute against SDK methods that have not gained controls yet.
function read(item: (typeof cases)[number], controls?: Controls): Promise<unknown> {
  return Reflect.apply(item.method, undefined, controls ? [item.params, controls] : [item.params]);
}

async function bounded<T>(promise: Promise<T>): Promise<T | 'DEADLINE'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<'DEADLINE'>((resolve) => {
        timer = setTimeout(() => resolve('DEADLINE'), 1500);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

describe('authorization SDK read transport controls', () => {
  let previousAdapter: typeof FUtil.Axios.defaults.adapter;
  beforeEach(() => {
    FUtil.configurePlatform({ getEnv: () => 'test', getAuthorization: () => undefined, getHeaders: () => ({}) });
    previousAdapter = FUtil.Axios.defaults.adapter;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    FUtil.Axios.defaults.adapter = previousAdapter;
  });

  it.each(cases)('$name forwards only timeout/signal and keeps the exact default request shape', async (item) => {
    const request = vi.spyOn(FUtil, 'Request').mockResolvedValue({ ret: 0, errCode: 0, data: [] });
    const expected = { method: 'GET', url: item.url, ...('query' in item ? { params: item.query } : {}) };
    await read(item);
    expect(request).toHaveBeenLastCalledWith(expected);
    const controller = new AbortController();
    await read(item, {
      timeout: 30000,
      signal: controller.signal,
      ...{ url: 'http://forbidden.invalid', params: { overwritten: true }, method: 'DELETE', data: 'bad' },
    });
    expect(request).toHaveBeenLastCalledWith({ ...expected, timeout: 30000, signal: controller.signal });
  });

  it.each(cases)('$name aborts a real stalled loopback request and closes its socket', async (item) => {
    const controller = new AbortController();
    let received!: () => void;
    let closed!: () => void;
    const accepted = new Promise<void>((resolve) => {
      received = resolve;
    });
    const disconnected = new Promise<void>((resolve) => {
      closed = resolve;
    });
    const paths: string[] = [];
    const server = createServer((request) => {
      paths.push(new URL(request.url ?? '/', 'http://127.0.0.1').pathname);
      request.socket.once('close', closed);
      received();
      // No headers or body: only transport cancellation can release this real pending request.
    });
    let releaseNetwork: (() => void) | undefined;
    let interceptor: number | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
          server.off('error', reject);
          resolve();
        });
      });
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('LOOPBACK_ADDRESS_INVALID');
      const origin = `http://127.0.0.1:${address.port}`;
      releaseNetwork = allowUnitLoopback(origin);
      const { getAdapter } = createRequire(new URL('../../../tools-lib/package.json', import.meta.url))('axios');
      FUtil.Axios.defaults.adapter = getAdapter('http');
      interceptor = FUtil.Axios.interceptors.request.use((config) => {
        config.url = origin + config.url;
        config.proxy = false;
        return config;
      });
      const result = read(item, { timeout: 30000, signal: controller.signal }).then(
        () => 'RESOLVED',
        (error: unknown) =>
          error instanceof Error && 'code' in error && error.code === 'ERR_CANCELED' ? 'CANCELED' : 'OTHER_ERROR',
      );
      expect(await bounded(accepted)).not.toBe('DEADLINE');
      expect(paths).toEqual([item.url]);
      controller.abort();
      expect(await bounded(result)).toBe('CANCELED');
      expect(await bounded(disconnected)).not.toBe('DEADLINE');
    } finally {
      controller.abort();
      if (interceptor !== undefined) FUtil.Axios.interceptors.request.eject(interceptor);
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      releaseNetwork?.();
    }
  });
});

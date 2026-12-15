import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FServiceAPI, FUtil } from '@freelog-cli/tools-lib2/node';
import { allowUnitLoopback } from '../helpers/unit-network-guard.mjs';

type ReadControls = { timeout?: number; signal?: AbortSignal };
const sha1 = 'a'.repeat(40);
const cases = [
  {
    name: 'object id or name',
    method: FServiceAPI.Storage.objectDetails,
    params: { objectIdOrName: 'bucket/file name' },
    url: '/v2/storages/objects/bucket%2Ffile%20name',
    query: { objectIdOrName: 'bucket/file name' },
  },
  {
    name: 'bucket object id',
    method: FServiceAPI.Storage.objectDetails,
    params: { bucketName: 'synthetic-bucket', objectId: 'synthetic-object' },
    url: '/v2/storages/buckets/synthetic-bucket/objects/synthetic-object',
    query: { bucketName: 'synthetic-bucket', objectId: 'synthetic-object' },
  },
  {
    name: 'bucket',
    method: FServiceAPI.Storage.bucketDetails,
    params: { bucketName: 'synthetic-bucket' },
    url: '/v2/storages/buckets/synthetic-bucket',
    query: undefined,
  },
  {
    name: 'sha1 resource lookup',
    method: FServiceAPI.Resource.getResourceBySha1,
    params: { fileSha1: sha1, projection: 'resourceId,userId' },
    url: `/v2/resources/files/${sha1}`,
    query: { projection: 'resourceId,userId' },
  },
  {
    name: 'resource type file rules',
    method: FServiceAPI.Resource.getResourceTypeInfoByCode,
    params: { code: 'RT001' },
    url: '/v2/resources/types/getInfoByCode',
    query: { code: 'RT001' },
  },
  {
    name: 'attribute definition name lookup',
    method: FServiceAPI.Resource.getAttrsInfoByKey,
    params: { key: 'fileSize' },
    url: '/v2/resources/attrs/getInfoByKey',
    query: { key: 'fileSize' },
  },
];

// Reflect keeps the initial red runnable against the previous one-argument SDK declaration.
function read(item: (typeof cases)[number], controls?: ReadControls): Promise<unknown> {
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

describe('storage source SDK read transport controls', () => {
  let savedAdapter: typeof FUtil.Axios.defaults.adapter;
  beforeEach(() => {
    // Never consult host token, headers, or environment when inspecting actual SDK requests.
    FUtil.configurePlatform({ getEnv: () => 'test', getAuthorization: () => undefined, getHeaders: () => ({}) });
    savedAdapter = FUtil.Axios.defaults.adapter;
  });
  afterEach(() => {
    FUtil.Axios.defaults.adapter = savedAdapter;
  });

  it.each(cases)('$name forwards only timeout/signal and preserves business routing and query', async (item) => {
    const controller = new AbortController();
    const observations: unknown[] = [];
    const queries: unknown[] = [];
    let originalSignal = false;
    let bodyPresent = false;
    FUtil.Axios.defaults.adapter = async (config) => {
      observations.push({
        timeout: config.timeout,
        signalPresent: Boolean(config.signal),
        url: config.url,
        method: config.method,
      });
      queries.push(config.params);
      originalSignal = config.signal === controller.signal;
      bodyPresent ||= config.data !== undefined;
      return { status: 200, statusText: 'OK', headers: {}, config, data: { ret: 0, data: [] } };
    };
    const controls = {
      timeout: 30_000,
      signal: controller.signal,
      url: 'http://forbidden.invalid',
      method: 'DELETE',
      params: { overwritten: true },
      data: { overwritten: true },
    };
    await read(item, controls);
    expect(observations).toEqual([{ timeout: 30_000, signalPresent: true, url: item.url, method: 'get' }]);
    expect(originalSignal).toBe(true);
    expect(bodyPresent).toBe(false);
    expect(queries).toEqual([item.query]);
    observations.length = 0;
    await read(item);
    expect(observations).toEqual([{ timeout: 0, signalPresent: false, url: item.url, method: 'get' }]);
  });

  it.each(cases)('$name aborts a real hanging loopback HTTP request and releases its socket', async (item) => {
    const controller = new AbortController();
    let received!: () => void;
    let closed!: () => void;
    const receivedPromise = new Promise<void>((resolve) => {
      received = resolve;
    });
    const closedPromise = new Promise<void>((resolve) => {
      closed = resolve;
    });
    const paths: string[] = [];
    const server = createServer((request) => {
      paths.push(new URL(request.url ?? '/', 'http://127.0.0.1').pathname);
      request.socket.once('close', closed);
      received();
      // Intentionally never send headers or body: cancellation must close the real socket.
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
      const settled = read(item, { timeout: 30_000, signal: controller.signal }).then(
        () => 'RESOLVED',
        (error: unknown) =>
          error instanceof Error && 'code' in error && error.code === 'ERR_CANCELED' ? 'CANCELED' : 'OTHER_ERROR',
      );
      expect(await bounded(receivedPromise)).not.toBe('DEADLINE');
      expect(paths).toEqual([item.url]);
      controller.abort();
      expect(await bounded(settled)).toBe('CANCELED');
      expect(await bounded(closedPromise)).not.toBe('DEADLINE');
    } finally {
      controller.abort();
      if (interceptor !== undefined) FUtil.Axios.interceptors.request.eject(interceptor);
      releaseNetwork?.();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

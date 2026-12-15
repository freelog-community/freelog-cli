import { afterEach, expect, it } from 'vitest';
import { FServiceAPI, FUtil } from '../../src/platform/api';
import { applyCliEnv, resetEnvForTests } from '../../src/domain/env';

const previous = FUtil.Axios.defaults.adapter;
afterEach(() => {
  FUtil.Axios.defaults.adapter = previous;
  resetEnvForTests();
});

it('forwards create timeout and abort signal into the actual SDK transport without changing the body', async () => {
  applyCliEnv({ flag: 'test' });
  const controller = new AbortController();
  let received: { timeout?: number; signal?: unknown; data?: unknown } | undefined;
  FUtil.Axios.defaults.adapter = async (config) => {
    received = { timeout: config.timeout, signal: config.signal, data: JSON.parse(config.data) };
    return {
      config,
      status: 200,
      statusText: 'OK',
      headers: {},
      data: { ret: 0, errCode: 0, data: { presentableId: 'id', nodeId: 12 } },
    };
  };
  const body = { nodeId: 12, resourceId: 'source', version: '1.0.0', presentableName: 'demo' };
  await FServiceAPI.Exhibit.createPresentable(body, { timeout: 15000, signal: controller.signal });
  // The transport composes the caller's cancellation with its own deadline.
  expect(received).toEqual({ timeout: 15000, signal: expect.any(AbortSignal), data: body });
});

it('整体授权GET沿真实SDK传递节点、authType=3与期限，不改写为个人授权接口', async () => {
  applyCliEnv({ flag: 'test' });
  const controller = new AbortController();
  let received: unknown;
  FUtil.Axios.defaults.adapter = async (config) => {
    received = {
      method: config.method,
      url: config.url,
      params: config.params,
      timeout: config.timeout,
      signal: config.signal,
    };
    return { config, status: 200, statusText: 'OK', headers: {}, data: { ret: 0, errCode: 0, data: [] } };
  };
  await FServiceAPI.Exhibit.batchAuth(
    { nodeId: 12, authType: 3, presentableIds: 'exhibit' },
    {
      timeout: 30_000,
      signal: controller.signal,
    },
  );
  expect(received).toEqual({
    method: 'get',
    url: '/v2/auths/presentables/nodes/12/batchAuth/result',
    params: { authType: 3, presentableIds: 'exhibit' },
    timeout: 30_000,
    signal: expect.any(AbortSignal),
  });
});

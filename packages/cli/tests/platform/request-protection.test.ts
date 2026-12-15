import { Agent } from 'node:https';
import { expect, it, vi } from 'vitest';
import { withNodeRequestProtection } from '@freelog-cli/tools-lib2/node';
import { ApiResponseError, FServiceAPI, FUtil, rawServiceAPI } from '../../src/platform/api';

it('preserves a shorter timeout and stops an adapter that ignores abort', async () => {
  vi.useFakeTimers();
  const originalAdapter = FUtil.Axios.defaults.adapter;
  try {
    let received: Parameters<typeof FUtil.Request>[0] | undefined;
    let finishLate: () => void = () => undefined;
    FUtil.Axios.defaults.adapter = (config) => {
      received = config;
      return new Promise((resolve) => {
        finishLate = () =>
          resolve({ config, status: 200, statusText: 'OK', headers: {}, data: { ret: 0, errCode: 0 } });
      });
    };
    const result = withNodeRequestProtection(() => FUtil.Request({ method: 'GET', url: '/test-timeout', timeout: 50 }));
    const failed = expect(result).rejects.toMatchObject({ code: 'ETIMEDOUT' });
    await vi.advanceTimersByTimeAsync(0);
    expect(received?.timeout).toBe(50);
    await vi.advanceTimersByTimeAsync(49);
    expect(received?.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await failed;
    expect(received?.signal?.aborted).toBe(true);
    finishLate();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    FUtil.Axios.defaults.adapter = originalAdapter;
    vi.useRealTimers();
  }
});

it('honors caller cancellation and never destroys an agent it did not create', async () => {
  const agent = new Agent();
  const destroy = vi.spyOn(agent, 'destroy');
  const caller = new AbortController();
  const originalAdapter = FUtil.Axios.defaults.adapter;
  let startDispatch: () => void = () => undefined;
  const dispatched = new Promise<void>((resolve) => {
    startDispatch = resolve;
  });
  const dispatch = vi.fn((config: Parameters<typeof FUtil.Request>[0]) => {
    expect(config.httpsAgent).toBe(agent);
    startDispatch();
    return new Promise<never>(() => undefined);
  });
  FUtil.Axios.defaults.adapter = dispatch;
  try {
    const pending = withNodeRequestProtection(() =>
      FUtil.Request({ method: 'GET', url: '/test-cancel', httpsAgent: agent, signal: caller.signal }),
    );
    const failure = expect(pending).rejects.toMatchObject({ code: 'ERR_CANCELED' });
    await dispatched;
    caller.abort();
    await failure;
    expect(dispatch.mock.calls[0]?.[0].signal?.aborted).toBe(true);
    expect(destroy).not.toHaveBeenCalled();
    await expect(
      withNodeRequestProtection(() => FUtil.Request({ method: 'GET', url: '/test-cancel', signal: caller.signal })),
    ).rejects.toMatchObject({ code: 'ERR_CANCELED' });
    expect(dispatch).toHaveBeenCalledTimes(1);
  } finally {
    FUtil.Axios.defaults.adapter = originalAdapter;
    destroy.mockRestore();
    agent.destroy();
  }
});

it('enables only main SDK calls and keeps raw auth, multipart cancel tuples and SSE on their own lifecycles', async () => {
  const originalAdapter = FUtil.Axios.defaults.adapter;
  const seen: Parameters<typeof FUtil.Request>[0][] = [];
  const caller = new AbortController();
  const data = { ret: 0, errCode: 0, data: { nodeId: 12 } };
  FUtil.Axios.defaults.adapter = async (config) => {
    seen.push(config);
    return { config, status: 200, statusText: 'OK', headers: {}, data };
  };
  try {
    await expect(FServiceAPI.Node.details({ nodeId: 12 }, { timeout: 12_000, signal: caller.signal })).resolves.toBe(
      data,
    );
    await expect(rawServiceAPI.Node.details({ nodeId: 12 }, { timeout: 12_000, signal: caller.signal })).resolves.toBe(
      data,
    );
    const upload = FServiceAPI.Storage.uploadFile({ file: new Blob(['x']) }, undefined, true);
    if (!Array.isArray(upload)) throw new Error('Upload must return its synchronous cancel tuple.');
    expect(typeof upload[1]).toBe('function');
    await upload[0];
    await FServiceAPI.Storage.filesListInfoSse({ resourceTypeCode: 'RT005001' } as never);

    expect(seen[0]).toMatchObject({ timeout: 12_000, httpsAgent: expect.any(Agent) });
    expect(seen[0]?.signal).not.toBe(caller.signal);
    expect(seen[1]?.signal).toBe(caller.signal);
    expect(seen[1]?.httpsAgent).toBeUndefined();
    expect(seen[2]?.data).toBeInstanceOf(FormData);
    expect(seen[2]?.cancelToken).toBeDefined();
    expect(seen[2]?.signal).toBeUndefined();
    expect(seen[3]).toMatchObject({ timeout: 120_000, responseType: 'stream' });
    expect(seen[3]?.httpsAgent).toBeUndefined();
  } finally {
    FUtil.Axios.defaults.adapter = originalAdapter;
  }
});

it('keeps a trusted platform rejection and an adapter failure intact', async () => {
  const originalAdapter = FUtil.Axios.defaults.adapter;
  const failure = new Error('synthetic adapter failure');
  FUtil.Axios.defaults.adapter = async (config) => {
    if (config.url?.endsWith('/13')) throw failure;
    return {
      config,
      status: 200,
      statusText: 'OK',
      headers: {},
      data: { ret: 4, errCode: 9, msg: '当前操作受限', data: null },
    };
  };
  try {
    await expect(FServiceAPI.Node.details({ nodeId: 12 })).rejects.toBeInstanceOf(ApiResponseError);
    await expect(FServiceAPI.Node.details({ nodeId: 13 })).rejects.toBe(failure);
  } finally {
    FUtil.Axios.defaults.adapter = originalAdapter;
  }
});

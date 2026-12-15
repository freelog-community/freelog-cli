import { Agent } from 'node:https';
import { createRequire } from 'node:module';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { waitAnalyze } from '../../src/domain/artifacts/analyze';
import { applyCliEnv, resetEnvForTests } from '../../src/domain/env';
import { FUtil, withNodeStreamRequest } from '../../src/platform/api';

const { AxiosError } = createRequire(new URL('../../../tools-lib/package.json', import.meta.url))('axios');
const originalAdapter = FUtil.Axios.defaults.adapter;

beforeEach(() => {
  applyCliEnv({ flag: 'test' });
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  FUtil.Axios.defaults.adapter = originalAdapter;
  resetEnvForTests();
});

it('取消未建连请求，并给出属性解析建连错误', async () => {
  let received: Parameters<typeof FUtil.Request>[0] | undefined;
  FUtil.Axios.defaults.adapter = (config) => {
    received = config;
    return new Promise(() => undefined);
  };

  const result = expect(waitAnalyze('sha', 'RT005001', {})).rejects.toMatchObject({
    code: 'FILE_ANALYZE_CONNECT_FAILED',
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(received).toMatchObject({ timeout: 120_000, responseType: 'stream', httpsAgent: expect.any(Agent) });
  expect(received?.signal?.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(30_000);
  await result;
  expect(received?.signal?.aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

it('已建连的流超过建连期限仍可读取终态，完成后才释放请求', async () => {
  const stream = new PassThrough();
  let signal: Parameters<typeof FUtil.Request>[0]['signal'];
  FUtil.Axios.defaults.adapter = async (config) => {
    signal = config.signal;
    return { config, status: 200, statusText: 'OK', headers: {}, data: stream };
  };

  const result = waitAnalyze('sha', 'RT005001', {});
  const finished = expect(result).resolves.toMatchObject({ sha1: 'sha', metaAnalyzeStatus: 2 });
  await vi.advanceTimersByTimeAsync(30_001);
  expect(signal?.aborted).toBe(false);
  expect(stream.destroyed).toBe(false);
  stream.write('data: {"sha1":"sha","metaAnalyzeStatus":2}\n\n');
  await finished;
  expect(signal?.aborted).toBe(true);
  expect(stream.destroyed).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

it('超时之后才到达的流直接释放，不进入读取', async () => {
  const stream = new PassThrough();
  let finishOpen: (value: PassThrough) => void = () => undefined;
  const opening = new Promise<PassThrough>((resolve) => {
    finishOpen = resolve;
  });
  const consume = vi.fn(async () => undefined);

  const result = expect(withNodeStreamRequest(() => opening, consume)).rejects.toMatchObject({ code: 'ETIMEDOUT' });
  await vi.advanceTimersByTimeAsync(30_000);
  await result;
  finishOpen(stream);
  await vi.advanceTimersByTimeAsync(0);
  expect(consume).not.toHaveBeenCalled();
  expect(stream.destroyed).toBe(true);
});

it('HTTP 拒绝时关闭随错误返回的流，保留 HTTP 错误分类', async () => {
  const stream = new PassThrough();
  FUtil.Axios.defaults.adapter = async (config) => {
    throw new AxiosError('synthetic', 'ERR_BAD_RESPONSE', config, undefined, {
      config,
      status: 503,
      statusText: 'Service Unavailable',
      headers: {},
      data: stream,
    });
  };

  await expect(waitAnalyze('sha', 'RT005001', {})).rejects.toMatchObject({ code: 'PLATFORM_SERVICE_ERROR' });
  expect(stream.destroyed).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

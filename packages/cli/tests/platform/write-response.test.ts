import { describe, expect, it, vi } from 'vitest';
import { ApiResponseError } from '../../src/platform/api';
import { CliError } from '../../src/core/errors';
import { verifiedWriteRequest } from '../../src/platform/writeResponse';

describe('写入成功信封与明确拒绝的原来源边界', () => {
  it('仅发送原对象一次，成功数据保留引用；不在这里裁决业务读回', async () => {
    const body = { nodeId: 12, nodeTitle: 'SYNTHETIC_TITLE' };
    const data = { receiptId: 'SYNTHETIC_RECEIPT' };
    const api = vi.fn(async () => ({ ret: 0, errCode: 0, data }));
    expect(await verifiedWriteRequest(api, body)).toBe(data);
    expect(api).toHaveBeenCalledExactlyOnceWith(body);
    expect(await verifiedWriteRequest(async () => ({ ret: 0, errCode: 0, data: undefined }), {})).toBeUndefined();
  });

  it.each([
    { ret: 1, errCode: 0, data: { untouched: true } },
    { ret: 0, errCode: 701, data: null },
    { ret: -1, errCode: -2 },
  ])('正常返回的整数失败信封保留SDK拒绝证明 %#', async (raw) => {
    let caught: unknown;
    try {
      await verifiedWriteRequest(async () => raw, {});
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ApiResponseError);
    const failure = caught as ApiResponseError;
    expect(failure.message).toBe('平台明确拒绝展品写入');
    expect(failure.result).toBe(raw);
    expect(failure.errCode).toBe(raw.errCode);
    expect(failure.rejection).toEqual({ ret: raw.ret, errCode: raw.errCode });
  });

  it.each([
    null,
    [],
    { ret: 0, errCode: 0 },
    { ret: '0', errCode: 0, data: {} },
    { ret: 0, errCode: '0', data: {} },
    { ret: 0.5, errCode: 0, data: {} },
  ])('坏信封既不是可信成功，也不制造明确拒绝来源 %#', async (raw) => {
    await expect(verifiedWriteRequest(async () => raw, {})).rejects.toMatchObject({
      code: 'EXHIBIT_WRITE_UNKNOWN',
      message: '展品写入未返回可信成功结果',
    });
  });

  it('API已抛出的异常原样传递；同名数字字段不能伪造成SDK拒绝', async () => {
    const arbitrary = Object.assign(new Error('SYNTHETIC_TRANSPORT'), { ret: 1, errCode: 901 });
    const api = vi.fn(async () => {
      throw arbitrary;
    });
    await expect(verifiedWriteRequest(api, {})).rejects.toBe(arbitrary);
    expect(api).toHaveBeenCalledOnce();
    expect(arbitrary).not.toBeInstanceOf(ApiResponseError);
    const controlled = new CliError('已有业务错误', 'CONTROLLED');
    await expect(
      verifiedWriteRequest(async () => {
        throw controlled;
      }, {}),
    ).rejects.toBe(controlled);
    const rejection = new ApiResponseError('SDK已拒绝', { ret: 0, errCode: 902 }, 902);
    await expect(
      verifiedWriteRequest(async () => {
        throw rejection;
      }, {}),
    ).rejects.toBe(rejection);
  });
});

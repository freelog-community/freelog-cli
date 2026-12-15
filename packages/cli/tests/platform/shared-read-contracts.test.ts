import { describe, expect, it, vi } from 'vitest';
import { CliError } from '../../src/core/errors';
import { object, request, responseData } from '../../src/platform/response';
import { pageData } from '../../src/platform/pagination';
import { pageNumber } from '../../src/core/pagination';

describe('跨业务严格响应与50条分页的既有契约', () => {
  it('只接受非数组对象；成功数据保留原引用，不代替业务行校验', () => {
    for (const value of [null, [], 'data', 0]) expect(object(value)).toBe(false);
    const data = { owner: 'SYNTHETIC_OWNER', extension: ['preserved'] };
    expect(responseData({ ret: 0, errCode: 0, data }, 'CALLER_INVALID')).toBe(data);
    // 旧边界区分缺少data键和明确提供undefined；业务层仍须验证结果的具体形状。
    expect(responseData({ ret: 0, errCode: 0, data: undefined }, 'CALLER_INVALID')).toBeUndefined();
  });

  it.each([
    { ret: '0', errCode: 0, data: {} },
    { ret: 0, errCode: '0', data: {} },
    { ret: 1, errCode: 0, data: {} },
    { ret: 0, errCode: 1, data: {} },
    { ret: 0, errCode: 0 },
    { data: {} },
  ])('坏信封保留调用者错误码，不被其中data救成成功 %#', (value) => {
    expect(() => responseData(value, 'CALLER_INVALID')).toThrowError(
      expect.objectContaining({ code: 'CALLER_INVALID', message: '平台没有返回可信的成功结果' }),
    );
  });

  it('读取恰发送原参数一次，受控错误保留、未知异常不泄露原文', async () => {
    const params = { skip: 50, limit: 50 };
    const data = { totalItem: 0, dataList: [] };
    const read = vi.fn(async () => ({ ret: 0, errCode: 0, data }));
    expect(await request(read, params, 'READ_INVALID')).toBe(data);
    expect(read).toHaveBeenCalledExactlyOnceWith(params);
    const controlled = new CliError('业务已拒绝', 'CONTROLLED');
    await expect(
      request(
        async () => {
          throw controlled;
        },
        {},
        'READ_INVALID',
      ),
    ).rejects.toBe(controlled);
    await expect(
      request(
        async () => {
          throw new Error('SYNTHETIC_PRIVATE_TRANSPORT');
        },
        {},
        'READ_INVALID',
      ),
    ).rejects.toMatchObject({ code: 'READ_INVALID', message: '平台请求失败，未继续操作' });
  });

  it('页码保留默认和完整十进制字符串，拒绝截断或超出安全分页算术', () => {
    expect(pageNumber()).toBe(1);
    expect(pageNumber('2')).toBe(2);
    expect(pageNumber(2)).toBe(2);
    for (const value of [0, -1, 1.5, '01', '2suffix', '1e2', Infinity, Number.MAX_SAFE_INTEGER]) {
      expect(() => pageNumber(value)).toThrowError(expect.objectContaining({ code: 'NODE_PAGE_INVALID' }));
    }
  });

  it('完整页与末页不复制行，空首页成立；不足/重复总量形状不得当作空页', () => {
    const rows = Array.from({ length: 50 }, (_, index) => ({ sourceId: `source-${index}` }));
    expect(pageData({ dataList: rows, totalItem: 51 }, 1, 'PAGE_INVALID')).toEqual({ rows, total: 51 });
    expect(pageData({ dataList: rows, totalItem: 51 }, 1, 'PAGE_INVALID').rows).toBe(rows);
    const last = [{ sourceId: 'source-50' }];
    expect(pageData({ dataList: last, totalItem: 51 }, 2, 'PAGE_INVALID')).toEqual({ rows: last, total: 51 });
    expect(pageData({ dataList: [], totalItem: 0 }, 1, 'PAGE_INVALID')).toEqual({ rows: [], total: 0 });
    for (const raw of [
      { dataList: rows.slice(1), totalItem: 51 },
      { dataList: [], totalItem: '0' },
      { dataList: [], totalItem: -1 },
      { totalItem: 0 },
    ])
      expect(() => pageData(raw, 1, 'PAGE_INVALID')).toThrowError(expect.objectContaining({ code: 'PAGE_INVALID' }));
    expect(() => pageData({ dataList: [], totalItem: 50 }, 2, 'PAGE_INVALID')).toThrowError(
      expect.objectContaining({ code: 'NODE_PAGE_INVALID', message: '页码超出当前列表范围' }),
    );
  });
});

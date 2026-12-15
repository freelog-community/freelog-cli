import { describe, expect, it } from 'vitest';
import { unwrapData } from '../../src/platform/unwrap';

describe('共享对象响应：业务码成功且只消费data', () => {
  it.each(['ret', 'errCode', 'errcode'])('%s失败/畸形不能以合法data或顶层字段证明成功', (field) => {
    for (const status of [1, '0', null, undefined, false]) {
      expect(() => unwrapData({ [field]: status, resourceId: 'top', data: { resourceId: 'nested' } })).toThrow(
        expect.objectContaining({ code: 'PLATFORM_RESPONSE_INVALID' }),
      );
    }
  });
  it.each(['ret', 'errCode', 'errcode'])('%s=0但缺data不能退回顶层', (field) => {
    expect(() => unwrapData({ [field]: 0, resourceId: 'top' })).toThrow(
      expect.objectContaining({ code: 'PLATFORM_RESPONSE_INVALID' }),
    );
  });
  it.each([null, undefined, 0, false, '', [], ['nested']])('data=%j不回退顶层身份', (data) => {
    expect(
      unwrapData({ ret: 0, errCode: 0, resourceId: 'top', userId: 7, url: 'https://example.invalid/top', data }),
    ).toEqual({});
  });
  it('成功信封的data原样保留，不修改字段', () => {
    const data = { resourceId: 'nested', latestVersion: '', defaultValue: false };
    expect(unwrapData({ ret: 0, errCode: 0, data })).toBe(data);
  });
  it('裸DTO不能代替平台成功信封', () => {
    expect(() => unwrapData({ resourceId: 'nested', latestVersion: '', defaultValue: false })).toThrow(
      expect.objectContaining({ code: 'PLATFORM_RESPONSE_INVALID' }),
    );
  });
  it.each([null, undefined, false, 1, 'raw', []])('非对象根响应%j安全拒绝', (result) => {
    expect(() => unwrapData(result)).toThrow(expect.objectContaining({ code: 'PLATFORM_RESPONSE_INVALID' }));
  });
});

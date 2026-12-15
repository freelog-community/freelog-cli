import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { normalizeCliError, reportCliError } from '../../src/core/errors';
import { ApiResponseError } from '../../src/platform/api';

const { AxiosError } = createRequire(new URL('../../../tools-lib/package.json', import.meta.url))('axios');
const envelope = (msg: string) =>
  new ApiResponseError('not a public diagnostic', { ret: 0, errCode: 2, msg, data: null }, 2);

describe('平台错误的统一安全出口（ERR02/03）', () => {
  it('明确业务拒绝直接说明平台原因，不要求枚举该业务', () => {
    const error = normalizeCliError(envelope('当前账号未绑定手机号或邮箱，请使用账号密码登录'));
    expect(error.toJSON()).toEqual({
      code: 'PLATFORM_REQUEST_REJECTED',
      message: '当前账号未绑定手机号或邮箱，请使用账号密码登录',
    });
    const out: string[] = [],
      err: string[] = [];
    expect(
      reportCliError(envelope('该资源当前不允许修改'), ['--json'], {
        writeOut: (x) => {
          out.push(x);
        },
        writeErr: (x) => {
          err.push(x);
        },
      }),
    ).toBe(5);
    expect(out).toEqual([
      '{"code":"PLATFORM_REQUEST_REJECTED","message":"该资源当前不允许修改","category":"rejected","outcome":"error"}\n',
    ]);
    expect(err).toEqual([]);
  });

  it.each([
    [401, 'PLATFORM_UNAUTHORIZED'],
    [403, 'PLATFORM_FORBIDDEN'],
    [404, 'PLATFORM_HTTP_NOT_FOUND'],
    [429, 'PLATFORM_RATE_LIMITED'],
    [500, 'PLATFORM_SERVICE_ERROR'],
  ])('HTTP %i保留稳定分类，不打印HTTP诊断或把普通404说成资源不存在', (status, code) => {
    const error = new AxiosError(
      'SYNTHETIC_PRIVATE_MESSAGE',
      'ERR_BAD_RESPONSE',
      { headers: { Authorization: 'SYNTHETIC_PRIVATE_TOKEN' } },
      {},
      { status, data: { msg: '后端原始堆栈SYNTHETIC_PRIVATE_RESPONSE' }, headers: {}, statusText: 'private' },
    );
    const result = normalizeCliError(error).toJSON();
    expect(result.code).toBe(code);
    expect(JSON.stringify(result)).not.toMatch(/SYNTHETIC_PRIVATE|资源不存在/);
  });

  it.each([
    '密码：秘密值',
    '请用https://private.example处理',
    '业务错误\nAuthorization: SECRET',
    '令牌 token=abcdef',
    '<script>资源</script>',
    '错误 abcdef0123456789abcdef0123456789',
    'plain backend stack',
  ])('危险msg或堆栈不直接回显 %#', (msg) => {
    const result = normalizeCliError(envelope(msg)).toJSON();
    expect(result).toEqual({ code: 'PLATFORM_REQUEST_REJECTED', message: '平台明确拒绝本次请求，请检查操作条件' });
  });

  it('隐藏联系方式但保留后端拒绝原因，正常英文业务原因也不被吞掉', () => {
    expect(normalizeCliError(envelope('账户13800138000被拒绝')).toJSON()).toEqual({
      code: 'PLATFORM_REQUEST_REJECTED',
      message: '账户[手机号]被拒绝',
    });
    expect(normalizeCliError(envelope('Invalid password')).toJSON()).toEqual({
      code: 'PLATFORM_REQUEST_REJECTED',
      message: 'Invalid password',
    });
  });

  it('普通异常和伪造平台字段不成为后端原因', () => {
    for (const e of [
      new Error('私有诊断'),
      { name: 'ApiResponseError', ret: 1, errCode: 2, message: '私有诊断', response: { status: 404 } },
    ]) {
      expect(normalizeCliError(e).code).toBe('CLI_UNEXPECTED_ERROR');
      expect(normalizeCliError(e).message).not.toContain('私有诊断');
    }
  });

  it.each([
    'token abc123 已过期',
    'password abc123 rejected',
    'token expired; password abc123 rejected',
    'Password is abc123',
    'password must abc123',
    'token invalid.abc123 rejected',
    'password format.xyz rejected',
  ])('QF02：携值后带说明或前一正常短语不能绕过公开出口 %#', (msg) => {
    const out: string[] = [];
    expect(reportCliError(envelope(msg), ['--json'], { writeOut: (text) => out.push(text), writeErr: () => {} })).toBe(
      5,
    );
    expect(JSON.parse(out.join(''))).toEqual({
      code: 'PLATFORM_REQUEST_REJECTED',
      message: '平台明确拒绝本次请求，请检查操作条件',
      category: 'rejected',
      outcome: 'error',
    });
  });

  it.each([
    'Password is incorrect',
    'Invalid password format',
    'token expired',
    'The password must contain at least 8 characters',
    'Password is incorrect. Please try again',
  ])('QF02：完整正常业务短语仍保留：%s', (msg) => {
    expect(normalizeCliError(envelope(msg)).toJSON()).toEqual({ code: 'PLATFORM_REQUEST_REJECTED', message: msg });
  });
});

import { createRequire } from 'node:module';
import { expect, it } from 'vitest';
import { apiFailureDetails } from '@freelog-cli/tools-lib2/node';
import { ApiResponseError } from '../../src/platform/api';
import { platformErrorDescription } from '../../src/core/platformError';
import { readPlatformResult } from '../../src/platform/readRequest';
import { responseData, request } from '../../src/platform/response';
const { AxiosError } = createRequire(new URL('../../../tools-lib/package.json', import.meta.url))('axios');

it('SDK投影只提供HTTP状态，不传出认证头、响应正文或整个异常', () => {
  const error = new AxiosError(
    '私有原文',
    'ERR_BAD_RESPONSE',
    { headers: { Authorization: 'PRIVATE' } },
    { secret: 'PRIVATE' },
    { status: 404, data: { secret: 'PRIVATE' } },
  );
  expect(apiFailureDetails(error)).toEqual({ kind: 'http', status: 404 });
  expect(apiFailureDetails(new Error('私有原文'))).toBeUndefined();
});

it('明确登录失效的业务拒绝按认证分类，普通拒绝及模糊HTTP仍保持原类别', () => {
  expect(platformErrorDescription(new ApiResponseError('PRIVATE', { ret: 0, errCode: 30, msg: 'PRIVATE' }))).toEqual({
    code: 'PLATFORM_UNAUTHORIZED',
    message: '登录状态无效或已过期，请重新登录',
  });
  expect(platformErrorDescription(new ApiResponseError('PRIVATE', { ret: 0, errCode: 9 }))?.code).toBe(
    'PLATFORM_REQUEST_REJECTED',
  );
  const forbidden = new AxiosError('PRIVATE', 'ERR_BAD_RESPONSE', {}, {}, { status: 403 });
  expect(platformErrorDescription(forbidden)?.code).toBe('PLATFORM_FORBIDDEN');
});

it('明确拒绝保留数值证明及候选msg；成功或不完整码不产生拒绝事实', () => {
  expect(
    apiFailureDetails(
      new ApiResponseError('非业务原文', { ret: 0, errCode: 7, msg: '资源禁止修改', headers: 'PRIVATE' }),
    ),
  ).toEqual({ kind: 'rejected', ret: 0, errCode: 7, message: '资源禁止修改' });
  expect(
    apiFailureDetails(new ApiResponseError('非业务原文', { ret: 0, errCode: 0, msg: '不应展示' })),
  ).toBeUndefined();
  expect(apiFailureDetails(new ApiResponseError('非业务原文', { errCode: 7, msg: '不应展示' }))).toBeUndefined();
});

it('候选msg的getter不会被SDK投影执行', () => {
  const body = { ret: 0, errCode: 9 };
  Object.defineProperty(body, 'msg', {
    get: () => {
      throw new Error('不应读取getter');
    },
  });
  expect(apiFailureDetails(new ApiResponseError('fallback', body))).toEqual({ kind: 'rejected', ret: 0, errCode: 9 });
});

it('只读上下文的网络异常及未知故障，不被说成一笔已发送写入未知', async () => {
  for (const error of [new AxiosError('PRIVATE', 'ETIMEDOUT'), new Error('PRIVATE')]) {
    await expect(
      readPlatformResult(async () => {
        throw error;
      }, {}),
    ).rejects.toMatchObject({ code: 'PLATFORM_READ_FAILED' });
  }
});

it('资源请求HTTP404保持请求错误分类', async () => {
  const api = async () => {
    throw new AxiosError('PRIVATE', 'ERR_BAD_REQUEST', {}, {}, { status: 404 });
  };
  await expect(readPlatformResult(api, {})).rejects.toMatchObject({ code: 'PLATFORM_HTTP_NOT_FOUND' });
});

it('共用读取包装器保留SDK业务拒绝消息，严格失败信封不以data冒充成功', async () => {
  await expect(
    request(
      async () => {
        throw new ApiResponseError('not public', { ret: 1, errCode: 9, msg: '该操作不被允许' });
      },
      {},
      'READ_BAD',
    ),
  ).rejects.toMatchObject({ code: 'PLATFORM_REQUEST_REJECTED', message: '该操作不被允许' });
  expect(() => responseData({ ret: 1, errCode: 9, data: { resourceId: 'valid-looking' } }, 'READ_BAD')).toThrow(
    expect.objectContaining({ code: 'READ_BAD' }),
  );
  expect(() => responseData({ ret: 1, errCode: 9, msg: '资源已被禁止访问', data: null }, 'READ_BAD')).toThrow(
    expect.objectContaining({ code: 'READ_BAD', message: '资源已被禁止访问' }),
  );
});

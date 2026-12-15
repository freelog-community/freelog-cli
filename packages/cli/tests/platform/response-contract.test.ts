/** UE01/02：先拒绝失败信封，再选择平台原因；不把HTTP提示升级为写入拒绝证明。 */
import { createRequire } from 'node:module';
import { expect, it } from 'vitest';
import { ApiResponseError, classifyApiResponse } from '../../src/platform/api';
import {
  platformErrorDescription,
  platformRejectionDescription,
  safePlatformMessage,
} from '../../src/core/platformError';
import { responseData } from '../../src/platform/response';
import { unwrapFirst } from '../../src/platform/unwrap';
import { readPlatformResult } from '../../src/platform/readRequest';
const { AxiosError } = createRequire(new URL('../../../tools-lib/package.json', import.meta.url))('axios');

it.each([
  [{ ret: 0, errCode: 0, data: [] }, { kind: 'success' }],
  [{ ret: 0, errcode: 0, data: [] }, { kind: 'success' }],
  [{ ret: 0, errCode: 0 }, { kind: 'success' }],
  [
    { ret: 0, errcode: 2, data: null },
    { kind: 'rejected', ret: 0, errCode: 2 },
  ],
  [
    { ret: 4, errCode: 0, data: [] },
    { kind: 'rejected', ret: 4, errCode: 0 },
  ],
  [{ ret: 0, errCode: 0, errcode: 2, data: [] }, { kind: 'invalid' }],
  [{ ret: 0, errCode: 0, errcode: undefined, data: [] }, { kind: 'invalid' }],
  [{ ret: '0', errCode: 0, data: [] }, { kind: 'invalid' }],
  [{ errCode: 0, data: [] }, { kind: 'invalid' }],
])('信封规范化保持数值与别名契约 %#', (raw, expected) => {
  expect(classifyApiResponse(raw)).toEqual(expected);
});

it('小写业务码拒绝保留同一SDK异常类型和规范数值证明；冲突不能生成证明', () => {
  const error = new ApiResponseError('private', { ret: 0, errcode: 2, msg: '资源不可修改' });
  expect(error.rejection).toEqual({ ret: 0, errCode: 2 });
  expect(new ApiResponseError('private', { ret: 0, errCode: 2, errcode: 0 }).rejection).toBeUndefined();
});

it('失败查重信封不能被unwrapFirst解释成文件已存在', () => {
  expect(() => unwrapFirst({ ret: 4, errCode: 0, msg: '无权查询文件', data: { isExisting: true } })).toThrow(
    expect.objectContaining({ message: '无权查询文件' }),
  );
});

it('成功信封允许已支持的业务码别名，失败原因不被data掩盖', () => {
  expect(responseData({ ret: 0, errcode: 0, data: [] }, 'READ')).toEqual([]);
  expect(() => responseData({ ret: 0, errCode: 0, errcode: 2, data: [] }, 'READ')).toThrow();
  expect(() => responseData({ ret: 0, errCode: 0 }, 'READ')).toThrow();
});

it('HTTP失败保留安全平台原因但不是明确写入拒绝证明', () => {
  const error = new AxiosError(
    'private',
    'ERR_BAD_REQUEST',
    {},
    {},
    { status: 403, data: { ret: 0, errCode: 2, msg: '当前资源已冻结' } },
  );
  expect(platformErrorDescription(error)).toEqual({ code: 'PLATFORM_FORBIDDEN', message: '当前资源已冻结' });
  expect(platformRejectionDescription(error)).toBeUndefined();
});

it('HTTP404保留请求错误码及安全说明，不推断资源不存在', async () => {
  await expect(
    readPlatformResult(async () => {
      throw new AxiosError(
        'private',
        'ERR_BAD_REQUEST',
        {},
        {},
        { status: 404, data: { msg: '资源已被删除，请确认ID' } },
      );
    }, {}),
  ).rejects.toMatchObject({ code: 'PLATFORM_HTTP_NOT_FOUND', message: '资源已被删除，请确认ID' });
});

it.each([
  '账号密码不正确，请重新输入',
  'Insufficient storage quota',
  '文件大小不能超过10000000字节',
  'Password is incorrect',
  'Invalid password format',
  'Validation error: resource name already exists',
  'token expired',
])('保留正常后端原因：%s', (message) => {
  expect(safePlatformMessage(message)).toBe(message);
});

it('同一安全选择器保留业务原因并遮蔽登录名，真实秘密命中则固定回退', () => {
  expect(safePlatformMessage('账号alice暂时不可用', { redact: ['alice'] })).toBe('账号[登录名]暂时不可用');
  expect(safePlatformMessage('当前凭据SYNTHETIC_PASSWORD无效', { secrets: ['SYNTHETIC_PASSWORD'] })).toBeUndefined();
});

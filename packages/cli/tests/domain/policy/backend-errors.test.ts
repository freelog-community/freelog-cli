/** UE03/04：平台失败不能变成模板成功或写入未知；危险原文不能借领域错误绕过过滤。 */
import { describe, expect, it, vi } from 'vitest';
import { ApiResponseError } from '../../../src/platform/api';
import {
  compilePolicyTemplate,
  parsePolicyTemplateCatalog,
  type PolicyTemplate,
} from '../../../src/domain/policy/template';
import { appendPolicy } from '../../../src/domain/policy/mutation';
import { CliError } from '../../../src/core/errors';
import { createRequire } from 'node:module';
const { AxiosError } = createRequire(new URL('../../../../tools-lib/package.json', import.meta.url))('axios');

const template: PolicyTemplate = {
  id: 'synthetic',
  name: '测试',
  report: '永久授权',
  compileType: 'normal',
  requiresSettlement: false,
  fields: [],
  fingerprint: 'synthetic',
};
const ok = (data: unknown) => ({ ret: 0, errCode: 0, data });
const rejected = (msg: string) => ({ ret: 0, errCode: 2, msg, data: null });

describe('模板失败信封与错误原因', () => {
  it('失败目录不能成为空模板列表，保留后端原因', () => {
    expect(() => parsePolicyTemplateCatalog({ ...rejected('模板服务暂不可用'), data: [] }, 'normal')).toThrow(
      '模板服务暂不可用',
    );
  });
  it.each([
    { ret: 0, errCode: 2 },
    { ret: 4, errCode: 0 },
  ])('编译失败不得消费残留正文或继续翻译 %j', async (markers) => {
    const translate = vi.fn(async () => ok('不应调用'));
    await expect(
      compilePolicyTemplate({
        template,
        params: [],
        requireEveryParam: true,
        reCompile: async () => ({ ...markers, msg: '参数金额不符合要求', data: { policyTextNew: 'stale' } }),
        translate,
      }),
    ).rejects.toMatchObject({
      code: 'POLICY_TEMPLATE_COMPILE_FAILED',
      message: '策略模板编译失败：参数金额不符合要求',
    });
    expect(translate).not.toHaveBeenCalled();
  });
  it('翻译失败不得消费残留译文，保留平台说明', async () => {
    await expect(
      compilePolicyTemplate({
        template,
        params: [],
        requireEveryParam: true,
        reCompile: async () => ok({ policyTextNew: 'compiled' }),
        translate: async () => ({ ...rejected('当前策略暂时无法翻译'), data: '旧译文' }),
      }),
    ).rejects.toMatchObject({
      code: 'POLICY_TEMPLATE_TRANSLATION_FAILED',
      message: '策略模板翻译失败：当前策略暂时无法翻译',
    });
  });
  it('SDK编译错误中的换行认证诊断不直接拼入公开提示', async () => {
    await expect(
      compilePolicyTemplate({
        template,
        params: [],
        requireEveryParam: true,
        reCompile: async () => {
          throw new ApiResponseError('private', rejected('编译失败\nAuthorization: SYNTHETIC_SECRET'), 2);
        },
        translate: async () => ok('不应调用'),
      }),
    ).rejects.toMatchObject({ code: 'POLICY_TEMPLATE_COMPILE_FAILED', message: '策略模板编译失败：平台请求失败' });
  });
});

describe('新增策略的拒绝与未知', () => {
  it.each(['资源', '合集'] as const)('QF03：%s创建后读取失败保原因、UNKNOWN及一次写入', async (subject) => {
    const update = vi.fn(async () => ok({}));
    const read = vi.fn(async () => {
      throw new CliError('策略目录暂不可读', 'PLATFORM_FORBIDDEN');
    });
    await expect(
      appendPolicy({ subject, resourceId: 'a'.repeat(24), policyName: '测试', policyText: 'compiled', update, read }),
    ).rejects.toMatchObject({
      code: 'POLICY_CREATE_RESULT_UNKNOWN',
      message: expect.stringContaining('策略目录暂不可读'),
    });
    expect(update).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledOnce();
  });

  it('QF03：创建后原始异常不成为公开原因', async () => {
    await expect(
      appendPolicy({
        subject: '资源',
        resourceId: 'a'.repeat(24),
        policyName: '测试',
        policyText: 'compiled',
        update: async () => ok({}),
        read: async () => {
          throw new Error('SYNTHETIC_PRIVATE_DIAGNOSTIC');
        },
      }),
    ).rejects.toMatchObject({
      code: 'POLICY_CREATE_RESULT_UNKNOWN',
      message: expect.not.stringContaining('SYNTHETIC_PRIVATE'),
    });
  });
  it.each(['资源', '合集'] as const)('%s明确拒绝保留原因，零读回且不重试', async (subject) => {
    const update = vi.fn(async () => {
      throw new ApiResponseError('private', rejected('请先添加结算方式'), 2);
    });
    const read = vi.fn(async () => []);
    await expect(
      appendPolicy({ subject, resourceId: 'a'.repeat(24), policyName: '测试', policyText: 'compiled', update, read }),
    ).rejects.toMatchObject({ code: 'POLICY_CREATE_REJECTED', message: `${subject}策略创建失败：请先添加结算方式` });
    expect(update).toHaveBeenCalledTimes(1);
    expect(read).not.toHaveBeenCalled();
  });
  it('未确认写入仍未知，不用同名策略推断成功', async () => {
    const read = vi.fn(async () => [{ policyId: 'old', policyName: '测试', status: 1 }]);
    await expect(
      appendPolicy({
        subject: '资源',
        resourceId: 'a'.repeat(24),
        policyName: '测试',
        policyText: 'compiled',
        update: async () => {
          throw new Error('private transport');
        },
        read,
      }),
    ).rejects.toMatchObject({ code: 'POLICY_CREATE_RESULT_UNKNOWN' });
    expect(read).not.toHaveBeenCalled();
  });
  it('HTTP携带安全原因但没有业务拒绝证明：保留原因和未知结果，不重发', async () => {
    const read = vi.fn(async () => []);
    const update = vi.fn(async () => {
      throw new AxiosError(
        'private',
        'ERR_BAD_RESPONSE',
        {},
        {},
        { status: 503, data: { msg: '服务繁忙，请稍后查询' } },
      );
    });
    await expect(
      appendPolicy({
        subject: '资源',
        resourceId: 'a'.repeat(24),
        policyName: '测试',
        policyText: 'compiled',
        update,
        read,
      }),
    ).rejects.toMatchObject({
      code: 'POLICY_CREATE_RESULT_UNKNOWN',
      message:
        '资源策略创建结果未知。平台返回：服务繁忙，请稍后查询。请先用 policy list 核对线上策略，确认后再决定是否重试',
    });
    expect(update).toHaveBeenCalledTimes(1);
    expect(read).not.toHaveBeenCalled();
  });
});

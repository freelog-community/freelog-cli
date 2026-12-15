import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { assertPolicySettlement } from '../../../src/domain/policy/settlement';

const ok = (data: unknown) => ({ ret: 0, errCode: 0, data });

beforeEach(() => applyCliEnv({ flag: 'test' }));
afterEach(() => resetEnvForTests());

describe('收费策略结算资格：开户资格与提现条件分别处理', () => {
  it.each([0, 2, 3, 4])('个人status=%s已有结算账户，提现条件不阻止新增策略', async (status) => {
    const withdrawStatus = vi.fn(async () => ok({ status }));
    await expect(
      assertPolicySettlement({ required: true, ownerId: 7, accountType: 1, withdrawStatus }),
    ).resolves.toBeUndefined();
    expect(withdrawStatus).toHaveBeenCalledExactlyOnceWith({ ownerId: 7, accountType: 1 });
  });

  it.each([0, 2, 3, 4])('节点status=%s使用节点账户，不误查所有者个人账户', async (status) => {
    const withdrawStatus = vi.fn(async () => ok({ status }));
    await expect(
      assertPolicySettlement({ required: true, ownerId: 12, accountType: 2, withdrawStatus }),
    ).resolves.toBeUndefined();
    expect(withdrawStatus).toHaveBeenCalledExactlyOnceWith({ ownerId: 12, accountType: 2 });
  });

  it.each([
    {
      env: 'test',
      accountType: 1,
      ownerId: 7,
      code: 'POLICY_SETTLEMENT_REQUIRED',
      url: 'https://console.testfreelog.com/settlementCreator',
    },
    {
      env: 'test',
      accountType: 2,
      ownerId: 12,
      code: 'EXHIBIT_SETTLEMENT_REQUIRED',
      url: 'https://console.testfreelog.com/settlementCreator?nodeID=12',
    },
    {
      env: 'dev',
      accountType: 1,
      ownerId: 7,
      code: 'POLICY_SETTLEMENT_REQUIRED',
      url: 'https://console.devfreelog.com/settlementCreator',
    },
    {
      env: 'dev',
      accountType: 2,
      ownerId: 12,
      code: 'EXHIBIT_SETTLEMENT_REQUIRED',
      url: 'https://console.devfreelog.com/settlementCreator?nodeID=12',
    },
  ] as const)('$env账户类型$accountType缺少结算信息时指向本方准确网页', async (sample) => {
    applyCliEnv({ flag: sample.env });
    const withdrawStatus = vi.fn(async () => ok({ status: 1 }));
    await expect(
      assertPolicySettlement({
        required: true,
        ownerId: sample.ownerId,
        accountType: sample.accountType,
        withdrawStatus,
      }),
    ).rejects.toMatchObject({ code: sample.code, message: expect.stringContaining(sample.url) });
    expect(withdrawStatus).toHaveBeenCalledExactlyOnceWith({
      ownerId: sample.ownerId,
      accountType: sample.accountType,
    });
  });

  it.each([undefined, null, '0', '2', true, false, 1.5, -1, 5, Number.NaN, Number.POSITIVE_INFINITY, {}, []])(
    '不可信status=%j不得因“不等于1”放行',
    async (status) => {
      const withdrawStatus = vi.fn(async () => ok({ status }));
      await expect(
        assertPolicySettlement({ required: true, ownerId: 7, accountType: 1, withdrawStatus }),
      ).rejects.toMatchObject({ code: 'POLICY_SETTLEMENT_INVALID' });
      expect(withdrawStatus).toHaveBeenCalledOnce();
    },
  );

  it.each([
    { ret: 1, errCode: 0, data: { status: 0 } },
    { ret: 0, errCode: 9, data: { status: 0 } },
    { ret: '0', errCode: 0, data: { status: 0 } },
    { ret: 0, errCode: '0', data: { status: 0 } },
    { data: { status: 0 } },
    { ret: 0, data: { status: 0 } },
    { ret: 0, errCode: 0, data: null },
    { ret: 0, errCode: 0, data: [] },
    { ret: 0, errCode: 0, data: {} },
    null,
    [],
  ])('失败或残缺信封%j不借data中的允许状态放行', async (response) => {
    const withdrawStatus = vi.fn(async () => response);
    await expect(
      assertPolicySettlement({ required: true, ownerId: 7, accountType: 1, withdrawStatus }),
    ).rejects.toMatchObject({ code: 'POLICY_SETTLEMENT_INVALID' });
  });

  it('节点不可信响应沿节点错误命名，不误报缺少结算账户', async () => {
    await expect(
      assertPolicySettlement({
        required: true,
        ownerId: 12,
        accountType: 2,
        withdrawStatus: async () => ok({ status: '1' }),
      }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_SETTLEMENT_INVALID' });
  });

  it('查询失败受控返回，不泄漏底层认证或网络异常，也不自动重试', async () => {
    const withdrawStatus = vi.fn(async () => {
      throw new Error('private-transport-marker');
    });
    await expect(
      assertPolicySettlement({ required: true, ownerId: 7, accountType: 1, withdrawStatus }),
    ).rejects.toMatchObject({
      code: 'POLICY_SETTLEMENT_INVALID',
      message: expect.not.stringContaining('private-transport-marker'),
    });
    expect(withdrawStatus).toHaveBeenCalledOnce();
  });

  it('免费策略不请求结算接口，结算接口不可用也不妨碍免费策略', async () => {
    const withdrawStatus = vi.fn(async () => {
      throw new Error('must not query free policy');
    });
    await expect(
      assertPolicySettlement({ required: false, ownerId: 7, accountType: 1, withdrawStatus }),
    ).resolves.toBeUndefined();
    expect(withdrawStatus).not.toHaveBeenCalled();
  });
});

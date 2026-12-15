import { describe, expect, it, vi } from 'vitest';
import { applyExhibitTemplate, exhibitTemplates } from '../../../src/domain/exhibit/policy';
import { headlessPrompts } from '../../../src/core/headlessInteraction';
import { listRemoteOperations } from '../../../src/local/remoteOperations';
import { useDomainWorkspace, loginDomainWorkspace } from '../../helpers/domain-workspace';

vi.mock('../../../src/platform/api', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../src/platform/api')>();
  return {
    ...original,
    FServiceAPI: {
      ...original.FServiceAPI,
      Resource: { ...original.FServiceAPI.Resource },
      Storage: { ...original.FServiceAPI.Storage },
    },
  };
});

const ok = (data: unknown) => ({ ret: 0, errCode: 0, data });
const paidText = '\nFOR PUBLIC\r\nInitial:\n\tEvent.Transaction.Pay(0.1, 1) -> Auth\nAuth Permit:\n  terminate\n';
const freeText = 'FOR PUBLIC\nInitial Full:\n  terminate';
const kinds = [
  { label: '普通展品', subjectType: 1, typeCode: 'RT005001' },
  { label: '主题', subjectType: 1, typeCode: 'RT001' },
  { label: '来源合集展品', subjectType: 4, typeCode: 'RT004007' },
  { label: '节点自建合集', subjectType: 5, typeCode: 'RT031' },
] as const;

describe('展品收费策略使用所属节点的结算资格', () => {
  let cwd: string;
  let homeDir: string;
  useDomainWorkspace((workspace) => {
    cwd = workspace.cwd;
    homeDir = workspace.homeDir;
  });

  async function fixture(
    options: {
      subjectType?: 1 | 4 | 5;
      typeCode?: string;
      status?: unknown;
      templateText?: string;
      omitTemplateText?: boolean;
      compiledText?: string;
    } = {},
  ) {
    await loginDomainWorkspace(cwd, homeDir);
    let status: unknown = options.status ?? 2;
    let added = false;
    const compiledText = options.compiledText ?? paidText;
    const fact = () => ({
      presentableId: 'exhibit-settlement',
      nodeId: 12,
      presentableName: 'settlement-exhibit',
      presentableTitle: '结算策略展品',
      version: '1.0.0',
      subjectType: options.subjectType ?? 1,
      onlineStatus: 0,
      autoUpdateStatus: 0,
      policies: added
        ? [{ policyId: 'new-paid-policy', policyName: '收费策略', policyText: compiledText, status: 1 }]
        : [],
      resourceInfo: {
        resourceId: options.subjectType === 5 ? '' : 'source',
        resourceTypeCode: options.typeCode ?? 'RT005001',
      },
    });
    const updatePresentable = vi.fn(async () => {
      added = true;
      return ok({});
    });
    const apis = {
      nodeDetails: vi.fn(async () => ok({ nodeId: 12, ownerUserId: 7, status: 1 })),
      presentableDetails: vi.fn(async () => ok(fact())),
      templates: vi.fn(async () =>
        ok([
          {
            _id: 'settlement-template',
            title: '收费模板',
            compileType: options.subjectType === 4 || options.subjectType === 5 ? 'collection' : 'normal',
            ...(options.omitTemplateText ? {} : { policyText: options.templateText ?? paidText }),
            policyReport: '支付0.1元后取得授权',
            policyReportUiTemplate: [],
          },
        ]),
      ),
      reCompile: vi.fn(async () => ok({ policyTextNew: compiledText })),
      translate: vi.fn(async () => ok('支付0.1元后取得授权')),
      withdrawStatus: vi.fn(async () => ok({ status })),
      updatePresentable,
    };
    const input = { cwd, homeDir, yes: true, apis };
    const catalog = await exhibitTemplates({ ...input, exhibitId: 'exhibit-settlement' });
    const apply = (confirm?: () => Promise<string>) =>
      applyExhibitTemplate({
        ...input,
        ...(confirm ? { prompts: { ...headlessPrompts, confirmWrite: confirm } } : {}),
        exhibitId: 'exhibit-settlement',
        templateId: 'settlement-template',
        name: '收费策略',
        params: [],
        expectedFingerprint: catalog.templates[0]!.fingerprint,
      });
    return {
      apis,
      apply,
      catalog,
      scope: { env: 'test' as const, userId: 7, homeDir },
      setStatus: (next: unknown) => {
        status = next;
      },
    };
  }

  it.each(kinds)('$label未开户时查nodeId账户2，零写入且不留下发送日志', async (kind) => {
    const f = await fixture({ ...kind, status: 1 });
    expect(f.catalog.templates).toHaveLength(1);
    expect(f.apis.withdrawStatus).not.toHaveBeenCalled();
    await expect(f.apply()).rejects.toMatchObject({
      code: 'EXHIBIT_SETTLEMENT_REQUIRED',
      message: expect.stringContaining('https://console.testfreelog.com/settlementCreator?nodeID=12'),
    });
    expect(f.apis.withdrawStatus).toHaveBeenCalledExactlyOnceWith({ ownerId: 12, accountType: 2 });
    expect(f.apis.reCompile).not.toHaveBeenCalled();
    expect(f.apis.updatePresentable).not.toHaveBeenCalled();
    expect(listRemoteOperations(f.scope)).toEqual([]);
  });

  it.each(['contract.TransactionEvent', 'Event.Transaction.Pay(0.1, 1)', 'Event.Transaction.PayForRank(0.1, 1)'])(
    'Console支付事件%s不能漏过节点结算门禁',
    async (templateText) => {
      const f = await fixture({ status: 1, templateText });
      await expect(f.apply()).rejects.toMatchObject({ code: 'EXHIBIT_SETTLEMENT_REQUIRED' });
      expect(f.apis.updatePresentable).not.toHaveBeenCalled();
      expect(listRemoteOperations(f.scope)).toEqual([]);
    },
  );

  it('模板未提供正文，编译后才发现支付事件时仍拒绝且零写入', async () => {
    const f = await fixture({ status: 1, omitTemplateText: true });
    await expect(f.apply()).rejects.toMatchObject({ code: 'EXHIBIT_SETTLEMENT_REQUIRED' });
    expect(f.apis.reCompile).toHaveBeenCalledOnce();
    expect(f.apis.withdrawStatus).toHaveBeenCalledExactlyOnceWith({ ownerId: 12, accountType: 2 });
    expect(f.apis.updatePresentable).not.toHaveBeenCalled();
    expect(listRemoteOperations(f.scope)).toEqual([]);
  });

  it('确认等待期间资格由允许变成未开户，在武装操作日志前拒绝', async () => {
    const f = await fixture({ status: 2 });
    const confirmWrite = vi.fn(async () => {
      expect(f.apis.withdrawStatus).toHaveBeenCalledExactlyOnceWith({ ownerId: 12, accountType: 2 });
      expect(listRemoteOperations(f.scope)).toEqual([]);
      f.setStatus(1);
      return '已确认';
    });
    await expect(f.apply(confirmWrite)).rejects.toMatchObject({ code: 'EXHIBIT_SETTLEMENT_REQUIRED' });
    expect(confirmWrite).toHaveBeenCalledOnce();
    expect(f.apis.withdrawStatus).toHaveBeenCalledTimes(2);
    expect(f.apis.updatePresentable).not.toHaveBeenCalled();
    expect(listRemoteOperations(f.scope)).toEqual([]);
  });

  it('已有结算资格时按原文写入并读回，不做个人结算查询或留假未知', async () => {
    const f = await fixture({ subjectType: 5, typeCode: 'RT031', status: 4 });
    await expect(f.apply()).resolves.toMatchObject({
      exhibitId: 'exhibit-settlement',
      policyId: 'new-paid-policy',
      status: 1,
    });
    expect(f.apis.withdrawStatus).toHaveBeenCalledTimes(2);
    for (const call of f.apis.withdrawStatus.mock.calls) expect(call).toEqual([{ ownerId: 12, accountType: 2 }]);
    expect(f.apis.updatePresentable).toHaveBeenCalledExactlyOnceWith({
      presentableId: 'exhibit-settlement',
      addPolicies: [{ policyName: '收费策略', policyText: paidText, status: 1 }],
    });
    expect(listRemoteOperations(f.scope)).toEqual([]);
  });

  it('只有模板标识收费时，编译结果不含标识也不能丢弃最终门禁', async () => {
    const f = await fixture({ status: 2, compiledText: freeText });
    const confirmWrite = vi.fn(async () => {
      f.setStatus(1);
      return '已确认';
    });
    await expect(f.apply(confirmWrite)).rejects.toMatchObject({ code: 'EXHIBIT_SETTLEMENT_REQUIRED' });
    expect(f.apis.withdrawStatus).toHaveBeenCalledTimes(2);
    expect(f.apis.updatePresentable).not.toHaveBeenCalled();
    expect(listRemoteOperations(f.scope)).toEqual([]);
  });

  it('免费策略不因模板标题或译文谈及付款而访问结算接口', async () => {
    const f = await fixture({ status: 1, templateText: freeText, compiledText: freeText });
    await expect(f.apply()).resolves.toMatchObject({ policyId: 'new-paid-policy', status: 1 });
    expect(f.apis.withdrawStatus).not.toHaveBeenCalled();
    expect(listRemoteOperations(f.scope)).toEqual([]);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { applyPolicy, getPolicyTemplates, preparePolicyTemplate } from '../../../src/domain/policy/resourcePolicy';
import {
  applyCollectionPolicy,
  getCollectionPolicyTemplateCatalog,
  prepareCollectionPolicyTemplate,
} from '../../../src/domain/collection/policy';
import { createIdentity } from '../../../src/local/identity';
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
const paidText = 'FOR PUBLIC\nInitial:\n  Event.Transaction.Pay(0.1, 1) -> Authorized\nAuthorized Permit:\n  terminate';
const freeText = 'FOR PUBLIC\nInitial Full:\n  terminate';

describe.each(['resource', 'collection'] as const)('%s收费策略必须先设置作者结算信息', (subject) => {
  let cwd: string;
  let homeDir: string;
  useDomainWorkspace((workspace) => {
    cwd = workspace.cwd;
    homeDir = workspace.homeDir;
  });

  async function fixture(status: unknown, options: { templateText?: string; compiledText?: string } = {}) {
    await loginDomainWorkspace(cwd, homeDir);
    const resourceId = subject === 'resource' ? 'a'.repeat(24) : 'b'.repeat(24);
    if (subject === 'resource')
      createIdentity(cwd, {
        subject: 'resource',
        name: 'settlement',
        typeCode: 'RT005001',
        filePath: 'cover.png',
        resourceId,
        env: 'test',
      });
    let added = false;
    const update = vi.fn(async () => {
      added = true;
      return ok({});
    });
    const apis = {
      info: async () =>
        ok({
          resourceId,
          resourceName: 'alice/settlement',
          resourceTypeCode: 'RT005001',
          subjectType: subject === 'resource' ? 1 : 4,
          userId: 7,
          status: 4,
          baseUpcastResources: [],
          policies: added
            ? [{ policyId: 'created-policy', policyName: '收费策略', policyText: paidText, status: 1 }]
            : [],
        }),
      policyTemplates: async () =>
        ok([
          {
            _id: 'paid-template',
            title: '收费模板',
            compileType: subject === 'resource' ? 'normal' : 'collection',
            policyText: options.templateText ?? paidText,
            policyReport: '支付0.1元获得授权',
            policyReportUiTemplate: [],
          },
        ]),
      policyReCompile: vi.fn(async () => ok({ policyTextNew: options.compiledText ?? paidText })),
      policyTranslation: vi.fn(async () => ok('支付0.1元获得授权')),
      withdrawStatus: vi.fn(async () => ok({ status })),
      update,
    };
    const common = { cwd, homeDir, apis };
    const collectionInput = { ...common, selector: `id:${resourceId}` };
    const templates =
      subject === 'resource'
        ? await getPolicyTemplates(common)
        : (await getCollectionPolicyTemplateCatalog(collectionInput)).templates;
    const prepareInput = {
      templateId: 'paid-template',
      policyName: '收费策略',
      expectedFingerprint: templates[0]!.fingerprint,
      params: [],
      requireEveryParam: true,
    };
    return {
      apis,
      prepare: () =>
        subject === 'resource'
          ? preparePolicyTemplate({ ...common, ...prepareInput })
          : prepareCollectionPolicyTemplate({ ...collectionInput, ...prepareInput }),
      apply: (text = paidText, requiresSettlement?: boolean) =>
        subject === 'resource'
          ? applyPolicy({ ...common, policyName: '收费策略', policyText: text, requiresSettlement })
          : applyCollectionPolicy({ ...collectionInput, policyName: '收费策略', policyText: text, requiresSettlement }),
    };
  }

  it('已知收费模板未开户时不编译、不写策略，并给个人结算入口', async () => {
    const test = await fixture(1);
    expect(test.apis.withdrawStatus).not.toHaveBeenCalled(); // Catalog remains readable.
    await expect(test.prepare()).rejects.toMatchObject({
      code: 'POLICY_SETTLEMENT_REQUIRED',
      message: expect.stringContaining('https://console.testfreelog.com/settlementCreator'),
    });
    expect(test.apis.withdrawStatus).toHaveBeenCalledExactlyOnceWith({ ownerId: 7, accountType: 1 });
    expect(test.apis.policyReCompile).not.toHaveBeenCalled();
    expect(test.apis.update).not.toHaveBeenCalled();
  });

  it('直接调用最终新增也不能绕过结算门禁', async () => {
    const test = await fixture(1);
    await expect(test.apply()).rejects.toMatchObject({ code: 'POLICY_SETTLEMENT_REQUIRED' });
    expect(test.apis.withdrawStatus).toHaveBeenCalledExactlyOnceWith({ ownerId: 7, accountType: 1 });
    expect(test.apis.update).not.toHaveBeenCalled();
  });

  it('模板未识别收费但最终编译有支付事件时仍阻止进入预览', async () => {
    const test = await fixture(1, { templateText: freeText });
    await expect(test.prepare()).rejects.toMatchObject({ code: 'POLICY_SETTLEMENT_REQUIRED' });
    expect(test.apis.policyReCompile).toHaveBeenCalledOnce();
    expect(test.apis.update).not.toHaveBeenCalled();
  });

  it('策略名或说明收费但正文免费时不查询结算，也不增加免费策略门禁', async () => {
    const test = await fixture(1, { templateText: freeText, compiledText: freeText });
    const prepared = await test.prepare();
    expect(prepared.requiresSettlement).toBe(false);
    await test.apply(prepared.policyText);
    expect(test.apis.withdrawStatus).not.toHaveBeenCalled();
    expect(test.apis.update).toHaveBeenCalledOnce();
  });

  it('模板收费标记在编译正文无标记时仍保留，最终开户状态变化不能绕过', async () => {
    const test = await fixture(2, { compiledText: freeText });
    const prepared = await test.prepare();
    expect(prepared.requiresSettlement).toBe(true);
    test.apis.withdrawStatus.mockResolvedValueOnce(ok({ status: 1 }));
    await expect(test.apply(prepared.policyText, prepared.requiresSettlement)).rejects.toMatchObject({
      code: 'POLICY_SETTLEMENT_REQUIRED',
    });
    expect(test.apis.withdrawStatus).toHaveBeenCalledTimes(2);
    expect(test.apis.update).not.toHaveBeenCalled();
  });
});

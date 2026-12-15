import { describe, expect, it, vi } from 'vitest';
import {
  applyPolicy,
  getPolicyTemplateInfo,
  getPolicyTemplates,
  preparePolicyTemplate,
} from '../../../src/domain/policy/resourcePolicy';
import { createIdentity } from '../../../src/local/identity';
import { useDomainWorkspace, loginDomainWorkspace as login } from '../../helpers/domain-workspace';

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

describe('单资源参数化策略流程', () => {
  let cwd: string;
  let homeDir: string;
  useDomainWorkspace((workspace) => {
    cwd = workspace.cwd;
    homeDir = workspace.homeDir;
  });

  it('策略模板请求暂不传 resourceTypeCodes4Resource，保留平台返回的全部模板', async () => {
    await login(cwd, homeDir);
    createIdentity(cwd, {
      subject: 'resource',
      name: 'policy-template',
      typeCode: 'RT005001',
      filePath: 'cover.png',
      resourceId: 'res_policy_templates',
      env: 'test',
    });
    const requests: Record<string, unknown>[] = [];
    const templates = await getPolicyTemplates({
      cwd,
      homeDir,
      apis: {
        info: async () => ({
          ret: 0,
          errCode: 0,
          data: {
            baseUpcastResources: [],
            resourceId: 'res_policy_templates',
            resourceTypeCode: 'RT005001',
            subjectType: 1,
            userId: 7,
            status: 4,
          },
        }),
        policyTemplates: async (params = {}) => {
          requests.push(params);
          return {
            ret: 0,
            errCode: 0,
            data: [
              {
                _id: 'template-1',
                title: '模板一',
                compileType: 'normal',
                policyText: 'FOR PUBLIC',
                policyReport: '永久授权',
                policyReportUiTemplate: [],
              },
            ],
          };
        },
      },
    });
    expect(requests).toEqual([{}]);
    expect(templates).toMatchObject([{ id: 'template-1', name: '模板一' }]);
  });

  it('FLCLI-79 单资源日期模板可列出、查看，日期通过校验才编译、翻译和追加', async () => {
    await login(cwd, homeDir);
    createIdentity(cwd, {
      subject: 'resource',
      name: 'policy-template-apply',
      typeCode: 'RT005001',
      filePath: 'cover.png',
      resourceId: 'res_policy_template_apply',
      env: 'test',
    });
    const reCompile = vi.fn(async () => ({
      ret: 0,
      errCode: 0,
      data: { policyTextNew: 'FOR PUBLIC\nInitial[active]:\n  terminate' },
    }));
    const policies: Array<{ policyId: string; policyName: string; policyText: string; status: number }> = [];
    const update = vi.fn(async (payload: Record<string, unknown>) => {
      const adding = payload.addPolicies as
        Array<{ policyName: string; policyText: string; status: number }> | undefined;
      if (adding)
        policies.push({
          policyId: 'policy-created',
          ...adding[0]!,
          // 服务端保存后可规范化 DSL；读回不应拿它与编译前原文逐字比较。
          policyText: 'server-canonical-policy-text',
        });
      return { ret: 0, errCode: 0, data: {} };
    });
    const apis = {
      info: async () => ({
        ret: 0,
        errCode: 0,
        data: {
          baseUpcastResources: [],
          resourceId: 'res_policy_template_apply',
          resourceTypeCode: 'RT005001',
          subjectType: 1,
          userId: 7,
          status: 4,
          policies,
        },
      }),
      policyTemplates: async () => ({
        ret: 0,
        errCode: 0,
        data: [
          {
            _id: 'template-compile',
            title: '模板',
            compileType: 'normal',
            policyText: 'FOR PUBLIC',
            policyReport: '免费试用至 ${Initial.Event.Time.Schedule.dateTime}，之后支付 ${price} 元。',
            policyReportUiTemplate: [
              { id: 'Initial.Event.Time.Schedule.dateTime', uiSectionType: 'dateTime' },
              { id: 'price', uiSectionType: 'number', uiSectionDefaultValue: 9.9 },
            ],
          },
        ],
      }),
      policyReCompile: reCompile,
      policyTranslation: vi.fn(async () => ({ ret: 0, errCode: 0, data: '试用后付费' })),
      update,
    };
    const templates = await getPolicyTemplates({ cwd, homeDir, apis });
    expect(templates).toMatchObject([{ id: 'template-compile', compileType: 'normal' }]);
    const { template } = await getPolicyTemplateInfo({ cwd, homeDir, templateId: 'template-compile', apis });
    expect(template.fields).toMatchObject([
      { slot: 1, type: 'datetime', fieldId: 'Initial.Event.Time.Schedule.dateTime' },
      { slot: 2, type: 'number', fieldId: 'price' },
    ]);
    expect(template.fingerprint).toBe(templates[0]!.fingerprint);
    const prepare = (date: string) =>
      preparePolicyTemplate({
        cwd,
        homeDir,
        templateId: 'template-compile',
        expectedFingerprint: templates[0]!.fingerprint,
        params: [
          { slot: 1, value: date },
          { slot: 2, value: '9.9' },
        ],
        requireEveryParam: true,
        apis,
      });
    for (const invalid of ['2026-02-30 00:00', '2026-12-01T09:00', '2026-12-01 24:00', '2026-13-01 09:00']) {
      await expect(prepare(invalid)).rejects.toMatchObject({ code: 'POLICY_TEMPLATE_PARAM_INVALID' });
    }
    expect(reCompile).not.toHaveBeenCalled();
    expect(apis.policyTranslation).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    const prepared = await prepare('2028-02-29 09:00');
    expect(prepared.translation).toBe('试用后付费');
    await applyPolicy({ cwd, homeDir, policyName: '编译后策略', policyText: prepared.policyText, apis });
    expect(reCompile).toHaveBeenCalledWith({
      _id: 'template-compile',
      compileType: 'normal',
      fillArgs: [
        { name: 'Initial.Event.Time.Schedule.dateTime', value: '2028-02-29 09:00' },
        { name: 'price', value: 9.9 },
      ],
    });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        resourceId: 'res_policy_template_apply',
        addPolicies: [
          expect.objectContaining({
            policyName: '编译后策略',
            policyText: encodeURIComponent('FOR PUBLIC\nInitial[active]:\n  terminate'),
          }),
        ],
      }),
    );
  });
});

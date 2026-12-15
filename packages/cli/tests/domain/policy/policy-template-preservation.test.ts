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

const rawText = '\nFOR PUBLIC\r\nInitial[active]:\n\toutput(" https://example.test/%2F  a=b ")\r\n  ';
type StoredPolicy = { policyId: string; policyName: string; policyText: string; status: number };

describe.each(['resource', 'collection'] as const)('F09 %s策略正文保真', (subject) => {
  let cwd: string;
  let homeDir: string;
  useDomainWorkspace((workspace) => {
    cwd = workspace.cwd;
    homeDir = workspace.homeDir;
  });

  async function setup(initial: StoredPolicy[] = []) {
    await loginDomainWorkspace(cwd, homeDir);
    if (subject === 'resource')
      createIdentity(cwd, {
        subject: 'resource',
        name: 'policy-preservation',
        typeCode: 'RT005001',
        filePath: 'cover.png',
        resourceId: 'resource-preservation',
        env: 'test',
      });
    const policies = [...initial];
    const update = vi.fn(async (body: Record<string, unknown>) => {
      const [added] = body.addPolicies as Omit<StoredPolicy, 'policyId'>[];
      policies.push({ ...added!, policyId: 'new-policy', policyText: 'server-canonical-policy-text' });
      return { ret: 0, errCode: 0, data: {} };
    });
    const apis = {
      info: async () => ({
        ret: 0,
        errCode: 0,
        data: {
          resourceId: `${subject}-preservation`,
          resourceName: `alice/${subject}-preservation`,
          resourceTypeCode: 'RT005001',
          subjectType: subject === 'resource' ? 1 : 4,
          userId: 7,
          status: 4,
          baseUpcastResources: [],
          policies,
        },
      }),
      policyTemplates: async () => ({
        ret: 0,
        errCode: 0,
        data: [
          {
            _id: 'template-preservation',
            title: '免费授权',
            compileType: subject === 'resource' ? 'normal' : 'collection',
            policyReport: '永久授权',
            policyReportUiTemplate: [],
          },
        ],
      }),
      policyReCompile: vi.fn(async () => ({ ret: 0, errCode: 0, data: { policyTextNew: rawText } })),
      policyTranslation: vi.fn(async () => ({ ret: 0, errCode: 0, data: '永久授权' })),
      update,
    };
    const common = { cwd, homeDir, apis };
    const collectionInput = { ...common, selector: 'id:collection-preservation' };
    const apply = (policyText: string) =>
      subject === 'resource'
        ? applyPolicy({ ...common, policyName: '保真策略', policyText })
        : applyCollectionPolicy({ ...collectionInput, policyName: '保真策略', policyText });
    const prepare = async () => {
      const template =
        subject === 'resource'
          ? (await getPolicyTemplates(common))[0]!
          : (await getCollectionPolicyTemplateCatalog(collectionInput)).templates[0]!;
      const selection = {
        templateId: template.id,
        expectedFingerprint: template.fingerprint,
        params: [],
        requireEveryParam: true,
      };
      return subject === 'resource'
        ? preparePolicyTemplate({ ...common, ...selection })
        : prepareCollectionPolicyTemplate({ ...collectionInput, ...selection });
    };
    return { apis, update, apply, prepare };
  }

  it('真实模板编译到写入链路保留边界换行、制表、URL和字符串空格，只在DTO边界URI编码', async () => {
    const f = await setup();
    const prepared = await f.prepare();
    await f.apply(prepared.policyText);
    expect(f.update).toHaveBeenCalledExactlyOnceWith({
      resourceId: `${subject}-preservation`,
      addPolicies: [{ policyName: '保真策略', policyText: encodeURIComponent(rawText), status: 1 }],
    });
    expect(prepared.policyText).toBe(rawText);
    expect(f.apis.policyTranslation).toHaveBeenCalledExactlyOnceWith({
      compileType: subject === 'resource' ? 'normal' : 'collection',
      policyText: Buffer.from(
        '\nFOR PUBLIC \nInitial[active]:\n output(" https://example.test/%2F  a=b ") \n  ',
      ).toString('base64'),
    });
  });

  it('绕开模板的直接提交也保持原始正文，不能二次trim', async () => {
    const f = await setup();
    await f.apply(rawText);
    expect(f.update).toHaveBeenCalledExactlyOnceWith({
      resourceId: `${subject}-preservation`,
      addPolicies: [{ policyName: '保真策略', policyText: encodeURIComponent(rawText), status: 1 }],
    });
  });

  it('相同原始正文仍按读DTO解码一次判重，拒绝重复写入', async () => {
    const f = await setup([
      { policyId: 'old', policyName: '旧策略', policyText: encodeURIComponent(rawText), status: 1 },
    ]);
    await expect(f.apply(rawText)).rejects.toMatchObject({
      code: subject === 'resource' ? 'POLICY_TEXT_DUPLICATE' : 'POLICY_DUPLICATE',
    });
    expect(f.update).not.toHaveBeenCalled();
  });

  it('只有空白的正文继续拒绝且不发送请求', async () => {
    const f = await setup();
    await expect(f.apply('\r\n\t  ')).rejects.toMatchObject({ code: 'POLICY_TEXT_REQUIRED' });
    expect(f.update).not.toHaveBeenCalled();
  });
});

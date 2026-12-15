import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { applyExhibitTemplate, exhibitTemplateCatalog, exhibitTemplates } from '../../../src/domain/exhibit/policy';
import { recoverExhibit } from '../../../src/domain/exhibit/manage';
import {
  createRemoteOperation,
  listRemoteOperations,
  markRemoteOperationSending,
} from '../../../src/local/remoteOperations';
import * as remoteOperations from '../../../src/local/remoteOperations';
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
const oldText = 'FOR PUBLIC\r\nInitial[active]:\n\toutput(" https://example.test/%2F  a=b ")';
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const ok = (data: unknown) => ({ ret: 0, errCode: 0, data });
const added = { policyId: 'new-policy', policyName: '保真策略', policyText: rawText, status: 1 };
const fact = (policies: object[], nodeId = 12) => ({
  presentableId: 'exhibit',
  nodeId,
  presentableName: 'game',
  presentableTitle: '展品',
  version: '1.0.0',
  subjectType: 1,
  onlineStatus: 0,
  autoUpdateStatus: 0,
  policies,
  resourceInfo: { resourceId: 'source', resourceTypeCode: 'RT001' },
});

describe('F09展品策略正文与有限旧摘要恢复', () => {
  let cwd: string;
  let homeDir: string;
  useDomainWorkspace((workspace) => {
    cwd = workspace.cwd;
    homeDir = workspace.homeDir;
  });

  async function fixture() {
    await loginDomainWorkspace(cwd, homeDir);
    let current = fact([]);
    const update = vi.fn(async (_body: Record<string, unknown>) => {
      // Independent server sample: the platform returns the compiler's original bytes, not an echo of the request.
      current = fact([added]);
      return ok({});
    });
    const apis = {
      nodeDetails: async () => ok({ nodeId: current.nodeId, ownerUserId: 7, status: 1 }),
      presentableDetails: vi.fn(async () => ok(current)),
      templates: async () =>
        ok([
          {
            _id: 'template',
            title: '免费',
            compileType: 'normal',
            policyReport: '永久免费',
            policyReportUiTemplate: [],
          },
        ]),
      reCompile: vi.fn(async () => ok({ policyTextNew: rawText })),
      translate: vi.fn(async () => ok('永久免费')),
      updatePresentable: update,
    };
    const input = { cwd, homeDir, yes: true, apis };
    const scope = { env: 'test' as const, userId: 7, homeDir };
    const apply = async () => {
      const { templates } = await exhibitTemplates({ ...input, exhibitId: 'exhibit' });
      return applyExhibitTemplate({
        ...input,
        exhibitId: 'exhibit',
        templateId: 'template',
        name: '保真策略',
        params: [],
        expectedFingerprint: templates[0]!.fingerprint,
      });
    };
    const legacy = (
      requestSha256 = sha256(
        JSON.stringify({
          presentableId: 'exhibit',
          addPolicies: [{ policyName: '保真策略', policyText: oldText, status: 1 }],
        }),
      ),
      policyTextComparison?: 'exact',
    ) =>
      markRemoteOperationSending(
        scope,
        createRemoteOperation(scope, {
          kind: 'exhibit-policy',
          targetId: 'exhibit',
          targetType: 2,
          sourceId: '12',
          policyAction: 'add',
          policyIds: [],
          previousIds: ['old-policy'],
          name: '保真策略',
          policyTextSha256: sha256(oldText),
          requestSha256,
          ...(policyTextComparison ? { policyTextComparison } : {}),
        }),
      );
    return {
      input,
      scope,
      apis,
      update,
      apply,
      legacy,
      setCurrent: (next: ReturnType<typeof fact>) => {
        current = next;
      },
    };
  }

  it('FLCLI-79 展品日期模板可列出，应用时保留字段 ID 及策略编译正文', async () => {
    const f = await fixture();
    const fieldId = 'Initial.Event.Time.Schedule.dateTime';
    const apis = {
      ...f.apis,
      templates: async () =>
        ok([
          {
            _id: 'template',
            title: '按日期授权',
            compileType: 'normal',
            policyReport: '授权至 ${Initial.Event.Time.Schedule.dateTime}',
            policyReportUiTemplate: [{ id: fieldId, uiSectionType: 'dateTime' }],
          },
        ]),
    };
    const input = { ...f.input, apis, exhibitId: 'exhibit' };
    const catalog = await exhibitTemplateCatalog(input);
    expect(catalog.templates).toMatchObject([
      {
        id: 'template',
        parameters: [{ slot: 1, type: 'datetime' }],
        fingerprint: expect.stringMatching(/^[a-f\d]{64}$/u),
      },
    ]);
    const send = remoteOperations.markRemoteOperationSending;
    const sending = vi.spyOn(remoteOperations, 'markRemoteOperationSending').mockImplementation((scope, snapshot) => {
      expect(snapshot.operation).toMatchObject({
        state: 'prepared',
        policyTextComparison: 'exact',
        policyTextSha256: sha256(rawText),
      });
      expect(listRemoteOperations(scope)).toEqual([snapshot]);
      expect(f.update).not.toHaveBeenCalled();
      return send(scope, snapshot);
    });
    await expect(
      applyExhibitTemplate({
        ...input,
        templateId: 'template',
        name: '保真策略',
        params: [{ slot: 1, value: '2026-12-02 09:00' }],
        expectedFingerprint: String(catalog.templates[0]!.fingerprint),
      }),
    ).resolves.toMatchObject({ exhibitId: 'exhibit', policyId: 'new-policy', status: 1 });
    expect(apis.reCompile).toHaveBeenCalledExactlyOnceWith({
      _id: 'template',
      compileType: 'normal',
      fillArgs: [{ name: fieldId, value: '2026-12-02 09:00' }],
    });
    expect(sending).toHaveBeenCalledTimes(1);
    expect(f.update).toHaveBeenCalledExactlyOnceWith({
      presentableId: 'exhibit',
      addPolicies: [{ policyName: '保真策略', policyText: rawText, status: 1 }],
    });
    expect(listRemoteOperations(f.scope)).toEqual([]);
  });

  it('完全相同的原始正文在编译后仍阻止重复策略，URL及字符串空白不做转换', async () => {
    const f = await fixture();
    f.setCurrent(fact([{ ...added, policyId: 'old-policy', policyName: '旧策略' }]));
    await expect(f.apply()).rejects.toMatchObject({ code: 'EXHIBIT_POLICY_DUPLICATE' });
    expect(f.update).not.toHaveBeenCalled();
    expect(listRemoteOperations(f.scope)).toEqual([]);
  });

  it('新add响应成功但独立读回多一个边界LF，仍保留exact sending且不放宽为trim相等', async () => {
    const f = await fixture();
    f.update.mockImplementationOnce(async () => {
      f.setCurrent(fact([{ ...added, policyText: `\n${rawText}` }]));
      return ok({});
    });
    await expect(f.apply()).rejects.toMatchObject({
      code: 'EXHIBIT_WRITE_UNKNOWN',
      message: expect.stringContaining('原因：线上读回不符合本次意图'),
    });
    const [record] = listRemoteOperations(f.scope);
    expect(record!.operation).toMatchObject({
      state: 'sending',
      policyTextComparison: 'exact',
      policyTextSha256: sha256(rawText),
    });
    await expect(
      recoverExhibit({ ...f.input, operationId: record!.operation.operationId, apply: true }),
    ).resolves.toMatchObject({ confirmed: false, closed: false });
    expect(listRemoteOperations(f.scope)).toEqual([record]);
    expect(f.update).toHaveBeenCalledTimes(1);
  });

  it('新写入丢失响应时保留exact原文摘要，读回可核验并只清记录', async () => {
    const f = await fixture();
    f.update.mockImplementationOnce(async () => {
      f.setCurrent(fact([added]));
      throw new Error('synthetic lost response');
    });
    await expect(f.apply()).rejects.toMatchObject({ code: 'EXHIBIT_WRITE_UNKNOWN' });
    const [record] = listRemoteOperations(f.scope);
    expect(record!.operation).toMatchObject({
      state: 'sending',
      policyTextComparison: 'exact',
      policyTextSha256: sha256(rawText),
    });
    const recovery = { ...f.input, operationId: record!.operation.operationId };
    await expect(recoverExhibit(recovery)).resolves.toMatchObject({ confirmed: true, closed: false });
    expect(listRemoteOperations(f.scope)).toEqual([record]);
    await expect(recoverExhibit({ ...recovery, apply: true })).resolves.toMatchObject({
      confirmed: true,
      closed: true,
    });
    expect(listRemoteOperations(f.scope)).toEqual([]);
    expect(f.update).toHaveBeenCalledTimes(1);
  });

  it('exact标记禁止把trim相等当成功，即使候选可重构相同请求摘要', async () => {
    const f = await fixture();
    const record = f.legacy(undefined, 'exact');
    f.setCurrent(fact([added]));
    await expect(
      recoverExhibit({ ...f.input, operationId: record.operation.operationId, apply: true }),
    ).resolves.toMatchObject({ confirmed: false, closed: false });
    expect(listRemoteOperations(f.scope)).toEqual([record]);
    expect(f.update).not.toHaveBeenCalled();
  });

  it('旧无模式摘要只在请求摘要及新ID/节点/名称/启用/唯一正文均匹配时恢复，默认只读且apply只清记录', async () => {
    const f = await fixture();
    const record = f.legacy();
    f.setCurrent(fact([added]));
    const recovery = { ...f.input, operationId: record.operation.operationId };
    await expect(recoverExhibit(recovery)).resolves.toMatchObject({ confirmed: true, closed: false });
    expect(listRemoteOperations(f.scope)).toEqual([record]);
    await expect(recoverExhibit({ ...recovery, apply: true })).resolves.toMatchObject({
      confirmed: true,
      closed: true,
    });
    expect(listRemoteOperations(f.scope)).toEqual([]);
    expect(f.update).not.toHaveBeenCalled();
    expect(f.apis.reCompile).not.toHaveBeenCalled();
  });

  it.each([
    ['内部字符串空格变了', [{ ...added, policyText: rawText.replace('%2F  a=b', '%2F a=b') }]],
    ['URL转义变了', [{ ...added, policyText: rawText.replace('%2F', '/') }]],
    ['同名旧ID', [{ ...added, policyId: 'old-policy' }]],
    ['名称不同', [{ ...added, policyName: '不同策略' }]],
    ['未启用', [{ ...added, status: 0 }]],
    ['两个匹配候选', [added, { ...added, policyId: 'another-new-policy' }]],
  ])('旧摘要恢复负控：%s保留原记录且不重发', async (_name, policies) => {
    const f = await fixture();
    const record = f.legacy();
    f.setCurrent(fact(policies));
    await expect(
      recoverExhibit({ ...f.input, operationId: record.operation.operationId, apply: true }),
    ).resolves.toMatchObject({ confirmed: false, closed: false });
    expect(listRemoteOperations(f.scope)).toEqual([record]);
    expect(f.update).not.toHaveBeenCalled();
  });

  it('节点错误时即使正文和请求摘要匹配也保留记录', async () => {
    const f = await fixture();
    const record = f.legacy();
    f.setCurrent(fact([added], 13));
    await expect(
      recoverExhibit({ ...f.input, operationId: record.operation.operationId, apply: true }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_RECOVERY_CONFLICT' });
    expect(listRemoteOperations(f.scope)).toEqual([record]);
    expect(f.update).not.toHaveBeenCalled();
  });

  it('旧摘要命中但请求摘要不符时不扩大兼容范围', async () => {
    const f = await fixture();
    const record = f.legacy('a'.repeat(64));
    f.setCurrent(fact([added]));
    await expect(
      recoverExhibit({ ...f.input, operationId: record.operation.operationId, apply: true }),
    ).resolves.toMatchObject({ confirmed: false, closed: false });
    expect(listRemoteOperations(f.scope)).toEqual([record]);
    expect(f.update).not.toHaveBeenCalled();
  });

  it('旧记录没有显式add动作时不得使用外层空白兼容', async () => {
    const f = await fixture();
    const record = markRemoteOperationSending(
      f.scope,
      // @ts-expect-error 故意保留旧磁盘形状：新写API禁止，但原运行期reader的保守恢复行为仍须回归。
      createRemoteOperation(f.scope, {
        kind: 'exhibit-policy',
        targetId: 'exhibit',
        targetType: 2,
        sourceId: '12',
        policyIds: [],
        previousIds: [],
        name: '保真策略',
        policyTextSha256: sha256(oldText),
        requestSha256: sha256(
          JSON.stringify({
            presentableId: 'exhibit',
            addPolicies: [{ policyName: '保真策略', policyText: oldText, status: 1 }],
          }),
        ),
      }),
    );
    f.setCurrent(fact([added]));
    await expect(
      recoverExhibit({ ...f.input, operationId: record.operation.operationId, apply: true }),
    ).resolves.toMatchObject({ confirmed: false, closed: false });
    expect(listRemoteOperations(f.scope)).toEqual([record]);
    expect(f.update).not.toHaveBeenCalled();
  });
});

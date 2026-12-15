import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { loginAccount } from '../../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { headlessPrompts } from '../../../src/core/headlessInteraction';
import { terminalPrompts } from '../../../src/adapters/terminalInteraction';
import * as tty from '../../../src/core/tty';
import { CliError, reportCliError } from '../../../src/core/errors';
import { addExhibit } from '../../helpers/auth-module';
import { shelfExhibit, setExhibitPolicy, recoverExhibit } from '../../../src/domain/exhibit/manage';
import { applyExhibitTemplate, exhibitTemplateCatalog, exhibitTemplates } from '../../../src/domain/exhibit/policy';
import {
  createRemoteOperation,
  listRemoteOperations,
  remoteOperationsDirectory,
} from '../../../src/local/remoteOperations';
import { listExhibits, type ExhibitApis } from '../../../src/domain/exhibit/access';

let homeDir: string;
const { AxiosError } = createRequire(new URL('../../../../tools-lib/package.json', import.meta.url))('axios');
const templateFingerprint = async (apis: ExhibitApis, id: string) =>
  (await exhibitTemplates({ cwd: homeDir, homeDir, exhibitId: 'exhibit', apis })).templates.find((t) => t.id === id)!
    .fingerprint;
const ok = (data: unknown) => ({ ret: 0, errCode: 0, data });
const source = {
  resourceId: 'source',
  resourceName: 'author/source',
  resourceTitle: 'Source',
  subjectType: 1,
  resourceTypeCode: 'RT006',
  latestVersion: '1.0.0',
  status: 1,
  policies: [{ policyId: 'root-policy', policyName: 'Root', policyText: 'FOR PUBLIC', status: 1 }],
  baseUpcastResources: [],
};
const contract = (resourceId = 'source', policyId = 'root-policy') => ({
  contractId: `contract-${resourceId}`,
  subjectId: resourceId,
  subjectType: 1,
  licenseeId: 12,
  licenseeIdentityType: 2,
  policyId,
  status: 0,
  authStatus: 128,
});
const policy = { policyId: 'consumer-policy', policyName: 'Free', policyText: 'FOR PUBLIC', status: 1 as const };
const fact = (patch: Record<string, unknown> = {}): Record<string, unknown> => ({
  presentableId: 'exhibit',
  nodeId: 12,
  presentableName: 'game',
  presentableTitle: 'Source',
  version: '1.0.0',
  subjectType: 1,
  onlineStatus: 0,
  autoUpdateStatus: 0,
  policies: [],
  resourceInfo: { resourceId: 'source', resourceTypeCode: 'RT006', resourceType: ['图片'] },
  authExcludedItems: [],
  ...patch,
});
function fixture(createdName = 'game') {
  let created: ReturnType<typeof fact> | null = null;
  let contracts: ReturnType<typeof contract>[] = [];
  const post = vi.fn(async (_params: Record<string, unknown>) => {
    created = fact({ presentableName: createdName });
    contracts = [contract()];
    return ok(created);
  });
  const update = vi.fn(async (p: Record<string, unknown>) => {
    if (!created) throw new Error('missing fixture');
    if (Array.isArray(p.addPolicies))
      created = {
        ...created,
        policies: [
          ...(created.policies as object[]),
          ...p.addPolicies.map((row: Record<string, unknown>) => ({ ...row, policyId: 'added-policy' })),
        ],
      };
    if (Array.isArray(p.updatePolicies))
      created = {
        ...created,
        policies: (created.policies as (typeof policy)[]).map((row) => ({
          ...row,
          ...(p.updatePolicies as (typeof policy)[]).find((q) => q.policyId === row.policyId),
        })),
      };
    return ok({});
  });
  const shelf = vi.fn(async (p: Record<string, unknown>) => {
    created = { ...created!, onlineStatus: p.onlineStatus };
    return ok({});
  });
  const apis: ExhibitApis = {
    nodeDetails: async () => ok({ nodeId: 12, ownerUserId: 7, status: 1 }),
    resourceInfo: async () => ok(source),
    resourceVersions: async () => ok([{ resourceId: 'source', version: '1.0.0' }]),
    presentableList: async () => ok(created ? [created] : []),
    presentableDetails: async () => ok(created),
    contracts: async () => ok(contracts),
    typeInfo: async () => ok({ presentableConfig: { versionShowMode: 0 } }),
    createPresentable: post,
    updatePresentable: update,
    shelf,
    batchAuth: async () => ok([{ presentableId: 'exhibit', nodeId: 12, isAuth: true }]),
  };
  return {
    apis,
    post,
    update,
    shelf,
    setCreated: (v: ReturnType<typeof fact> | null) => {
      created = v;
    },
    setContracts: (v: ReturnType<typeof contract>[]) => {
      contracts = v;
    },
  };
}
const input = () => ({
  cwd: homeDir,
  homeDir,
  source: 'source',
  node: 12,
  name: 'game',
  version: '1.0.0',
  yes: true,
  signPolicies: ['source=root-policy'],
});

it('legacy exhibit-create record remains on disk but does not block a new add', async () => {
  const scope = { homeDir, env: 'test' as const, userId: 7 };
  const pending = createRemoteOperation(scope, {
    kind: 'exhibit-create',
    targetType: 2,
    targetId: '12',
    sourceId: 'other-source',
    policyIds: [],
    previousIds: [],
    requestSha256: 'a'.repeat(64),
    name: 'other',
    version: '1.0.0',
    exhibitPlan: {
      presentableTitle: 'Other',
      autoUpdateStatus: 0,
      sources: [{ resourceId: 'other-source', subjectType: 1, policyIds: ['other-policy'], contractIds: [] }],
    },
  });
  const file = path.join(remoteOperationsDirectory(scope), pending.operation.operationId + '.json');
  const before = readFileSync(file);
  const f = fixture();
  await expect(addExhibit({ ...input(), apis: f.apis })).resolves.toMatchObject({ exhibitId: 'exhibit' });
  expect(await recoverExhibit({ ...input(), apis: f.apis })).toEqual({ operations: [] });
  await expect(
    recoverExhibit({ ...input(), apis: f.apis, operationId: pending.operation.operationId, apply: true }),
  ).rejects.toMatchObject({ code: 'EXHIBIT_RECOVERY_NOT_FOUND' });
  expect(readFileSync(file)).toEqual(before);
  expect(listRemoteOperations(scope)).toEqual([pending]);
});

it.each([
  ['all', 2],
  ['online', 1],
  ['offline', 0],
] as const)('列表%s必须显式传平台状态%d', async (status, expected) => {
  const f = fixture();
  const read = vi.fn(async () =>
    ok({ dataList: [fact({ onlineStatus: status === 'offline' ? 0 : 1 })], totalItem: 1 }),
  );
  const result = await listExhibits({ ...input(), status, apis: { ...f.apis, presentableList: read } });
  expect(result.data).toHaveLength(1);
  expect(read).toHaveBeenCalledExactlyOnceWith({
    nodeId: 12,
    skip: 0,
    limit: 50,
    isLoadPolicyInfo: 1,
    onlineStatus: expected,
  });
});

it('列表返回与online筛选矛盾时不能伪造可信分页', async () => {
  const f = fixture();
  await expect(
    listExhibits({
      ...input(),
      status: 'online',
      apis: { ...f.apis, presentableList: async () => ok({ dataList: [fact({ onlineStatus: 0 })], totalItem: 1 }) },
    }),
  ).rejects.toMatchObject({ code: 'EXHIBIT_LIST_INVALID' });
});

it.each([1, 4, 5] as const)('模板按真实展品类型%d筛选，错误类型ID不能编译或写入', async (subjectType) => {
  const f = fixture();
  f.setCreated(fact({ subjectType }));
  const templates = async () =>
    ok(
      ['normal', 'collection'].map((compileType) => ({
        _id: `${compileType}-template`,
        title: `${compileType}免费`,
        compileType,
        policyText: 'code',
        policyReport: '免费授权',
        policyReportUiTemplate: [],
      })),
    );
  const reCompile = vi.fn();
  const apis = { ...f.apis, templates, reCompile };
  const expected = subjectType === 1 ? 'normal' : 'collection';
  expect((await exhibitTemplateCatalog({ ...input(), exhibitId: 'exhibit', apis })).templates).toMatchObject([
    { id: `${expected}-template`, compileType: expected },
  ]);
  expect((await exhibitTemplateCatalog({ ...input(), exhibitId: 'exhibit', apis })).templates).toHaveLength(1);
  await expect(
    applyExhibitTemplate({
      ...input(),
      exhibitId: 'exhibit',
      templateId: `${expected === 'normal' ? 'collection' : 'normal'}-template`,
      expectedFingerprint: 'a'.repeat(64),
      name: '错误模板',
      params: [],
      apis,
    }),
  ).rejects.toMatchObject({ code: 'EXHIBIT_TEMPLATE_NOT_FOUND' });
  expect(reCompile).not.toHaveBeenCalled();
  expect(f.update).not.toHaveBeenCalled();
  expect(listRemoteOperations({ homeDir, env: 'test', userId: 7 })).toEqual([]);
});

beforeEach(async () => {
  homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-exhibit-'));
  applyCliEnv({ flag: 'test' });
  await loginAccount({
    cwd: homeDir,
    homeDir,
    loginName: 'synthetic',
    password: 'synthetic',
    loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'synthetic', token: 'synthetic' } }),
  });
});
afterEach(() => {
  rmSync(homeDir, { force: true, recursive: true });
  resetEnvForTests();
});

describe('节点展品原子创建及签约边界', () => {
  it.each(['title', 'policy'] as const)('QA56: Ctrl+C at %s cancels before any write', async (stage) => {
    const f = fixture();
    const cancelled = Object.assign(new Error('synthetic terminal interruption'), { name: 'ExitPromptError' });
    vi.spyOn(tty, 'isInteractive').mockReturnValue(true);
    const title = vi.spyOn(tty, 'askInput');
    if (stage === 'title') title.mockRejectedValue(cancelled);
    else title.mockResolvedValue('');
    const policies = vi.spyOn(tty, 'selectMany').mockRejectedValue(cancelled);
    const confirm = vi.spyOn(tty, 'confirmQuestion');
    try {
      let failure: unknown;
      await addExhibit({
        ...input(),
        yes: false,
        signPolicies: undefined,
        prompts: terminalPrompts,
        apis: f.apis,
      }).catch((error: unknown) => {
        failure = error;
      });
      const lines: string[] = [];
      expect(reportCliError(failure, ['--json'], { writeOut: (line) => lines.push(line) })).toBe(8);
      expect(JSON.parse(lines.join(''))).toEqual({
        code: 'CANCELLED',
        message: '已取消操作',
        category: 'cancelled',
        outcome: 'cancelled',
      });
      expect(title).toHaveBeenCalledTimes(1);
      expect(policies).toHaveBeenCalledTimes(stage === 'policy' ? 1 : 0);
      expect(confirm).not.toHaveBeenCalled();
      expect(f.post).not.toHaveBeenCalled();
      expect(f.update).not.toHaveBeenCalled();
      expect(f.shelf).not.toHaveBeenCalled();
      expect(listRemoteOperations({ homeDir, env: 'test', userId: 7 })).toEqual([]);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('授权包尚未支持必要上抛时转浏览器，不得用旧签约或漏掉上游创建', async () => {
    const f = fixture();
    f.apis.resourceInfo = async (params) =>
      ok(
        params.resourceIdOrName === 'upstream'
          ? { ...source, resourceId: 'upstream' }
          : { ...source, baseUpcastResources: [{ resourceId: 'upstream' }] },
      );
    await expect(
      addExhibit({ ...input(), signPolicies: ['source=root-policy', 'upstream=root-policy'], apis: f.apis }),
    ).rejects.toMatchObject({ code: 'AUTH_SCENE_BROWSER_REQUIRED' });
    expect(f.post).not.toHaveBeenCalled();
    expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
  });

  it.each([
    ['game__one', 'game_one'],
    ['game @😀 one', 'game_one'],
  ])('标识%s规范化后的精确值用于提交', async (name, expectedName) => {
    const f = fixture(expectedName);
    await expect(addExhibit({ ...input(), name, apis: f.apis })).resolves.toMatchObject({
      exhibitId: 'exhibit',
      reused: false,
    });
    expect(f.post).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ presentableName: expectedName }));
    expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
  });

  it('一次创建带节点签约，不调用个人授权或支付', async () => {
    const f = fixture();
    expect(await addExhibit({ ...input(), apis: f.apis })).toMatchObject({
      exhibitId: 'exhibit',
      reused: false,
      paymentPerformed: false,
    });
    expect(f.post).toHaveBeenCalledExactlyOnceWith({
      nodeId: 12,
      resourceId: 'source',
      version: '1.0.0',
      presentableName: 'game',
      presentableTitle: 'Source',
      autoUpdateStatus: 0,
      batchSignContracts: [{ resourceId: 'source', subjectType: 1, policyIds: ['root-policy'] }],
      authExcludedItems: [],
    });
    expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
  });

  it.each([{}, { nodeId: 12 }])('创建响应缺少展品ID时报未知且不记日志%j', async (response) => {
    const f = fixture();
    f.apis.createPresentable = vi.fn(async () => ok(response));
    await expect(addExhibit({ ...input(), apis: f.apis })).rejects.toMatchObject({ code: 'EXHIBIT_CREATE_UNKNOWN' });
    expect(listRemoteOperations({ homeDir, env: 'test', userId: 7 })).toEqual([]);
    expect(f.apis.createPresentable).toHaveBeenCalledTimes(1);
  });
  it('同节点同源展品幂等返回，不再签约创建', async () => {
    const f = fixture();
    f.setCreated(fact());
    expect(await addExhibit({ ...input(), signPolicies: [], apis: f.apis })).toMatchObject({
      exhibitId: 'exhibit',
      reused: true,
    });
    expect(f.post).not.toHaveBeenCalled();
  });
  it('已有展品不能静默忽略显式补签策略，拒绝并引导独立授权入口', async () => {
    const f = fixture();
    f.setCreated(fact());
    await expect(addExhibit({ ...input(), apis: f.apis })).rejects.toMatchObject({
      code: 'EXHIBIT_ALREADY_EXISTS_SIGN_POLICY',
      message: expect.stringContaining('浏览器'),
    });
    expect(f.post).not.toHaveBeenCalled();
    expect(f.update).not.toHaveBeenCalled();
    expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
  });

  it('缺主策略或必要上抛策略时无POST', async () => {
    const f = fixture();
    await expect(addExhibit({ ...input(), signPolicies: [], apis: f.apis })).rejects.toMatchObject({
      code: 'EXHIBIT_SIGN_POLICY_REQUIRED',
    });
    expect(f.post).not.toHaveBeenCalled();
    const upstream = { ...source, resourceId: 'upstream', resourceName: 'author/upstream', baseUpcastResources: [] };
    f.apis.resourceInfo = async (p) =>
      ok(
        p.resourceIdOrName === 'upstream' ? upstream : { ...source, baseUpcastResources: [{ resourceId: 'upstream' }] },
      );
    await expect(addExhibit({ ...input(), apis: f.apis })).rejects.toMatchObject({
      code: 'AUTH_SCENE_BROWSER_REQUIRED',
    });
    expect(f.post).not.toHaveBeenCalled();
  });
  it.each([['source=root-policy', 'source=root-policy'], ['outside=root-policy'], ['source=unknown']])(
    '无效映射在写前拒绝%j',
    async (...maps) => {
      const f = fixture();
      await expect(addExhibit({ ...input(), signPolicies: maps, apis: f.apis })).rejects.toMatchObject({
        code: 'EXHIBIT_SIGN_POLICY_INVALID',
      });
      expect(f.post).not.toHaveBeenCalled();
    },
  );
  it('节点权限由后端决定，取消确认则不写', async () => {
    const f = fixture();
    f.apis.nodeDetails = async () => ok({ nodeId: 12, ownerUserId: 8, status: 1 });
    await expect(addExhibit({ ...input(), apis: f.apis })).resolves.toMatchObject({ exhibitId: 'exhibit' });
    const g = fixture();
    await expect(
      addExhibit({
        ...input(),
        yes: false,
        apis: g.apis,
        prompts: {
          ...headlessPrompts,
          confirmWrite: async () => {
            throw new CliError('已取消', 'CANCELLED');
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(g.post).not.toHaveBeenCalled();
  });
});
describe('独立展品策略和上下架', () => {
  it('上架缺启用策略拒绝，已有策略可独立上架并读回', async () => {
    const f = fixture();
    f.setCreated(fact());
    await expect(
      shelfExhibit({ ...input(), exhibitId: 'exhibit', onlineStatus: 1, apis: f.apis }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_ENABLED_POLICY_REQUIRED' });
    expect(f.shelf).not.toHaveBeenCalled();
    f.setCreated(fact({ policies: [policy] }));
    expect(await shelfExhibit({ ...input(), exhibitId: 'exhibit', onlineStatus: 1, apis: f.apis })).toMatchObject({
      onlineStatus: 1,
      reused: false,
    });
    expect(f.shelf).toHaveBeenCalledExactlyOnceWith({ presentableId: 'exhibit', onlineStatus: 1 });
  });
  it('上架展品最后一条策略不能停用', async () => {
    const f = fixture();
    f.setCreated(fact({ onlineStatus: 1, policies: [policy] }));
    await expect(
      setExhibitPolicy({ ...input(), exhibitId: 'exhibit', policyId: policy.policyId, status: 0, apis: f.apis }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_LAST_POLICY' });
    expect(f.update).not.toHaveBeenCalled();
  });
  it('模板保留compileType、上下文用Presentable，最终策略正文不Base64或URI编码', async () => {
    const f = fixture();
    f.setCreated(fact({ subjectType: 4, resourceInfo: { resourceId: 'source', resourceTypeCode: 'RT004006' } }));
    const templates = vi.fn(async () =>
      ok([
        {
          _id: 'template',
          title: 'Free template',
          compileType: 'collection',
          policyText: 'code',
          policyReport: '免费授权',
          policyReportUiTemplate: [],
        },
      ]),
    );
    const compile = vi.fn(async () => ok({ policyTextNew: 'FOR PUBLIC\nInitial[active]: https://example.test/%2F' }));
    const translate = vi.fn(async () => ok('免费授权'));
    const apis = { ...f.apis, templates, reCompile: compile, translate };
    expect(await exhibitTemplateCatalog({ ...input(), exhibitId: 'exhibit', apis })).toMatchObject({
      templates: [{ id: 'template' }],
    });
    await applyExhibitTemplate({
      ...input(),
      exhibitId: 'exhibit',
      templateId: 'template',
      expectedFingerprint: await templateFingerprint(apis, 'template'),
      name: '免费策略',
      params: [],
      apis,
    });
    expect(templates).toHaveBeenCalledWith({ resourceTypeCodes4Presentable: ['RT004006'] });
    expect(compile).toHaveBeenCalledWith({ _id: 'template', compileType: 'collection', fillArgs: [] });
    expect(f.update).toHaveBeenCalledWith({
      presentableId: 'exhibit',
      addPolicies: [
        { policyName: '免费策略', policyText: 'FOR PUBLIC\nInitial[active]: https://example.test/%2F', status: 1 },
      ],
    });
  });
  it('策略写入响应丢失可精确恢复，不按同名猜成功', async () => {
    const f = fixture();
    f.setCreated(fact());
    const apis = {
      ...f.apis,
      templates: async () =>
        ok([
          {
            _id: 'template',
            title: 'Free template',
            compileType: 'normal',
            policyReport: '免费授权',
            policyReportUiTemplate: [],
          },
        ]),
      reCompile: async () => ok({ policyTextNew: 'FOR PUBLIC' }),
      translate: async () => ok('免费'),
      updatePresentable: async (p: Record<string, unknown>) => {
        await f.update(p);
        throw new Error('lost');
      },
    };
    await expect(
      applyExhibitTemplate({
        ...input(),
        exhibitId: 'exhibit',
        templateId: 'template',
        expectedFingerprint: await templateFingerprint(apis, 'template'),
        name: '免费策略',
        params: [],
        apis,
      }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_WRITE_UNKNOWN' });
    const [record] = listRemoteOperations({ env: 'test', userId: 7, homeDir });
    expect(
      await recoverExhibit({ ...input(), apis, operationId: record!.operation.operationId, apply: true }),
    ).toMatchObject({ confirmed: true, closed: true });
    expect(f.update).toHaveBeenCalledTimes(1);
  });
});

it('真实SDK明确拒绝与丢包不同，拒绝记录可在精确旧快照未变后收尾', async () => {
  const { ApiResponseError } = await import('../../../src/platform/api');
  const f = fixture();
  f.setCreated(fact({ policies: [policy] }));
  f.apis.shelf = async () => {
    throw new ApiResponseError('denied', { ret: 1, errCode: 93001 });
  };
  await expect(shelfExhibit({ ...input(), exhibitId: 'exhibit', onlineStatus: 1, apis: f.apis })).rejects.toMatchObject(
    { code: 'EXHIBIT_WRITE_REJECTED' },
  );
  const [record] = listRemoteOperations({ env: 'test', userId: 7, homeDir });
  expect(record!.operation.state).toBe('rejected');
  const recoveryAuth = vi.fn(async () => {
    throw new Error('synthetic authorization unavailable after the original operation');
  });
  f.apis.batchAuth = recoveryAuth;
  expect(
    await recoverExhibit({ ...input(), apis: f.apis, operationId: record!.operation.operationId, apply: true }),
  ).toMatchObject({ confirmed: true, closed: true });
  expect(f.shelf).not.toHaveBeenCalled();
  expect(recoveryAuth).not.toHaveBeenCalled();
});

it.each(['提交', '读回'] as const)('上架%s收到 HTTP 403 时显示原因并保留未决写入', async (phase) => {
  const f = fixture();
  f.setCreated(fact({ policies: [policy] }));
  const httpError = new AxiosError(
    'private diagnostics',
    'ERR_BAD_REQUEST',
    {},
    {},
    {
      status: 403,
      data: { msg: '无权访问节点展品' },
    },
  );
  let refuseReadback = false;
  const read = f.apis.presentableDetails!;
  const send = vi.fn(async (body: Record<string, unknown>) => {
    if (phase === '提交') throw httpError;
    const result = await f.shelf(body);
    refuseReadback = true;
    return result;
  });
  const apis = {
    ...f.apis,
    shelf: send,
    presentableDetails: async (params: Record<string, unknown>) => {
      if (refuseReadback) throw httpError;
      return read(params);
    },
  };
  await expect(shelfExhibit({ ...input(), exhibitId: 'exhibit', onlineStatus: 1, apis })).rejects.toMatchObject({
    code: 'EXHIBIT_WRITE_UNKNOWN',
    message: expect.stringMatching(/无权访问节点展品.*操作ID.*exhibit recover/u),
  });
  const [record] = listRemoteOperations({ env: 'test', userId: 7, homeDir });
  expect(record?.operation.state).toBe('sending');
  refuseReadback = false;
  const recover = await recoverExhibit({ ...input(), apis, operationId: record!.operation.operationId, apply: true });
  expect(recover).toMatchObject({ confirmed: phase === '读回', closed: phase === '读回' });
  expect(send).toHaveBeenCalledTimes(1);
});

it('来源合集版本固定1.0.0，并在同一次创建body携带subjectType4', async () => {
  const f = fixture();
  const collection = { ...source, subjectType: 4 };
  let created = false;
  f.apis.resourceInfo = async () => ok(collection);
  f.apis.resourceVersions = vi.fn(async () => {
    throw new Error('collection has no semver history');
  });
  f.apis.createPresentable = vi.fn(async (_body) => {
    created = true;
    return ok({ presentableId: 'exhibit', nodeId: 12 });
  });
  f.apis.presentableDetails = async () => ok(created ? fact({ subjectType: 4 }) : null);
  f.apis.contracts = async () => ok(created ? [{ ...contract(), subjectType: 4 }] : []);
  expect(await addExhibit({ ...input(), version: undefined, apis: f.apis })).toMatchObject({ version: '1.0.0' });
  expect(f.apis.createPresentable).toHaveBeenCalledWith(
    expect.objectContaining({
      version: '1.0.0',
      batchSignContracts: [{ resourceId: 'source', subjectType: 4, policyIds: ['root-policy'] }],
    }),
  );
  expect(f.apis.resourceVersions).not.toHaveBeenCalled();
});
it('本期不支持必要上抛，即使策略都已指定也不创建不完整展品', async () => {
  const f = fixture();
  let created = false;
  const upstream = { ...source, resourceId: 'upstream', resourceName: 'author/upstream' };
  f.apis.resourceInfo = async (p) =>
    ok(p.resourceIdOrName === 'upstream' ? upstream : { ...source, baseUpcastResources: [{ resourceId: 'upstream' }] });
  f.apis.createPresentable = vi.fn(async () => {
    created = true;
    return ok({ presentableId: 'exhibit' });
  });
  f.apis.presentableDetails = async () => ok(created ? fact() : null);
  f.apis.contracts = async () => ok(created ? [contract(), contract('upstream')] : []);
  await expect(
    addExhibit({ ...input(), signPolicies: ['source=root-policy', 'upstream=root-policy'], apis: f.apis }),
  ).rejects.toMatchObject({ code: 'AUTH_SCENE_BROWSER_REQUIRED' });
  expect(f.apis.createPresentable).not.toHaveBeenCalled();
});
it('策略编译失败、未填写参数及节点缺结算资格都不能保存', async () => {
  const f = fixture();
  f.setCreated(fact());
  const template = {
    _id: 'paid',
    title: 'Paid',
    compileType: 'normal',
    policyText: 'contract.TransactionEvent',
    policyReport: '支付 ${price}',
    policyReportUiTemplate: [{ id: 'price', uiSectionType: 'number', uiSectionDefaultValue: 1 }],
  };
  const apis = {
    ...f.apis,
    templates: async () => ok([template]),
    reCompile: vi.fn(async () => ok({ policyTextNew: 'contract.TransactionEvent' })),
    translate: async () => ok('支付'),
    withdrawStatus: vi.fn(async () => ok({ status: 1 })),
  };
  await expect(
    applyExhibitTemplate({
      ...input(),
      exhibitId: 'exhibit',
      templateId: 'paid',
      expectedFingerprint: await templateFingerprint(apis, 'paid'),
      name: '付费策略',
      params: [],
      apis,
    }),
  ).rejects.toMatchObject({ code: 'POLICY_TEMPLATE_PARAM_REQUIRED' });
  expect(apis.reCompile).not.toHaveBeenCalled();
  await expect(
    applyExhibitTemplate({
      ...input(),
      exhibitId: 'exhibit',
      templateId: 'paid',
      expectedFingerprint: await templateFingerprint(apis, 'paid'),
      name: '付费策略',
      params: [{ slot: 1, value: '1' }],
      apis,
    }),
  ).rejects.toMatchObject({ code: 'EXHIBIT_SETTLEMENT_REQUIRED' });
  expect(apis.withdrawStatus).toHaveBeenCalledExactlyOnceWith({ ownerId: 12, accountType: 2 });
  expect(f.update).not.toHaveBeenCalled();
});
it('恢复默认只读，无未决记录时不创建operations目录', async () => {
  const { existsSync } = await import('node:fs');
  const f = fixture();
  expect(await recoverExhibit({ ...input(), apis: f.apis })).toEqual({ operations: [] });
  expect(existsSync(path.join(homeDir, '.freelog', 'operations'))).toBe(false);
});

it.each(['lost-response', 'missing-id'] as const)('创建回执%s通过宿主输出未知，不落恢复记录或重发', async (phase) => {
  const f = fixture();
  const create = vi.fn(async () => {
    if (phase === 'lost-response') throw new Error('FAKE_PRIVATE_TRANSPORT');
    return ok({});
  });
  let failure: unknown;
  try {
    await addExhibit({ ...input(), apis: { ...f.apis, createPresentable: create } });
  } catch (error) {
    failure = error;
  }
  const stdout: string[] = [];
  expect(reportCliError(failure, ['--json'], { writeOut: (value) => stdout.push(value) })).toBe(6);
  expect(JSON.parse(stdout.join(''))).toMatchObject({
    code: 'EXHIBIT_CREATE_UNKNOWN',
    category: 'result_unknown',
    outcome: 'unknown',
  });
  expect(stdout.join('')).not.toContain('FAKE_PRIVATE');
  expect(create).toHaveBeenCalledOnce();
  expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
});

it('创建被平台明确拒绝时通过宿主输出业务原因，无恢复记录或重发', async () => {
  const f = fixture();
  const create = vi.fn(async () => ({ ret: 0, errCode: 42, msg: '节点不支持此展品', data: null }));
  let failure: unknown;
  try {
    await addExhibit({ ...input(), apis: { ...f.apis, createPresentable: create } });
  } catch (error) {
    failure = error;
  }
  const stdout: string[] = [];
  expect(reportCliError(failure, ['--json'], { writeOut: (value) => stdout.push(value) })).toBe(5);
  expect(JSON.parse(stdout.join(''))).toMatchObject({
    code: 'PLATFORM_REQUEST_REJECTED',
    category: 'rejected',
    outcome: 'error',
    message: expect.stringContaining('节点不支持此展品'),
  });
  expect(create).toHaveBeenCalledOnce();
  expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
});

it('非交互缺模板指纹在请求前拒绝，过期指纹不能编译或保存', async () => {
  const f = fixture();
  f.setCreated(fact());
  const details = vi.fn(f.apis.presentableDetails!);
  const apis = {
    ...f.apis,
    presentableDetails: details,
    templates: async () =>
      ok([{ _id: 'template', title: 'Free', compileType: 'normal', policyReport: '免费', policyReportUiTemplate: [] }]),
    reCompile: vi.fn(async () => ok({ policyTextNew: 'FOR PUBLIC' })),
  };
  await expect(
    applyExhibitTemplate({
      ...input(),
      exhibitId: 'exhibit',
      templateId: 'template',
      name: '免费策略',
      params: [],
      apis,
    }),
  ).rejects.toMatchObject({ code: 'EXHIBIT_TEMPLATE_FINGERPRINT_REQUIRED' });
  expect(details).not.toHaveBeenCalled();
  await expect(
    applyExhibitTemplate({
      ...input(),
      exhibitId: 'exhibit',
      templateId: 'template',
      expectedFingerprint: 'a'.repeat(64),
      name: '免费策略',
      params: [],
      apis,
    }),
  ).rejects.toMatchObject({ code: 'EXHIBIT_TEMPLATE_CHANGED' });
  expect(apis.reCompile).not.toHaveBeenCalled();
  expect(f.update).not.toHaveBeenCalled();
});

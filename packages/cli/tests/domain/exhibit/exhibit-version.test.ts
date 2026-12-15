import { beforeEach, describe, expect, it, vi } from 'vitest';
import { headlessPrompts } from '../../../src/core/headlessInteraction';
import { applyCliEnv } from '../../../src/domain/env';
import { digest, type ExhibitApis } from '../../../src/domain/exhibit/access';
import { recoverExhibit } from '../../../src/domain/exhibit/manage';
import { setExhibitAutoUpdate, setExhibitVersion } from '../../../src/domain/exhibit/version';
import { createRemoteOperation, listRemoteOperations } from '../../../src/local/remoteOperations';
import { loginDomainWorkspace, useDomainWorkspace } from '../../helpers/domain-workspace';

vi.mock('../../../src/platform/api', async (load) => {
  const actual = await load<typeof import('../../../src/platform/api')>();
  return {
    ...actual,
    FServiceAPI: {
      ...actual.FServiceAPI,
      Resource: { ...actual.FServiceAPI.Resource },
      Storage: { ...actual.FServiceAPI.Storage },
    },
  };
});

const ok = (data: unknown) => ({ ret: 0, errCode: 0, data });
describe('已有展品版本与自动更新的独立写入', () => {
  let cwd: string, homeDir: string;
  useDomainWorkspace((workspace) => {
    cwd = workspace.cwd;
    homeDir = workspace.homeDir;
  });
  beforeEach(async () => {
    await loginDomainWorkspace(cwd, homeDir);
  });
  const scope = () => ({ env: 'test' as const, userId: 7, homeDir });
  function fixture() {
    let state: Record<string, unknown> = {
      presentableId: 'exhibit',
      nodeId: 12,
      presentableName: 'game',
      presentableTitle: 'Title',
      version: '1.0.0',
      autoUpdateStatus: 1,
      subjectType: 1,
      onlineStatus: 0,
      policies: [],
      resourceInfo: { resourceId: 'source', resourceTypeCode: 'RT001' },
      rewriteProperty: [{ key: 'options_color', value: 'red' }],
    };
    const send = vi.fn(async (params: Record<string, unknown>) => {
      state = { ...state, ...params };
      return ok({});
    });
    const apis: ExhibitApis = {
      nodeDetails: async () => ok({ nodeId: 12, ownerUserId: 7, status: 1 }),
      presentableDetails: async () => ok(state),
      resourceVersions: vi.fn(async () =>
        ok([
          { resourceId: 'source', version: '1.0.0' },
          { resourceId: 'source', version: '2.0.0' },
        ]),
      ),
      setVersion: send,
      updatePresentable: send,
      batchAuth: vi.fn(async () => ok([{ presentableId: 'exhibit', isAuth: true }])),
      resourceInfo: vi.fn(async () => {
        throw new Error('已有展品换版不增加市场上架门禁');
      }),
    };
    return {
      apis,
      send,
      state: () => state,
      patch: (patch: Record<string, unknown>) => {
        state = { ...state, ...patch };
      },
    };
  }
  const input = () => ({ cwd, homeDir, exhibitId: 'exhibit', yes: true });

  it('只提交精确version，保留自动更新及覆盖值，不读市场状态', async () => {
    const f = fixture();
    expect(await setExhibitVersion({ ...input(), apis: f.apis, version: '2.0.0' })).toEqual({
      exhibitId: 'exhibit',
      version: '2.0.0',
      autoUpdateStatus: 1,
      reused: false,
      authorization: {
        status: 'checked',
        result: { exhibitId: 'exhibit', nodeId: 12, authType: 3, isAuth: true },
      },
      warnings: [expect.stringContaining('后续仍可能自动升级')],
    });
    expect(f.send).toHaveBeenCalledExactlyOnceWith({ presentableId: 'exhibit', version: '2.0.0' });
    expect(f.apis.resourceInfo).not.toHaveBeenCalled();
    expect(f.state().rewriteProperty).toEqual([{ key: 'options_color', value: 'red' }]);
    expect(listRemoteOperations(scope())).toEqual([]);
  });
  it('TTY可选择已发版本，取消没有写入或日志', async () => {
    const f = fixture();
    const prompts = { ...headlessPrompts, isInteractive: () => true, selectQuestion: vi.fn(async () => '2.0.0') };
    expect(await setExhibitVersion({ ...input(), apis: f.apis, prompts })).toMatchObject({ version: '2.0.0' });
    expect(prompts.selectQuestion).toHaveBeenCalledOnce();
    f.send.mockClear();
    prompts.selectQuestion.mockRejectedValueOnce(new Error('cancel'));
    await expect(setExhibitVersion({ ...input(), apis: f.apis, prompts })).rejects.toThrow('cancel');
    expect(f.send).not.toHaveBeenCalled();
    expect(f.apis.batchAuth).toHaveBeenCalledTimes(1);
    expect(listRemoteOperations(scope())).toEqual([]);
  });
  it.each([undefined, '', '^1.0.0', '9.0.0'])('非交互无版本或不在已发目录的%s拒绝', async (version) => {
    const f = fixture();
    await expect(setExhibitVersion({ ...input(), apis: f.apis, version })).rejects.toMatchObject({
      code: version === undefined ? 'EXHIBIT_VERSION_REQUIRED' : 'EXHIBIT_VERSION_INVALID',
    });
    expect(f.send).not.toHaveBeenCalled();
  });
  it.each([
    { subjectType: 4 },
    { subjectType: 5 },
    { autoUpdateStatus: undefined },
    { autoUpdateStatus: 2 },
    { resourceInfo: {} },
  ])('不支持或不完整的身份不写入：%o', async (patch) => {
    const f = fixture();
    f.patch(patch);
    await expect(setExhibitVersion({ ...input(), apis: f.apis, version: '2.0.0' })).rejects.toThrow();
    expect(f.send).not.toHaveBeenCalled();
  });
  it('相同目标只核验，无远端写入', async () => {
    const f = fixture();
    expect(await setExhibitVersion({ ...input(), apis: f.apis, version: '1.0.0' })).toMatchObject({ reused: true });
    expect(f.send).not.toHaveBeenCalled();
  });
  it('只提交自动更新，允许后台同时推进版本并返回实际版本', async () => {
    const f = fixture();
    f.patch({ autoUpdateStatus: 0 });
    f.send.mockImplementation(async (params) => {
      f.patch({ ...params, version: '2.0.0' });
      return ok({});
    });
    expect(await setExhibitAutoUpdate({ ...input(), apis: f.apis, autoUpdateStatus: 1 })).toEqual({
      exhibitId: 'exhibit',
      version: '2.0.0',
      autoUpdateStatus: 1,
      reused: false,
      authorization: {
        status: 'checked',
        result: { exhibitId: 'exhibit', nodeId: 12, authType: 3, isAuth: true },
      },
      warnings: [expect.stringContaining('后续仍可能自动升级')],
    });
    expect(f.send).toHaveBeenCalledExactlyOnceWith({ presentableId: 'exhibit', autoUpdateStatus: 1 });
  });
  it.each([
    { action: 'version', isAuth: true },
    { action: 'version', isAuth: false },
    { action: 'auto', isAuth: true },
    { action: 'auto', isAuth: false },
  ] as const)('$action确认收尾后查询整体授权，isAuth=$isAuth不改变写入结果', async ({ action, isAuth }) => {
    const f = fixture();
    if (action === 'auto') f.patch({ autoUpdateStatus: 0 });
    const auth = vi.fn(async () => {
      expect(f.send).toHaveBeenCalledOnce();
      expect(listRemoteOperations(scope())).toEqual([]);
      return ok([{ presentableId: 'exhibit', isAuth }]);
    });
    f.apis.batchAuth = auth;
    const result =
      action === 'version'
        ? await setExhibitVersion({ ...input(), apis: f.apis, version: '2.0.0' })
        : await setExhibitAutoUpdate({ ...input(), apis: f.apis, autoUpdateStatus: 1 });
    expect(auth).toHaveBeenCalledExactlyOnceWith({ nodeId: 12, authType: 3, presentableIds: 'exhibit' });
    expect(result).toMatchObject({
      reused: false,
      authorization: { status: 'checked', result: { exhibitId: 'exhibit', nodeId: 12, authType: 3, isAuth } },
    });
    expect(f.send).toHaveBeenCalledOnce();
  });
  it.each(['version', 'auto'] as const)('%s授权观察异常不翻转已完成修改，不泄露异常或留下假未决', async (action) => {
    const f = fixture();
    if (action === 'auto') f.patch({ autoUpdateStatus: 0 });
    f.apis.batchAuth = async () => {
      throw new Error('synthetic-private-error');
    };
    const result =
      action === 'version'
        ? await setExhibitVersion({ ...input(), apis: f.apis, version: '2.0.0' })
        : await setExhibitAutoUpdate({ ...input(), apis: f.apis, autoUpdateStatus: 1 });
    expect(result).toMatchObject({
      reused: false,
      authorization: {
        status: 'unknown',
        code: 'EXHIBIT_AUTH_OBSERVATION_FAILED',
        message: expect.stringContaining('Console 核对展品 exhibit'),
      },
    });
    expect(JSON.stringify(result)).not.toContain('synthetic-private-error');
    expect(f.send).toHaveBeenCalledOnce();
    expect(listRemoteOperations(scope())).toEqual([]);
  });
  it('同版本及同auto值仍观察当前授权，不发送业务写入', async () => {
    const f = fixture();
    expect(await setExhibitVersion({ ...input(), apis: f.apis, version: '1.0.0' })).toMatchObject({
      reused: true,
      authorization: { status: 'checked' },
    });
    expect(await setExhibitAutoUpdate({ ...input(), apis: f.apis, autoUpdateStatus: 1 })).toMatchObject({
      reused: true,
      authorization: { status: 'checked' },
    });
    expect(f.apis.batchAuth).toHaveBeenCalledTimes(2);
    expect(f.send).not.toHaveBeenCalled();
  });
  it.each(['version', 'auto'] as const)('%s在auto关闭且授权false时提示处理入口，不翻转写成功', async (action) => {
    const f = fixture();
    f.patch({ autoUpdateStatus: action === 'auto' ? 1 : 0 });
    f.apis.batchAuth = async () => ok([{ presentableId: 'exhibit', isAuth: false }]);
    const result =
      action === 'version'
        ? await setExhibitVersion({ ...input(), apis: f.apis, version: '2.0.0' })
        : await setExhibitAutoUpdate({ ...input(), apis: f.apis, autoUpdateStatus: 0 });
    expect(result).toMatchObject({ reused: false, authorization: { status: 'checked', result: { isAuth: false } } });
    expect(result.warnings).toEqual([expect.stringContaining('Console 核对展品 exhibit')]);
    expect(result.warnings.join('')).not.toContain('后续仍可能自动升级');
    expect(f.send).toHaveBeenCalledOnce();
    expect(listRemoteOperations(scope())).toEqual([]);
  });
  it.each([
    { ret: 1, errCode: 93001, data: [{ presentableId: 'exhibit', isAuth: true }] },
    { ret: 0, errCode: 0, data: [{ presentableId: 'other', isAuth: true }] },
    { ret: 0, errCode: 0, data: [{ presentableId: 'exhibit', isAuth: 'true' }] },
  ])('不可信授权回执只记unknown，不把失败data当true', async (response) => {
    const f = fixture();
    f.apis.batchAuth = async () => response;
    const result = await setExhibitVersion({ ...input(), apis: f.apis, version: '2.0.0' });
    expect(result).toMatchObject({
      version: '2.0.0',
      reused: false,
      authorization: { status: 'unknown', code: 'EXHIBIT_AUTH_OBSERVATION_FAILED' },
    });
    expect(listRemoteOperations(scope())).toEqual([]);
    expect(f.send).toHaveBeenCalledOnce();
  });
  it('确认文案说明自动更新可能覆盖本次选版，关闭时没有自动升级警告', async () => {
    const f = fixture();
    const confirmWrite = vi.fn(async (_preview: unknown, _yes?: boolean, _channel?: unknown) => '');
    await setExhibitVersion({
      ...input(),
      apis: f.apis,
      version: '2.0.0',
      prompts: { ...headlessPrompts, confirmWrite },
    });
    expect(confirmWrite.mock.calls[0]?.[0]).toContain('后续仍可能自动升级');
    expect(confirmWrite.mock.calls[0]?.[0]).toContain('先显式关闭');
    const off = await setExhibitAutoUpdate({ ...input(), apis: f.apis, autoUpdateStatus: 0 });
    expect(off).toMatchObject({ warnings: [] });
  });
  it.each([false, true])('授权观察期间切换环境，即使读取抛错=%s也拒绝旧主体结果', async (throws) => {
    const f = fixture();
    f.apis.batchAuth = async () => {
      applyCliEnv({ flag: 'dev' });
      if (throws) throw new Error('synthetic-private-error');
      return ok([{ presentableId: 'exhibit', isAuth: true }]);
    };
    await expect(setExhibitVersion({ ...input(), apis: f.apis, version: '2.0.0' })).rejects.toMatchObject({
      code: 'NODE_CONTEXT_CHANGED',
    });
    expect(f.send).toHaveBeenCalledOnce();
    expect(listRemoteOperations(scope())).toEqual([]);
  });
  it('首次目录等待期间环境切换，在确认和发送前拒绝', async () => {
    const f = fixture();
    f.apis.resourceVersions = async () => {
      applyCliEnv({ flag: 'dev' });
      return ok([{ resourceId: 'source', version: '2.0.0' }]);
    };
    await expect(setExhibitVersion({ ...input(), apis: f.apis, version: '2.0.0' })).rejects.toThrow();
    expect(f.send).not.toHaveBeenCalled();
  });
  it('确认期间来源版本变化，CAS阻止覆盖', async () => {
    const f = fixture();
    const prompts = {
      ...headlessPrompts,
      confirmWrite: async () => {
        f.patch({ version: '2.0.0' });
        return '';
      },
    };
    await expect(setExhibitVersion({ ...input(), apis: f.apis, version: '2.0.0', prompts })).rejects.toMatchObject({
      code: 'EXHIBIT_CHANGED',
    });
    expect(f.send).not.toHaveBeenCalled();
    expect(f.apis.batchAuth).not.toHaveBeenCalled();
  });
  it('同节点未决阻止另一个展品写入', async () => {
    const f = fixture();
    createRemoteOperation(scope(), {
      kind: 'exhibit-shelf',
      targetType: 2,
      targetId: 'other',
      sourceId: '12',
      policyIds: [],
      previousIds: [],
      requestSha256: digest('pending'),
      onlineStatus: 1,
    });
    await expect(setExhibitVersion({ ...input(), apis: f.apis, version: '2.0.0' })).rejects.toMatchObject({
      code: 'REMOTE_OPERATION_PENDING',
    });
    expect(f.send).not.toHaveBeenCalled();
  });
  it.each(['version', 'auto-update'] as const)('未知%s写入只读恢复后显式收尾，不重发', async (action) => {
    const f = fixture();
    if (action === 'auto-update') f.patch({ autoUpdateStatus: 0 });
    f.send.mockImplementation(async (params) => {
      f.patch(params);
      throw new Error('synthetic connection lost');
    });
    const write = () =>
      action === 'version'
        ? setExhibitVersion({ ...input(), apis: f.apis, version: '2.0.0' })
        : setExhibitAutoUpdate({ ...input(), apis: f.apis, autoUpdateStatus: 1 });
    await expect(write()).rejects.toMatchObject({ code: 'EXHIBIT_WRITE_UNKNOWN' });
    expect(f.apis.batchAuth).not.toHaveBeenCalled();
    const [record] = listRemoteOperations(scope());
    expect(record!.operation.state).toBe('sending');
    expect(
      await recoverExhibit({ ...input(), apis: f.apis, operationId: record!.operation.operationId }),
    ).toMatchObject({ confirmed: true, closed: false });
    expect(
      await recoverExhibit({ ...input(), apis: f.apis, operationId: record!.operation.operationId, apply: true }),
    ).toMatchObject({ confirmed: true, closed: true });
    expect(f.send).toHaveBeenCalledOnce();
  });
  it('明确拒绝以原状态投影收尾，不丢配置或重试', async () => {
    const f = fixture();
    f.send.mockImplementation(async () => ({ ret: 1, errCode: 93001, data: {} }));
    await expect(setExhibitVersion({ ...input(), apis: f.apis, version: '2.0.0' })).rejects.toMatchObject({
      code: 'EXHIBIT_WRITE_REJECTED',
    });
    expect(f.apis.batchAuth).not.toHaveBeenCalled();
    const [record] = listRemoteOperations(scope());
    expect(record!.operation.state).toBe('rejected');
    expect(
      await recoverExhibit({ ...input(), apis: f.apis, operationId: record!.operation.operationId, apply: true }),
    ).toMatchObject({ confirmed: true, closed: true });
    expect(f.send).toHaveBeenCalledOnce();
  });
  it('真正未知的编辑动作在记录创建时拒绝，不借prepared恢复放行', () => {
    expect(() =>
      createRemoteOperation(scope(), {
        kind: 'exhibit-edit',
        targetType: 2,
        targetId: 'exhibit',
        sourceId: '12',
        policyIds: [],
        previousIds: [],
        requestSha256: digest('body'),
        previousStateSha256: digest('before'),
        desiredStateSha256: digest('after'),
        editAction: 'unsupported-action' as never,
      }),
    ).toThrowError(expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }));
    expect(listRemoteOperations(scope())).toHaveLength(0);
  });
});

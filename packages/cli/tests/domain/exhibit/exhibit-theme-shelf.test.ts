/** Theme aliases obey the node's current pointer, never ordinary shelf idempotency. */
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loginAccount } from '../../../src/domain/account/login';
import { logoutAccount } from '../../../src/domain/account/logout';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { recoverExhibit, shelfExhibit, setExhibitPolicy } from '../../../src/domain/exhibit/manage';
import { readExhibit } from '../../../src/domain/exhibit/access';
import { currentNodeTheme, listNodeThemes } from '../../../src/domain/exhibit/theme';
import { headlessPrompts } from '../../../src/core/headlessInteraction';
import { listRemoteOperations } from '../../../src/local/remoteOperations';

let homeDir: string;
const ok = (data: unknown) => ({ ret: 0, errCode: 0, data });
const policy = { policyId: 'consumer-policy', policyName: 'Free', policyText: 'FOR PUBLIC', status: 1 };
function fixture(
  options: { theme?: boolean; online?: 0 | 1; authorized?: boolean; deactivatePrevious?: boolean } = {},
) {
  const theme = options.theme !== false;
  let onlineStatus = options.online ?? 1;
  let currentTheme = 'old-theme';
  let targetPatch: Record<string, unknown> = {},
    oldPatch: Record<string, unknown> = {};
  let oldOnline = 1;
  const nodeDetails = vi.fn(async () =>
    ok({
      nodeId: 12,
      ownerUserId: 7,
      status: 1,
      nodeName: 'myNode',
      nodeDomain: 'my-node',
      nodeTitle: 'My node',
      nodeShortDescription: '',
      nodeLogo: '',
      coverImage: '',
      nodeThemeId: currentTheme,
    }),
  );
  const presentableDetails = vi.fn(async (params: Record<string, unknown>) => {
    const id = String(params.presentableId);
    return ok({
      presentableId: id,
      nodeId: 12,
      presentableName: id,
      presentableTitle: id,
      version: '1.0.0',
      subjectType: 1,
      onlineStatus: id === 'old-theme' ? oldOnline : onlineStatus,
      autoUpdateStatus: 0,
      policies: [policy],
      resourceInfo: {
        resourceId: `source-${id}`,
        resourceTypeCode: theme ? 'RT001' : 'RT006',
        resourceType: theme ? ['主题'] : ['图片'],
      },
      presentableRewriteProperty: [],
      resourceCustomPropertyDescriptors: [],
      authExcludedItems: [],
      resolveResourceContracts: [],
      ...(id === 'old-theme' ? oldPatch : targetPatch),
    });
  });
  const batchAuth = vi.fn(async (): Promise<unknown> =>
    ok([{ presentableId: 'target-theme', nodeId: 12, isAuth: options.authorized !== false }]),
  );
  const shelf = vi.fn(async (params: Record<string, unknown>): Promise<unknown> => {
    onlineStatus = params.onlineStatus as 0 | 1;
    if (theme) currentTheme = String(params.presentableId);
    if (options.deactivatePrevious) oldOnline = 0;
    return ok({});
  });
  return {
    apis: { nodeDetails, presentableDetails, batchAuth, shelf },
    shelf,
    batchAuth,
    setCurrent: (id: string) => {
      currentTheme = id;
    },
    patchTarget: (patch: Record<string, unknown>) => {
      targetPatch = patch;
    },
    patchOld: (patch: Record<string, unknown>) => {
      oldPatch = patch;
    },
  };
}
beforeEach(async () => {
  homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-theme-shelf-'));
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
  rmSync(homeDir, { recursive: true, force: true });
  resetEnvForTests();
});
const input = () => ({ cwd: homeDir, homeDir, exhibitId: 'target-theme', yes: true });

it('主题即使已经offline也拒绝普通下架，不让幂等返回绕过类型规则', async () => {
  const f = fixture({ online: 0 });
  await expect(shelfExhibit({ ...input(), apis: f.apis, onlineStatus: 0 })).rejects.toMatchObject({
    code: 'EXHIBIT_THEME_OFFLINE_UNSUPPORTED',
  });
  expect(f.shelf).not.toHaveBeenCalled();
  expect(f.apis.presentableDetails.mock.calls[0]?.[0]).toMatchObject({
    presentableId: 'target-theme',
    isLoadResourceDetailInfo: 1,
  });
  expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
});
it('主题已online但未通过节点授权时不能作为已激活返回', async () => {
  const f = fixture({ authorized: false });
  await expect(shelfExhibit({ ...input(), apis: f.apis, onlineStatus: 1 })).rejects.toMatchObject({
    code: 'EXHIBIT_THEME_AUTH_REQUIRED',
  });
  expect(f.batchAuth).toHaveBeenCalledExactlyOnceWith({ nodeId: 12, authType: 3, presentableIds: 'target-theme' });
  expect(f.shelf).not.toHaveBeenCalled();
  expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
});
it('目标已online但nodeThemeId指向旧主题时仍激活一次，不主动下架旧主题', async () => {
  const f = fixture();
  const result = await shelfExhibit({ ...input(), apis: f.apis, onlineStatus: 1 });
  expect(f.shelf).toHaveBeenCalledExactlyOnceWith({ presentableId: 'target-theme', onlineStatus: 1 });
  expect(result).toMatchObject({ exhibitId: 'target-theme', onlineStatus: 1, reused: false });
  expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
});
it('普通图片展品保持原上下架请求且不查询主题授权', async () => {
  const f = fixture({ theme: false, online: 1 });
  expect(await shelfExhibit({ ...input(), apis: f.apis, onlineStatus: 0 })).toMatchObject({
    exhibitId: 'target-theme',
    onlineStatus: 0,
    reused: false,
  });
  expect(f.shelf).toHaveBeenCalledExactlyOnceWith({ presentableId: 'target-theme', onlineStatus: 0 });
  expect(f.batchAuth).not.toHaveBeenCalled();
});

it.each([true, false])('首次详情等待换账号时停止，主题=%s也不能把新账号作为本次发起人', async (theme) => {
  const f = fixture({ theme });
  const original = f.apis.presentableDetails.getMockImplementation()!;
  f.apis.presentableDetails.mockImplementationOnce(async (params) => {
    logoutAccount({ cwd: homeDir, homeDir });
    await loginAccount({
      cwd: homeDir,
      homeDir,
      loginName: 'another',
      password: 'synthetic',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 8, username: 'another', token: 'synthetic' } }),
    });
    return original(params);
  });
  const node = await f.apis.nodeDetails();
  f.apis.nodeDetails.mockResolvedValue(ok({ ...(node.data as Record<string, unknown>), ownerUserId: 8 }));
  await expect(shelfExhibit({ ...input(), apis: f.apis, onlineStatus: theme ? 1 : 0 })).rejects.toMatchObject({
    code: 'NODE_CONTEXT_CHANGED',
  });
  expect(f.shelf).not.toHaveBeenCalled();
  expect(f.batchAuth).not.toHaveBeenCalled();
  expect(listRemoteOperations({ env: 'test', userId: 8, homeDir })).toEqual([]);
});

it.each(['read', 'policy'])('共享展品读取固定首次发起人，%s不接续切换后的账号', async (action) => {
  const f = fixture({ theme: false, online: 0 });
  const original = f.apis.presentableDetails.getMockImplementation()!;
  f.apis.presentableDetails.mockImplementationOnce(async (params) => {
    logoutAccount({ cwd: homeDir, homeDir });
    await loginAccount({
      cwd: homeDir,
      homeDir,
      loginName: 'another',
      password: 'synthetic',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 8, username: 'another', token: 'synthetic' } }),
    });
    return original(params);
  });
  const node = await f.apis.nodeDetails();
  f.apis.nodeDetails.mockResolvedValue(ok({ ...(node.data as Record<string, unknown>), ownerUserId: 8 }));
  const updatePresentable = vi.fn(async () => ok({}));
  const apis = { ...f.apis, updatePresentable };
  const work =
    action === 'read'
      ? readExhibit({ ...input(), apis })
      : setExhibitPolicy({ ...input(), apis, policyId: policy.policyId, status: 0 });
  await expect(work).rejects.toMatchObject({ code: 'NODE_CONTEXT_CHANGED' });
  expect(updatePresentable).not.toHaveBeenCalled();
  expect(f.shelf).not.toHaveBeenCalled();
});

it.each([
  { stage: 'details', dimension: 'env' },
  { stage: 'node', dimension: 'account' },
  { stage: 'node', dimension: 'env' },
])('读取$stage期间$dimension变化不能续用新上下文', async ({ stage, dimension }) => {
  const f = fixture();
  const details = f.apis.presentableDetails.getMockImplementation()!;
  const node = await f.apis.nodeDetails();
  const change = async () => {
    logoutAccount({ cwd: homeDir, homeDir });
    if (dimension === 'env') applyCliEnv({ flag: 'dev' });
    const userId = dimension === 'account' ? 8 : 7;
    await loginAccount({
      cwd: homeDir,
      homeDir,
      loginName: 'changed',
      password: 'synthetic',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId, username: 'changed', token: 'synthetic' } }),
    });
  };
  if (stage === 'details')
    f.apis.presentableDetails.mockImplementationOnce(async (params) => {
      await change();
      return details(params);
    });
  else
    f.apis.nodeDetails.mockImplementationOnce(async () => {
      await change();
      return ok({ ...(node.data as Record<string, unknown>), ownerUserId: dimension === 'account' ? 8 : 7 });
    });
  await expect(readExhibit({ ...input(), apis: f.apis })).rejects.toMatchObject({ code: 'NODE_CONTEXT_CHANGED' });
  expect(f.shelf).not.toHaveBeenCalled();
});

it('未登录在任何展品详情GET前拒绝', async () => {
  const f = fixture();
  logoutAccount({ cwd: homeDir, homeDir });
  await expect(readExhibit({ ...input(), apis: f.apis })).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
  expect(f.apis.presentableDetails).not.toHaveBeenCalled();
});

it.each([
  { label: '缺项', rows: [] },
  {
    label: '重复',
    rows: [
      { presentableId: 'target-theme', isAuth: true },
      { presentableId: 'target-theme', isAuth: true },
    ],
  },
  { label: '错ID', rows: [{ presentableId: 'different-theme', isAuth: true }] },
  { label: '错节点', rows: [{ presentableId: 'target-theme', nodeId: 13, isAuth: true }] },
  { label: '非布尔', rows: [{ presentableId: 'target-theme', isAuth: 'true' }] },
])('主题节点授权$label必须拒绝而非降级为online成功', async ({ rows }) => {
  const f = fixture();
  f.batchAuth.mockResolvedValue(ok(rows));
  await expect(shelfExhibit({ ...input(), apis: f.apis, onlineStatus: 1 })).rejects.toMatchObject({
    code: 'EXHIBIT_THEME_AUTH_INVALID',
  });
  expect(f.shelf).not.toHaveBeenCalled();
  expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
});
it('当前就是目标且online时仍查询节点授权，完整核验后零写入', async () => {
  const f = fixture();
  f.setCurrent('target-theme');
  expect(await shelfExhibit({ ...input(), apis: f.apis, onlineStatus: 1 })).toMatchObject({ reused: true });
  expect(f.batchAuth).toHaveBeenCalledExactlyOnceWith({ nodeId: 12, authType: 3, presentableIds: 'target-theme' });
  expect(f.shelf).not.toHaveBeenCalled();
});
it('缺类型事实不能按普通展品上下架', async () => {
  const f = fixture();
  f.patchTarget({ resourceInfo: { resourceId: 'source-target', resourceTypeCode: 'RT001' } });
  await expect(shelfExhibit({ ...input(), apis: f.apis, onlineStatus: 1 })).rejects.toMatchObject({
    code: 'EXHIBIT_TYPE_UNKNOWN',
  });
  expect(f.shelf).not.toHaveBeenCalled();
});
it.each(['version', 'target-configuration', 'old-configuration', 'pointer'] as const)(
  '确认期间%s变化阻止激活并保持零日志',
  async (change) => {
    const f = fixture();
    const confirmWrite = vi.fn(async () => {
      if (change === 'version') f.patchTarget({ version: '2.0.0' });
      if (change === 'target-configuration')
        f.patchTarget({ presentableRewriteProperty: [{ key: 'options_color', value: 'blue' }] });
      if (change === 'old-configuration')
        f.patchOld({ presentableRewriteProperty: [{ key: 'options_color', value: 'red' }] });
      if (change === 'pointer') f.setCurrent('another-theme');
      return 'yes';
    });
    await expect(
      shelfExhibit({ ...input(), apis: f.apis, onlineStatus: 1, prompts: { ...headlessPrompts, confirmWrite } }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_CHANGED' });
    expect(f.shelf).not.toHaveBeenCalled();
    expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
  },
);
it('后端将旧主题online改为0也不猜旧状态不变，成功独立核目标并报告旧观察', async () => {
  const f = fixture({ deactivatePrevious: true });
  expect(await shelfExhibit({ ...input(), apis: f.apis, onlineStatus: 1 })).toMatchObject({
    reused: false,
    previousTheme: { presentableId: 'old-theme', onlineStatus: 0 },
  });
  expect(f.shelf).toHaveBeenCalledExactlyOnceWith({ presentableId: 'target-theme', onlineStatus: 1 });
});
it('激活超时后sending仅核成功投影，迟到成功可清且不重发，不猜旧主题状态', async () => {
  const f = fixture();
  f.shelf.mockRejectedValue(new Error('synthetic timeout'));
  await expect(shelfExhibit({ ...input(), apis: f.apis, onlineStatus: 1 })).rejects.toMatchObject({
    code: 'EXHIBIT_WRITE_UNKNOWN',
  });
  const scope = { env: 'test' as const, userId: 7, homeDir };
  const record = listRemoteOperations(scope)[0];
  expect(record.operation).toMatchObject({ kind: 'exhibit-edit', editAction: 'theme-use', previousIds: ['old-theme'] });
  expect(
    await recoverExhibit({ ...input(), apis: f.apis, operationId: record.operation.operationId, apply: true }),
  ).toMatchObject({ confirmed: false, closed: false });
  await expect(shelfExhibit({ ...input(), apis: f.apis, onlineStatus: 1 })).rejects.toMatchObject({
    code: 'REMOTE_OPERATION_PENDING',
  });
  f.setCurrent('target-theme');
  f.patchOld({ onlineStatus: 0 });
  expect(await recoverExhibit({ ...input(), apis: f.apis, operationId: record.operation.operationId })).toMatchObject({
    confirmed: true,
    closed: false,
    previousTheme: { onlineStatus: 0 },
  });
  expect(listRemoteOperations(scope)).toHaveLength(1);
  expect(
    await recoverExhibit({ ...input(), apis: f.apis, operationId: record.operation.operationId, apply: true }),
  ).toMatchObject({ confirmed: true, closed: true });
  expect(f.shelf).toHaveBeenCalledTimes(1);
});
it('明确拒绝按完整旧投影核验，旧配置改变时不得清记录', async () => {
  const f = fixture();
  f.shelf.mockResolvedValue({ ret: 1, errCode: 42, data: null });
  await expect(shelfExhibit({ ...input(), apis: f.apis, onlineStatus: 1 })).rejects.toMatchObject({
    code: 'EXHIBIT_WRITE_REJECTED',
  });
  const scope = { env: 'test' as const, userId: 7, homeDir };
  const record = listRemoteOperations(scope)[0];
  f.patchOld({ presentableRewriteProperty: [{ key: 'options_color', value: 'red' }] });
  expect(
    await recoverExhibit({ ...input(), apis: f.apis, operationId: record.operation.operationId, apply: true }),
  ).toMatchObject({ confirmed: false, closed: false });
  f.patchOld({});
  expect(
    await recoverExhibit({ ...input(), apis: f.apis, operationId: record.operation.operationId, apply: true }),
  ).toMatchObject({ confirmed: true, closed: true });
  expect(f.shelf).toHaveBeenCalledTimes(1);
});
it('current按节点指向读取，明确无主题不读取任意online主题', async () => {
  const f = fixture();
  f.setCurrent('');
  expect(await currentNodeTheme({ ...input(), node: 12, apis: f.apis })).toEqual({
    nodeId: 12,
    nodeThemeId: null,
    theme: null,
  });
  expect(f.apis.presentableDetails).not.toHaveBeenCalled();
});
it('节点图标和封面未设置时，仍能按真实指向只读查询当前主题', async () => {
  const f = fixture();
  const read = f.apis.nodeDetails.getMockImplementation()!;
  f.apis.nodeDetails.mockImplementation(async () =>
    ok({ ...((await read()).data as Record<string, unknown>), nodeLogo: null, coverImage: null }),
  );
  expect(await currentNodeTheme({ ...input(), node: 12, apis: f.apis })).toMatchObject({
    nodeId: 12,
    nodeThemeId: 'old-theme',
    theme: { presentableId: 'old-theme' },
  });
  expect(f.apis.presentableDetails).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ presentableId: 'old-theme' }),
  );
  expect(f.shelf).not.toHaveBeenCalled();
});
it('无当前主题时首次激活只写目标，发送日志不虚构旧主题且成功后收尾', async () => {
  const f = fixture({ online: 0 });
  f.setCurrent('');
  const scope = { env: 'test' as const, userId: 7, homeDir };
  let previousIdsAtSend: string[] | undefined;
  const send = f.shelf.getMockImplementation()!;
  f.shelf.mockImplementation(async (params) => {
    previousIdsAtSend = listRemoteOperations(scope)[0]?.operation.previousIds;
    return send(params);
  });
  const result = await shelfExhibit({ ...input(), apis: f.apis, onlineStatus: 1 });
  expect(f.shelf).toHaveBeenCalledExactlyOnceWith({ presentableId: 'target-theme', onlineStatus: 1 });
  expect(previousIdsAtSend).toEqual([]);
  expect(result).toMatchObject({
    nodeId: 12,
    nodeThemeId: 'target-theme',
    onlineStatus: 1,
    reused: false,
    previousTheme: null,
  });
  expect(f.apis.presentableDetails.mock.calls.every(([params]) => params.presentableId === 'target-theme')).toBe(true);
  expect(listRemoteOperations(scope)).toEqual([]);
  expect(await currentNodeTheme({ ...input(), node: 12, apis: f.apis })).toMatchObject({
    nodeId: 12,
    nodeThemeId: 'target-theme',
    theme: { presentableId: 'target-theme' },
  });
});
it('主题分页精确过滤及标当前，JSON页内不请求其它页', async () => {
  const f = fixture();
  f.setCurrent('target-theme');
  const row = (await f.apis.presentableDetails({ presentableId: 'target-theme' })).data;
  f.apis.presentableDetails.mockClear();
  const presentableList = vi.fn(async () => ok({ totalItem: 51, dataList: [row] }));
  const result = await listNodeThemes({ ...input(), node: 12, page: 2, apis: { ...f.apis, presentableList } });
  expect(presentableList).toHaveBeenCalledExactlyOnceWith({
    nodeId: 12,
    skip: 50,
    limit: 50,
    resourceType: '主题',
    onlineStatus: 2,
    isLoadPolicyInfo: 1,
    isLoadVersionProperty: 1,
    isLoadResourceDetailInfo: 1,
  });
  expect(result).toMatchObject({
    page: 2,
    hasPrevious: true,
    hasNext: false,
    data: [{ presentableId: 'target-theme', current: true }],
  });
});

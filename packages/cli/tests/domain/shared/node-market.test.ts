import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loginAccount } from '../../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { listOwnedNodes, loadOwnedNode } from '../../../src/domain/node/service';
import { searchMarket, showMarketResource } from '../../../src/domain/market/service';

let homeDir: string;
beforeEach(async () => {
  homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-node-market-'));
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
const ok = (data: unknown) => ({ ret: 0, errCode: 0, data });
const resource = {
  resourceId: 'source',
  resourceName: 'author/source',
  resourceTitle: 'Source',
  subjectType: 1,
  resourceTypeCode: 'RT001',
  latestVersion: '1.0.0',
  status: 1,
  policies: [],
  baseUpcastResources: [],
};
describe('独立节点与市场只读入口', () => {
  it('市场搜索全市场，不偷偷加个人或运营推荐过滤，固定50分页', async () => {
    const read = vi.fn(async () => ok({ dataList: [resource], totalItem: 1 }));
    expect(await searchMarket({ keywords: 'game', apis: { resourceList: read } })).toMatchObject({
      page: 1,
      pageSize: 50,
      total: 1,
      data: [{ resourceId: resource.resourceId, resourceName: resource.resourceName }],
    });
    expect(read).toHaveBeenCalledExactlyOnceWith({
      skip: 0,
      limit: 50,
      status: 1,
      keywords: 'game',
      isLoadLatestVersionInfo: 1,
      isLoadPolicyInfo: 1,
    });
  });
  it('失败分页和别名详情不能静默变空或换源', async () => {
    await expect(
      searchMarket({
        apis: { resourceList: async () => ({ ret: 1, errCode: 0, data: { dataList: [], totalItem: 0 } }) },
      }),
    ).rejects.toMatchObject({ code: 'MARKET_LIST_INVALID' });
    await expect(
      showMarketResource({ source: 'other', apis: { resourceInfo: async () => ok(resource) } }),
    ).rejects.toMatchObject({ code: 'MARKET_SOURCE_MISMATCH' });
  });
  it('本人节点列表分页，详情再次检查owner及位状态', async () => {
    const node = { nodeId: 12, ownerUserId: 7, status: 1, nodeTitle: 'Node', nodeName: 'node' };
    const read = vi.fn(async () => ok({ dataList: [node], totalItem: 1 }));
    expect((await listOwnedNodes({ cwd: homeDir, homeDir, apis: { nodeList: read } })).data).toEqual([node]);
    expect(read).toHaveBeenCalledExactlyOnceWith({ skip: 0, limit: 50 });
    expect(
      await loadOwnedNode({ cwd: homeDir, homeDir, node: 12, apis: { nodeDetails: async () => ok(node) } }),
    ).toEqual(node);
  });
  it.each([{ ownerUserId: 8 }, { status: -1 }, { status: 4 }, { nodeId: 13 }])(
    '拒绝非本人、删除、冻结和换节点%j',
    async (patch) => {
      await expect(
        loadOwnedNode({
          cwd: homeDir,
          homeDir,
          node: 12,
          apis: { nodeDetails: async () => ok({ nodeId: 12, ownerUserId: 7, status: 1, ...patch }) },
        }),
      ).rejects.toThrow();
    },
  );
});

it('市场列表不要求创建专用上抛字段，详情仍不能把缺字段当没有上抛', async () => {
  const row = {
    resourceId: 'plain',
    resourceName: 'author/plain',
    resourceTitle: 'Plain',
    subjectType: 1,
    resourceTypeCode: 'RT001',
    latestVersion: '1.0.0',
    status: 1,
  };
  expect(
    (await searchMarket({ apis: { resourceList: async () => ok({ dataList: [row], totalItem: 1 }) } })).data[0],
  ).toMatchObject(row);
  await expect(
    showMarketResource({ source: 'plain', apis: { resourceInfo: async () => ok({ ...row, policies: [] }) } }),
  ).rejects.toMatchObject({ code: 'MARKET_RESOURCE_INVALID' });
});

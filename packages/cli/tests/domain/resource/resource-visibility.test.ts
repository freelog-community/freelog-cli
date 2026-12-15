/** FLCLI-54：预期来自官方资源状态表及公开范围需求，不从实现推导枚举。 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { headlessPrompts } from '../../../src/core/headlessInteraction';
import { logoutAccount } from '../../../src/domain/account/logout';
import { parseCollectionItemSource } from '../../../src/domain/collection/itemSource';
import { onlineCollection } from '../../../src/domain/collection/shelf';
import { applyCliEnv } from '../../../src/domain/env';
import { searchMarket, showMarketResource } from '../../../src/domain/market/service';
import { togglePolicy } from '../../../src/domain/policy/mutation';
import { readResourceDetails } from '../../../src/domain/resource/details';
import { updateListing } from '../../../src/domain/resource/listing';
import { offlineResource, onlineResource } from '../../../src/domain/resource/online';
import { recoverShelf } from '../../../src/domain/resource/shelfRecovery';
import { validateOnline } from '../../../src/domain/resource/validate';
import { createIdentity } from '../../../src/local/identity';
import { loginDomainWorkspace, useDomainWorkspace } from '../../helpers/domain-workspace';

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

const id = '111111111111111111111111';
const collectionId = '222222222222222222222222';
const remoteResource = (status: number, subjectType = 1): Record<string, unknown> => ({
  resourceId: subjectType === 4 ? collectionId : id,
  resourceName: subjectType === 4 ? 'alice/collection' : 'alice/visibility',
  resourceTitle: '范围测试',
  resourceTypeCode: subjectType === 4 ? 'CT001' : 'RT005001',
  subjectType,
  userId: 7,
  status,
  intro: '保留简介',
  tags: ['保留标签'],
  coverImages: [],
  latestVersion: '1.0.0',
  policies: [{ policyId: 'p1', policyName: '可用策略', status: 1 }],
  baseUpcastResources: [],
});
const response = (data: unknown) => ({ ret: 0, errCode: 0, data });

describe('作者资源公开范围', () => {
  let cwd: string;
  let homeDir: string;
  useDomainWorkspace((workspace) => {
    cwd = workspace.cwd;
    homeDir = workspace.homeDir;
  });

  async function prepare() {
    await loginDomainWorkspace(cwd, homeDir);
    createIdentity(cwd, {
      subject: 'resource',
      name: 'alice/visibility',
      typeCode: 'RT005001',
      filePath: 'image.png',
      resourceId: id,
      env: 'test',
    });
  }

  it.each([4, 1])('FLCLI-76 同 ID 的合集处于状态 %i 时三个单资源入口都拒绝', async (status) => {
    await prepare();
    const identityFile = path.join(cwd, '.freelog', '1.json');
    const before = readFileSync(identityFile);
    const remote = { ...remoteResource(status, 4), resourceId: id };
    const update = vi.fn(async () => response({}));
    const confirmWrite = vi.fn(async () => '已确认');
    const input = {
      cwd,
      homeDir,
      yes: true,
      prompts: { ...headlessPrompts, confirmWrite },
      apis: { info: async () => response(remote), update },
    };

    await expect(onlineResource(input)).rejects.toMatchObject({ code: 'RESOURCE_INFO_SUBJECT_INVALID' });
    await expect(offlineResource(input)).rejects.toMatchObject({ code: 'RESOURCE_INFO_SUBJECT_INVALID' });
    await expect(validateOnline({ ...input, forTarget: 'online' })).rejects.toMatchObject({
      code: 'RESOURCE_INFO_SUBJECT_INVALID',
    });
    expect(update).not.toHaveBeenCalled();
    expect(confirmWrite).not.toHaveBeenCalled();
    expect(readFileSync(identityFile)).toEqual(before);
  });

  it.each([undefined, '1'])('FLCLI-76 类型为 %s 时不能从本地绑定推断线上类型', async (subjectType) => {
    await prepare();
    const remote = { ...remoteResource(4), subjectType };
    const update = vi.fn(async () => response({}));
    await expect(
      onlineResource({ cwd, homeDir, yes: true, apis: { info: async () => response(remote), update } }),
    ).rejects.toMatchObject({ code: 'RESOURCE_INFO_SUBJECT_INVALID' });
    expect(update).not.toHaveBeenCalled();
  });

  it('FLCLI-76 写后收到同 ID 同目标状态的合集时不得认领成功或重发', async () => {
    await prepare();
    const info = vi.fn().mockResolvedValueOnce(response(remoteResource(4)));
    info.mockResolvedValueOnce(response({ ...remoteResource(1, 4), resourceId: id }));
    const update = vi.fn(async () => response({}));
    await expect(onlineResource({ cwd, homeDir, yes: true, apis: { info, update } })).rejects.toMatchObject({
      code: 'SHELF_VERIFY_FAILED',
    });
    expect(update).toHaveBeenCalledExactlyOnceWith({ resourceId: id, status: 1 });
  });

  it.each(['env', 'identity', 'account'] as const)('写后或读回等待期间%s改变，不跨上下文认领成功', async (kind) => {
    await prepare();
    for (const point of ['after-write', 'after-read'] as const) {
      const identityFile = path.join(cwd, '.freelog', '1.json');
      const changeContext = async () => {
        if (kind === 'env') applyCliEnv({ flag: 'dev' });
        else if (kind === 'account') await logoutAccount({ cwd, homeDir });
        else {
          const identity = JSON.parse(readFileSync(identityFile, 'utf8'));
          identity.resourceId = '333333333333333333333333';
          writeFileSync(identityFile, JSON.stringify(identity));
        }
      };
      const remote = remoteResource(4);
      const info = vi.fn(async () => {
        if (point === 'after-read' && info.mock.calls.length === 2) await changeContext();
        return response(structuredClone(remote));
      });
      const update = vi.fn(async (body: Record<string, unknown>) => {
        Object.assign(remote, body);
        if (point === 'after-write') await changeContext();
        return response({});
      });
      await expect(
        onlineResource({ cwd, homeDir, visibility: 'unlisted', yes: true, apis: { info, update } }),
      ).rejects.toMatchObject({ code: 'SHELF_RESULT_UNKNOWN' });
      expect(update).toHaveBeenCalledTimes(1);
      expect(info).toHaveBeenCalledTimes(point === 'after-write' ? 1 : 2);
      expect(remote.status).toBe(8);
      if (kind === 'identity')
        expect(JSON.parse(readFileSync(identityFile, 'utf8')).resourceId).toBe('333333333333333333333333');
      // Reset only this test's controlled context for the second wait point; no host credentials are involved.
      applyCliEnv({ flag: 'test' });
      if (kind === 'account') await loginDomainWorkspace(cwd, homeDir);
      if (kind === 'identity') {
        const identity = JSON.parse(readFileSync(identityFile, 'utf8'));
        identity.resourceId = id;
        writeFileSync(identityFile, JSON.stringify(identity));
      }
      await expect(
        recoverShelf({
          cwd,
          homeDir,
          resourceId: id,
          apply: true,
          yes: true,
          info: async () => response(remote),
        }),
      ).resolves.toMatchObject({ actualStatus: 8, operations: [{ status: 'confirmed', cleared: true }] });
    }
  });

  it.each([
    { from: 4, visibility: 'unlisted' as const, expected: 8, changed: true },
    { from: 1, visibility: 'unlisted' as const, expected: 8, changed: true },
    { from: 8, visibility: 'public' as const, expected: 1, changed: true },
    { from: 8, visibility: 'unlisted' as const, expected: 8, changed: false },
  ])('单资源 $from→$expected：精确范围与幂等', async ({ from, visibility, expected, changed }) => {
    await prepare();
    const remote = remoteResource(from);
    const before = structuredClone(remote);
    const update = vi.fn(async (body: Record<string, unknown>) => {
      Object.assign(remote, body);
      return response({});
    });
    const input = {
      cwd,
      homeDir,
      yes: true,
      visibility,
      apis: { info: async () => response(structuredClone(remote)), update },
    };
    await expect(onlineResource(input)).resolves.toEqual({ resourceId: id, status: expected, changed });
    expect(update).toHaveBeenCalledTimes(changed ? 1 : 0);
    if (changed) expect(update).toHaveBeenCalledWith({ resourceId: id, status: expected });
    expect({ ...remote, status: before.status }).toEqual(before);
  });

  it('非公开资源下架只写4，不需要策略', async () => {
    await prepare();
    const remote = { ...remoteResource(8), policies: [] };
    const update = vi.fn(async (body: Record<string, unknown>) => {
      Object.assign(remote, body);
      return response({});
    });
    await expect(
      offlineResource({
        cwd,
        homeDir,
        yes: true,
        apis: { info: async () => response(structuredClone(remote)), update },
      }),
    ).resolves.toEqual({ resourceId: id, status: 4, changed: true });
    expect(update).toHaveBeenCalledWith({ resourceId: id, status: 4 });
  });

  it.each([
    { kind: 'resource', status: 8, latestVersion: '', policies: [{ status: 1 }], code: 'ONLINE_NO_VERSION' },
    { kind: 'resource', status: 8, latestVersion: '1.0.0', policies: [], code: 'ONLINE_NO_POLICY' },
    { kind: 'resource', status: 2, latestVersion: '1.0.0', policies: [{ status: 1 }], code: 'RESOURCE_FROZEN' },
    {
      kind: 'collection',
      status: 8,
      latestVersion: '',
      policies: [{ status: 1 }],
      code: 'COLLECTION_ONLINE_NO_VERSION',
    },
    { kind: 'collection', status: 8, latestVersion: '1.0.0', policies: [], code: 'COLLECTION_ONLINE_NO_POLICY' },
    { kind: 'collection', status: 2, latestVersion: '1.0.0', policies: [{ status: 1 }], code: 'COLLECTION_FROZEN' },
  ])('$kind目标已非公开或冻结仍核上架资格：$code', async ({ kind, status, latestVersion, policies, code }) => {
    await prepare();
    const remote = { ...remoteResource(status, kind === 'collection' ? 4 : 1), latestVersion, policies };
    const update = vi.fn(async () => response({}));
    const input = {
      cwd,
      homeDir,
      yes: true,
      visibility: 'unlisted' as const,
      selector: `id:${collectionId}`,
      apis: { info: async () => response(remote), update },
    };
    await expect(kind === 'collection' ? onlineCollection(input) : onlineResource(input)).rejects.toMatchObject({
      code,
    });
    expect(update).not.toHaveBeenCalled();
  });

  it.each(['resource', 'collection'] as const)('%s非公开上架按各自提交规则处理确认期间冻结', async (kind) => {
    await prepare();
    const remote = remoteResource(4, kind === 'collection' ? 4 : 1);
    const update = vi.fn(async () => ({ ret: 0, errCode: 9, data: null }));
    const input = {
      cwd,
      homeDir,
      visibility: 'unlisted' as const,
      selector: `id:${collectionId}`,
      prompts: {
        ...headlessPrompts,
        confirmWrite: async () => {
          remote.status = 2;
          return '已确认';
        },
      },
      apis: { info: async () => response(structuredClone(remote)), update },
    };
    await expect(kind === 'collection' ? onlineCollection(input) : onlineResource(input)).rejects.toMatchObject({
      code: kind === 'collection' ? 'COLLECTION_FROZEN' : 'PLATFORM_REQUEST_REJECTED',
    });
    expect(update).toHaveBeenCalledTimes(kind === 'collection' ? 0 : 1);
  });

  it('要求非公开但平台仍返回公开时，不能误报成功或自动重发', async () => {
    await prepare();
    const remote = remoteResource(4);
    const update = vi.fn(async () => {
      remote.status = 1;
      return response({});
    });
    await expect(
      onlineResource({
        cwd,
        homeDir,
        yes: true,
        visibility: 'unlisted',
        apis: { info: async () => response(structuredClone(remote)), update },
      }),
    ).rejects.toMatchObject({ code: 'SHELF_VERIFY_FAILED' });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it.each([
    { from: 4, visibility: 'unlisted' as const, expected: 8, changed: true },
    { from: 1, visibility: 'unlisted' as const, expected: 8, changed: true },
    { from: 8, visibility: 'public' as const, expected: 1, changed: true },
    { from: 8, visibility: 'unlisted' as const, expected: 8, changed: false },
  ])('合集 $from→$expected：使用同一资源状态接口', async ({ from, visibility, expected, changed }) => {
    await prepare();
    const remote = remoteResource(from, 4);
    const update = vi.fn(async (body: Record<string, unknown>) => {
      Object.assign(remote, body);
      return response({});
    });
    const input = {
      cwd,
      homeDir,
      selector: `id:${collectionId}`,
      yes: true,
      visibility,
      apis: { info: async () => response(structuredClone(remote)), update },
    };
    await expect(onlineCollection(input)).resolves.toEqual({ resourceId: collectionId, status: expected, changed });
    expect(update).toHaveBeenCalledTimes(changed ? 1 : 0);
    if (changed) expect(update).toHaveBeenCalledWith({ resourceId: collectionId, status: expected });
  });

  it('非公开资源可查询及修改资料，资料修改不夹带状态', async () => {
    await prepare();
    const remote = remoteResource(8);
    const info = async () => response(structuredClone(remote));
    await expect(readResourceDetails({ cwd, homeDir, source: id, apis: { info } })).resolves.toMatchObject({
      status: 8,
    });
    const update = vi.fn(async (body: Record<string, unknown>) => {
      Object.assign(remote, body);
      return response({});
    });
    await updateListing({ cwd, homeDir, yes: true, title: '修改标题', apis: { info, update } });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0]?.[0]).not.toHaveProperty('status');
    expect(remote.status).toBe(8);
  });

  it.each(['资源', '合集'] as const)('非公开%s不能停用最后一条启用策略', async (subject) => {
    const update = vi.fn(async () => response({}));
    const policies = [{ policyId: 'p1', policyName: '唯一策略', status: 1 }];
    await expect(
      togglePolicy({
        subject,
        resourceId: id,
        policyId: 'p1',
        on: false,
        resourceStatus: 8,
        policies,
        update,
        read: async () => policies,
        verifyCode: 'VERIFY_FAILED',
      }),
    ).rejects.toMatchObject({ code: 'POLICY_LAST_ENABLED' });
    expect(update).not.toHaveBeenCalled();
  });

  it('本人非公开资源仍可作为作者合集单品', () => {
    expect(parseCollectionItemSource(response(remoteResource(8)), { kind: 'id', value: id }, 7)).toEqual({
      resourceId: id,
      title: '范围测试',
      upcasts: [],
      version: '1.0.0',
    });
  });

  it('精确来源可查询非公开资源，但公共搜索不能泄漏非公开条目', async () => {
    await prepare();
    const resource = remoteResource(8);
    await expect(
      showMarketResource({ source: id, apis: { resourceInfo: async () => response(resource) } }),
    ).resolves.toMatchObject({ resourceId: id, status: 8 });
    const resourceList = vi.fn(async () => response({ dataList: [resource], totalItem: 1, skip: 0, limit: 50 }));
    await expect(searchMarket({ apis: { resourceList } })).rejects.toMatchObject({ code: 'MARKET_RESOURCE_INVALID' });
    expect(resourceList).toHaveBeenCalledWith(expect.objectContaining({ status: 1 }));
  });
});

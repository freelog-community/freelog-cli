import { terminalPrompts, terminalReporter } from '../../../src/adapters/terminalInteraction';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loginAccount } from '../../../src/domain/account/login';
import { logoutAccount } from '../../../src/domain/account/logout';
import { offlineCollection, onlineCollection } from '../../../src/domain/collection/shelf';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { createCollectionIdentity } from '../../../src/local/identity';

describe('合集独立上下架', () => {
  let cwd: string;
  let homeDir: string;
  let status: number;
  let latestVersion: string | undefined;
  let policies: Record<string, unknown>[];
  let rss: boolean;

  const info = async () => ({
    ret: 0,
    errCode: 0,
    data: {
      resourceId: 'collection_1',
      resourceName: 'alice/collection',
      resourceTypeCode: 'CT001',
      subjectType: [4],
      userId: 7,
      status,
      latestVersion,
      policies,
      ...(rss ? { feedUrl: 'https://example.test/feed.xml' } : {}),
    },
  });

  beforeEach(async () => {
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-collection-shelf-'));
    homeDir = mkdtempSync(path.join(tmpdir(), 'freelog-collection-shelf-home-'));
    status = 4;
    latestVersion = '1.0.0';
    policies = [{ policyId: 'policy_1', status: 1 }];
    rss = false;
    applyCliEnv({ flag: 'test' });
    await loginAccount({
      cwd,
      homeDir,
      loginName: 'alice',
      password: 'x',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 'token' } }),
    });
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
    resetEnvForTests();
  });

  it('online 只在已发布且有合集自身启用策略时写 status:1，并强制读回', async () => {
    const update = vi.fn(async (payload: Record<string, unknown>) => {
      status = Number(payload.status);
      return { data: {} };
    });
    await expect(
      onlineCollection({
        prompts: terminalPrompts,
        reporter: terminalReporter,
        cwd,
        homeDir,
        selector: 'id:collection_1',
        yes: true,
        apis: { info, update },
      }),
    ).resolves.toEqual({ resourceId: 'collection_1', status: 1, changed: true });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({ resourceId: 'collection_1', status: 1 });
  });

  it('online 不会替代发布或策略配置，任一门禁失败均零写入', async () => {
    const update = vi.fn(async () => ({ data: {} }));
    latestVersion = undefined;
    await expect(
      onlineCollection({
        prompts: terminalPrompts,
        reporter: terminalReporter,
        cwd,
        homeDir,
        selector: 'id:collection_1',
        yes: true,
        apis: { info, update },
      }),
    ).rejects.toMatchObject({ code: 'COLLECTION_ONLINE_NO_VERSION' });
    latestVersion = '1.0.0';
    policies = [];
    await expect(
      onlineCollection({
        prompts: terminalPrompts,
        reporter: terminalReporter,
        cwd,
        homeDir,
        selector: 'id:collection_1',
        yes: true,
        apis: { info, update },
      }),
    ).rejects.toMatchObject({ code: 'COLLECTION_ONLINE_NO_POLICY' });
    expect(update).not.toHaveBeenCalled();
  });

  it('online 的成功响应若未真实改状态则失败，不能以 HTTP 成功代替读回', async () => {
    const update = vi.fn(async () => ({ data: {} }));
    await expect(
      onlineCollection({
        prompts: terminalPrompts,
        reporter: terminalReporter,
        cwd,
        homeDir,
        selector: 'id:collection_1',
        yes: true,
        apis: { info, update },
      }),
    ).rejects.toMatchObject({ code: 'COLLECTION_SHELF_VERIFY_FAILED' });
    expect(update).toHaveBeenCalledWith({ resourceId: 'collection_1', status: 1 });
  });

  it('网络结果未知但状态读回已达目标时可确认；已上架幂等且不写', async () => {
    const uncertain = vi.fn(async () => {
      status = 1;
      throw new Error('connection reset');
    });
    await expect(
      onlineCollection({
        prompts: terminalPrompts,
        reporter: terminalReporter,
        cwd,
        homeDir,
        selector: 'id:collection_1',
        yes: true,
        apis: { info, update: uncertain },
      }),
    ).resolves.toEqual({ resourceId: 'collection_1', status: 1, changed: true });
    const update = vi.fn(async () => ({ data: {} }));
    await expect(
      onlineCollection({
        prompts: terminalPrompts,
        reporter: terminalReporter,
        cwd,
        homeDir,
        selector: 'id:collection_1',
        yes: true,
        apis: { info, update },
      }),
    ).resolves.toEqual({ resourceId: 'collection_1', status: 1, changed: false });
    expect(update).not.toHaveBeenCalled();
  });

  it('offline 幂等，写入后强制读回，且不依赖策略或最新版本', async () => {
    status = 1;
    latestVersion = undefined;
    policies = [];
    const update = vi.fn(async (payload: Record<string, unknown>) => {
      status = Number(payload.status);
      return { data: {} };
    });
    await expect(
      offlineCollection({
        prompts: terminalPrompts,
        reporter: terminalReporter,
        cwd,
        homeDir,
        selector: 'id:collection_1',
        yes: true,
        apis: { info, update },
      }),
    ).resolves.toEqual({ resourceId: 'collection_1', status: 4, changed: true });
    await expect(
      offlineCollection({
        prompts: terminalPrompts,
        reporter: terminalReporter,
        cwd,
        homeDir,
        selector: 'id:collection_1',
        yes: true,
        apis: { info, update },
      }),
    ).resolves.toEqual({ resourceId: 'collection_1', status: 4, changed: false });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({ resourceId: 'collection_1', status: 4 });
  });

  it('冻结或 RSS 合集在状态写入前拒绝，两个方向均不发送 update', async () => {
    const update = vi.fn(async () => ({ data: {} }));
    status = 2;
    await expect(
      onlineCollection({
        prompts: terminalPrompts,
        reporter: terminalReporter,
        cwd,
        homeDir,
        selector: 'id:collection_1',
        yes: true,
        apis: { info, update },
      }),
    ).rejects.toMatchObject({ code: 'COLLECTION_FROZEN' });
    await expect(
      offlineCollection({
        prompts: terminalPrompts,
        reporter: terminalReporter,
        cwd,
        homeDir,
        selector: 'id:collection_1',
        yes: true,
        apis: { info, update },
      }),
    ).rejects.toMatchObject({ code: 'COLLECTION_FROZEN' });
    status = 4;
    rss = true;
    await expect(
      onlineCollection({
        prompts: terminalPrompts,
        reporter: terminalReporter,
        cwd,
        homeDir,
        selector: 'id:collection_1',
        yes: true,
        apis: { info, update },
      }),
    ).rejects.toMatchObject({ code: 'COLLECTION_RSS_READONLY' });
    await expect(
      offlineCollection({
        prompts: terminalPrompts,
        reporter: terminalReporter,
        cwd,
        homeDir,
        selector: 'id:collection_1',
        yes: true,
        apis: { info, update },
      }),
    ).rejects.toMatchObject({ code: 'COLLECTION_RSS_READONLY' });
    expect(update).not.toHaveBeenCalled();
  });

  // M1: change each gate independently so an earlier rejection cannot hide a missing final check.
  const gateChanges = [
    { gate: 'owner', patch: { userId: 8 }, code: 'COLLECTION_NOT_OWNER' },
    { gate: 'frozen', patch: { status: 2 }, code: 'COLLECTION_FROZEN' },
    { gate: 'RSS', patch: { feedUrl: 'https://example.test/changed.xml' }, code: 'COLLECTION_RSS_READONLY' },
    { gate: 'version', patch: { latestVersion: '' }, code: 'COLLECTION_ONLINE_NO_VERSION' },
    { gate: 'policy', patch: { policies: [] }, code: 'COLLECTION_ONLINE_NO_POLICY' },
  ];
  const localSnapshot = (directory: string): unknown =>
    readdirSync(directory, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((entry) => {
        const file = path.join(directory, entry.name);
        return [entry.name, entry.isDirectory() ? localSnapshot(file) : readFileSync(file).toString('base64')];
      });
  const races = [
    ...(['second-read', 'confirmation'] as const).flatMap((stage) =>
      gateChanges.map((change) => ({ action: 'online' as const, stage, ...change })),
    ),
    ...gateChanges.slice(0, 3).map((change) => ({
      action: 'offline' as const,
      stage: 'confirmation' as const,
      ...change,
    })),
  ];
  it.each(races)(
    '$action $stage期间$gate变化，固定ID拒绝且零PUT/本地字节不变',
    async ({ action, stage, patch, code }) => {
      status = action === 'online' ? 4 : 1;
      createCollectionIdentity(cwd, {
        subject: 'collection',
        resourceId: 'collection_1',
        resourceName: 'alice/collection',
        name: 'collection',
        title: '保留身份缓存',
        typeCode: 'CT001',
        env: 'test',
      });
      writeFileSync(path.join(cwd, '.freelog', 'keep.form.json'), '{"description":"保留当前稿"}');
      writeFileSync(path.join(cwd, 'keep.bin'), Buffer.from([0, 255, 254]));
      const before = localSnapshot(cwd),
        homeBefore = localSnapshot(homeDir),
        requested: unknown[] = [];
      let changed = false;
      const read = vi.fn(async (params: Record<string, unknown>) => {
        requested.push(params.resourceIdOrName);
        if (stage === 'second-read' && read.mock.calls.length === 2) changed = true;
        const reply = await info();
        return { ...reply, data: { ...reply.data, ...(changed ? patch : {}) } };
      });
      const confirmWrite = vi.fn(async (preview: string) => {
        if (stage === 'confirmation') changed = true;
        return preview;
      });
      const update = vi.fn(async (payload: Record<string, unknown>) => {
        status = Number(payload.status);
        return { ret: 0, errCode: 0, data: {} };
      });
      const outcome = await (action === 'online' ? onlineCollection : offlineCollection)({
        cwd,
        homeDir,
        selector: 'name:alice/collection',
        yes: true,
        prompts: { ...terminalPrompts, confirmWrite },
        reporter: terminalReporter,
        apis: { info: read, update },
      }).catch((error: unknown) => error);
      expect(update).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({ code });
      expect(changed).toBe(true);
      expect(requested[0]).toBe('collection_1');
      expect(requested.slice(1).every((id) => id === 'collection_1')).toBe(true);
      expect(confirmWrite).toHaveBeenCalledTimes(stage === 'confirmation' ? 1 : 0);
      expect(localSnapshot(cwd)).toEqual(before);
      expect(localSnapshot(homeDir)).toEqual(homeBefore);
    },
  );

  const contextRaces = [
    ...(['first-read', 'second-read', 'confirmation'] as const).map((stage) => ({ action: 'online' as const, stage })),
    ...(['first-read', 'confirmation'] as const).map((stage) => ({ action: 'offline' as const, stage })),
  ].flatMap((race) => (['account', 'environment'] as const).map((context) => ({ ...race, context })));
  it.each(contextRaces)('$action $stage期间切换$context，不能在新上下文写同ID', async ({ action, stage, context }) => {
    status = action === 'online' ? 4 : 1;
    writeFileSync(path.join(cwd, 'keep.bin'), Buffer.from([0, 255, 254]));
    let owner = 7,
      changed = false,
      preserved = localSnapshot(cwd),
      preservedHome = localSnapshot(homeDir);
    const changeContext = async () => {
      changed = true;
      logoutAccount({ cwd, homeDir });
      if (context === 'environment') applyCliEnv({ flag: 'dev' });
      else owner = 8;
      await loginAccount({
        cwd,
        homeDir,
        loginName: 'alice',
        password: 'synthetic',
        loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: owner, username: 'alice', token: 'synthetic' } }),
      });
      // The simulated user's context change is retained; shelf may not add further local writes.
      preserved = localSnapshot(cwd);
      preservedHome = localSnapshot(homeDir);
    };
    const requested: unknown[] = [];
    const read = vi.fn(async (params: Record<string, unknown>) => {
      requested.push(params.resourceIdOrName);
      const reply = await info();
      const response = { ...reply, data: { ...reply.data, userId: owner } };
      if (
        (stage === 'first-read' && read.mock.calls.length === 1) ||
        (stage === 'second-read' && read.mock.calls.length === 2)
      )
        await changeContext();
      return response;
    });
    const confirmWrite = vi.fn(async (preview: string) => {
      if (stage === 'confirmation') await changeContext();
      return preview;
    });
    const update = vi.fn(async (payload: Record<string, unknown>) => {
      status = Number(payload.status);
      return { ret: 0, errCode: 0, data: {} };
    });
    const outcome = await (action === 'online' ? onlineCollection : offlineCollection)({
      cwd,
      homeDir,
      selector: 'id:collection_1',
      yes: true,
      prompts: { ...terminalPrompts, confirmWrite },
      reporter: terminalReporter,
      apis: { info: read, update },
    }).catch((error: unknown) => error);
    expect(update).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({ code: 'COLLECTION_TARGET_CHANGED' });
    expect(changed).toBe(true);
    expect(new Set(requested)).toEqual(new Set(['collection_1']));
    expect(localSnapshot(cwd)).toEqual(preserved);
    expect(localSnapshot(homeDir)).toEqual(preservedHome);
  });

  it('online确认拒绝保留取消原对象，零PUT且本地字节不变', async () => {
    const cancellation = Object.assign(new Error('已取消'), { code: 'FORM_CANCELLED' });
    const confirmWrite = vi.fn().mockRejectedValueOnce(cancellation);
    const update = vi.fn();
    const before = localSnapshot(cwd),
      homeBefore = localSnapshot(homeDir);
    await expect(
      onlineCollection({
        cwd,
        homeDir,
        selector: 'id:collection_1',
        yes: false,
        prompts: { ...terminalPrompts, confirmWrite },
        reporter: terminalReporter,
        apis: { info, update },
      }),
    ).rejects.toBe(cancellation);
    expect(confirmWrite).toHaveBeenCalledOnce();
    expect(update).not.toHaveBeenCalled();
    expect(localSnapshot(cwd)).toEqual(before);
    expect(localSnapshot(homeDir)).toEqual(homeBefore);
  });
});

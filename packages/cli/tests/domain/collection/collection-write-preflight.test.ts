import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loginAccount } from '../../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { updateCollectionListing } from '../../../src/domain/collection/listing';
import { setCollectionCollectRules } from '../../../src/domain/collection/collectRules';
import { headlessPrompts } from '../../../src/core/headlessInteraction';
import {
  createCollectionIdentity,
  identityFilePath,
  readCollectionIdentity,
  updateCollectionIdentity,
} from '../../../src/local/identity';

describe('合集确认等待后的写前事实核验', () => {
  let cwd: string;
  let homeDir: string;
  let remote: Record<string, unknown>;
  let rules: Record<string, unknown>;
  let dirtyDirectory: boolean;
  const info = async () => ({ ret: 0, errCode: 0, data: structuredClone(remote) });
  const page = (dirty: boolean) => ({
    ret: 0,
    errCode: 0,
    data: {
      skip: 0,
      limit: 100,
      totalItem: dirty ? 1 : 0,
      dataList: dirty
        ? [{ itemId: 'new-item', itemTitle: '外部添加', sortId: 1, mountResourceInfo: { resourceId: 'new-source' } }]
        : [],
    },
  });
  beforeEach(async () => {
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-collection-preflight-'));
    homeDir = mkdtempSync(path.join(tmpdir(), 'freelog-preflight-home-'));
    applyCliEnv({ flag: 'test' });
    await loginAccount({
      cwd,
      homeDir,
      loginName: 'alice',
      password: 'synthetic',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 'synthetic' } }),
    });
    createCollectionIdentity(cwd, {
      subject: 'collection',
      resourceId: 'collection_one',
      resourceName: 'alice/one',
      name: 'one',
      typeCode: 'CT001',
      title: '原标题',
      env: 'test',
    });
    remote = {
      resourceId: 'collection_one',
      resourceName: 'alice/one',
      resourceTypeCode: 'CT001',
      subjectType: [4],
      userId: 7,
      status: 0,
      serializeStatus: 0,
      resourceTitle: '原标题',
      intro: '原简介',
      tags: ['原标签'],
    };
    rules = { serializeStatus: 0, status: 0, conditionType: 1, filterConditions: [] };
    dirtyDirectory = false;
    writeFileSync(path.join(cwd, 'cover.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
    writeFileSync(
      path.join(cwd, 'rules.json'),
      JSON.stringify([{ field: 'title', operator: 'INCLUDES', value: '旅行' }]),
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    resetEnvForTests();
    rmSync(cwd, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
  });

  it.each([{ status: 2 }, { userId: 8 }, { resourceId: 'other' }, { resourceTypeCode: 'OTHER' }])(
    '资料确认后目标变化%j，零上传/PUT',
    async (patch) => {
      const update = vi.fn(async () => ({ ret: 0, errCode: 0, data: {} }));
      const uploadImage = vi.fn(async () => ({ ret: 0, errCode: 0, data: { url: 'https://example.test/upload.png' } }));
      const before = readFileSync(identityFilePath(cwd, 1));
      await expect(
        updateCollectionListing({
          cwd,
          homeDir,
          selector: 'id:collection_one',
          title: '新标题',
          cover: 'cover.png',
          prompts: {
            ...headlessPrompts,
            confirmWrite: async () => {
              Object.assign(remote, patch);
              return 'confirmed';
            },
          },
          apis: { info, update, uploadImage },
        }),
      ).rejects.toThrow();
      expect(uploadImage).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
      expect(readFileSync(identityFilePath(cwd, 1))).toEqual(before);
    },
  );

  it('封面上传等待后冻结，允许已上传图片但禁止PUT', async () => {
    const update = vi.fn(async () => ({ ret: 0, errCode: 0, data: {} }));
    const uploadImage = vi.fn(async () => {
      remote.status = 2;
      return { ret: 0, errCode: 0, data: { url: 'https://example.test/upload.png' } };
    });
    await expect(
      updateCollectionListing({
        cwd,
        homeDir,
        selector: 'id:collection_one',
        cover: 'cover.png',
        yes: true,
        apis: { info, update, uploadImage },
      }),
    ).rejects.toMatchObject({ code: 'COLLECTION_FROZEN' });
    expect(uploadImage).toHaveBeenCalledOnce();
    expect(update).not.toHaveBeenCalled();
  });

  it('标签编辑期间线上标签变化，不能覆盖新标签', async () => {
    const update = vi.fn(async () => ({ ret: 0, errCode: 0, data: {} }));
    const before = readFileSync(identityFilePath(cwd, 1));
    await expect(
      updateCollectionListing({
        cwd,
        homeDir,
        selector: 'id:collection_one',
        editTags: true,
        prompts: { ...headlessPrompts, isInteractive: () => true },
        editTagsInteraction: async () => {
          remote.tags = ['他人新增'];
          return ['我的修改'];
        },
        yes: true,
        apis: { info, update },
      }),
    ).rejects.toMatchObject({ code: 'COLLECTION_TAGS_CHANGED' });
    expect(remote.tags).toEqual(['他人新增']);
    expect(update).not.toHaveBeenCalled();
    expect(readFileSync(identityFilePath(cwd, 1))).toEqual(before);
  });

  it('规则确认后资源冻结，禁止POST', async () => {
    const setRules = vi.fn(async () => ({ ret: 0, errCode: 0, data: {} }));
    await expect(
      setCollectionCollectRules({
        cwd,
        homeDir,
        selector: 'id:collection_one',
        serialize: 'completed',
        prompts: {
          ...headlessPrompts,
          confirmWrite: async () => {
            remote.status = 2;
            return 'confirmed';
          },
        },
        apis: { info, getRules: async () => ({ ret: 0, errCode: 0, data: rules }), setRules },
      }),
    ).rejects.toMatchObject({ code: 'COLLECTION_FROZEN' });
    expect(setRules).not.toHaveBeenCalled();
  });

  it('规则确认期间旧规则改变，不能用旧隐式字段覆盖', async () => {
    const setRules = vi.fn(async () => ({ ret: 0, errCode: 0, data: {} }));
    await expect(
      setCollectionCollectRules({
        cwd,
        homeDir,
        selector: 'id:collection_one',
        serialize: 'completed',
        prompts: {
          ...headlessPrompts,
          confirmWrite: async () => {
            rules.conditionType = 2;
            return 'confirmed';
          },
        },
        apis: { info, getRules: async () => ({ ret: 0, errCode: 0, data: structuredClone(rules) }), setRules },
      }),
    ).rejects.toMatchObject({ code: 'COLLECTION_RULES_CHANGED' });
    expect(rules.conditionType).toBe(2);
    expect(setRules).not.toHaveBeenCalled();
  });

  it('开启自动收录确认期间增加手工目录，必须重新核全目录再拒绝', async () => {
    const setRules = vi.fn(async () => ({ ret: 0, errCode: 0, data: {} }));
    await expect(
      setCollectionCollectRules({
        cwd,
        homeDir,
        selector: 'id:collection_one',
        auto: 'all',
        rulesFile: 'rules.json',
        prompts: {
          ...headlessPrompts,
          confirmWrite: async () => {
            dirtyDirectory = true;
            return 'confirmed';
          },
        },
        apis: {
          info,
          getRules: async () => ({ ret: 0, errCode: 0, data: rules }),
          setRules,
          getPublishedItems: async () => page(false),
          getDraftItems: async () => page(dirtyDirectory),
        },
      }),
    ).rejects.toMatchObject({ code: 'COLLECTION_AUTO_DRAFT_DIRTY' });
    expect(setRules).not.toHaveBeenCalled();
  });

  it('规则读取等待期间冻结，最终目标检查必须在这些读取之后', async () => {
    let reads = 0;
    const setRules = vi.fn(async () => ({ ret: 0, errCode: 0, data: {} }));
    await expect(
      setCollectionCollectRules({
        cwd,
        homeDir,
        selector: 'id:collection_one',
        serialize: 'completed',
        yes: true,
        apis: {
          info,
          getRules: async () => {
            if (++reads === 2) remote.status = 2;
            return { ret: 0, errCode: 0, data: rules };
          },
          setRules,
        },
      }),
    ).rejects.toMatchObject({ code: 'COLLECTION_FROZEN' });
    expect(setRules).not.toHaveBeenCalled();
  });

  it('资料最后详情等待期间换绑，不能提交旧目标或覆盖新身份', async () => {
    let reads = 0;
    const update = vi.fn(async () => ({ ret: 0, errCode: 0, data: {} }));
    await expect(
      updateCollectionListing({
        cwd,
        homeDir,
        selector: 'id:collection_one',
        title: '新标题',
        yes: true,
        apis: {
          info: async () => {
            const value = await info();
            if (++reads === 2)
              updateCollectionIdentity(cwd, 1, {
                resourceId: 'collection_other',
                resourceName: 'alice/other',
                name: 'other',
              });
            return value;
          },
          update,
        },
      }),
    ).rejects.toMatchObject({ code: 'COLLECTION_TARGET_CHANGED' });
    expect(update).not.toHaveBeenCalled();
    expect(readCollectionIdentity(cwd, 1)).toMatchObject({ resourceId: 'collection_other', title: '原标题' });
  });

  it('资料已写入后的读回期间换绑，只报告收尾问题，不污染新身份或重发PUT', async () => {
    let reads = 0;
    const update = vi.fn(async (payload: Record<string, unknown>) => {
      Object.assign(remote, payload);
      return { ret: 0, errCode: 0, data: {} };
    });
    await expect(
      updateCollectionListing({
        cwd,
        homeDir,
        selector: 'id:collection_one',
        title: '新标题',
        yes: true,
        apis: {
          info: async () => {
            const value = await info();
            if (++reads === 3)
              updateCollectionIdentity(cwd, 1, {
                resourceId: 'collection_other',
                resourceName: 'alice/other',
                name: 'other',
              });
            return value;
          },
          update,
        },
      }),
    ).rejects.toMatchObject({ code: 'COLLECTION_LISTING_LOCAL_CHANGED' });
    expect(update).toHaveBeenCalledExactlyOnceWith({ resourceId: 'collection_one', resourceTitle: '新标题' });
    expect(remote.resourceTitle).toBe('新标题');
    expect(readCollectionIdentity(cwd, 1)).toMatchObject({ resourceId: 'collection_other', title: '原标题' });
  });
});

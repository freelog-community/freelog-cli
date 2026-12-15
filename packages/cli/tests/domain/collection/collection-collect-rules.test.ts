import { terminalPrompts, terminalReporter } from '../../../src/adapters/terminalInteraction';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loginAccount } from '../../../src/domain/account/login';
import { getCollectionCollectRules, setCollectionCollectRules } from '../../../src/domain/collection/collectRules';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { FUtil } from '../../../src/platform/api';

const cataloguePage = (items: unknown[]) => ({
  ret: 0,
  errCode: 0,
  data: { skip: 0, limit: 100, totalItem: items.length, dataList: items },
});
const catalogueItem = { itemId: 'i1', mountResourceInfo: { resourceId: 'r1' }, itemTitle: 'one', sortId: 1 };

describe('合集自动收录规则', () => {
  let cwd: string;
  let homeDir: string;
  const baseInfo = async () => ({
    ret: 0,
    errCode: 0,
    data: {
      resourceId: 'collection_1',
      resourceName: 'alice/collection',
      resourceTypeCode: 'COLLECTION_LEAF',
      subjectType: [4],
      userId: 7,
      status: 0,
    },
  });
  const current = { serializeStatus: 0, status: 0, conditionType: 1, filterConditions: [] } as const;

  function transitionFixture(serializeStatus: 0 | 1, status: 0 | 1) {
    let state = {
      serializeStatus,
      status,
      conditionType: 2 as const,
      filterConditions: [{ key: 'resourceTitle', limitOperatorType: 'INCLUDES', value: '教程' }],
    };
    const setRules = vi.fn(async (params: Record<string, unknown>) => {
      state = { ...state, ...params } as typeof state;
      return { ret: 0, errCode: 0, data: {} };
    });
    const getDraftItems = vi.fn(async () => cataloguePage([]));
    const getPublishedItems = vi.fn(async () => cataloguePage([]));
    return {
      input: { cwd, homeDir, selector: 'id:collection_1', yes: true },
      apis: {
        info: async () => {
          const info = await baseInfo();
          return { ...info, data: { ...info.data, serializeStatus: state.serializeStatus } };
        },
        getRules: async () => ({ ret: 0, errCode: 0, data: state }),
        setRules,
        getDraftItems,
        getPublishedItems,
      },
    };
  }

  beforeEach(async () => {
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-collection-rules-'));
    homeDir = mkdtempSync(path.join(tmpdir(), 'freelog-collection-rules-home-'));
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

  it.each([0, 1] as const)('完结时停用自动收录并保留条件，旧完结状态=%s', async (serializeStatus) => {
    const f = transitionFixture(serializeStatus, 1);
    const result = await setCollectionCollectRules({ ...f.input, serialize: 'completed', apis: f.apis });
    expect(result).toEqual({
      serializeStatus: 1,
      status: 0,
      conditionType: 2,
      filterConditions: [{ key: 'resourceTitle', limitOperatorType: 'INCLUDES', value: '教程' }],
    });
    expect(f.apis.setRules).toHaveBeenCalledExactlyOnceWith({ resourceId: 'collection_1', ...result });
    expect(f.apis.getDraftItems).not.toHaveBeenCalled();
  });

  it.each([0, 1] as const)('恢复连载不自动开启收录，包括异常旧开关=%s', async (status) => {
    const f = transitionFixture(1, status);
    const result = await setCollectionCollectRules({ ...f.input, serialize: 'serial', apis: f.apis });
    expect(result).toMatchObject({ serializeStatus: 0, status: 0, conditionType: 2 });
    expect(result.filterConditions).toEqual([{ key: 'resourceTitle', limitOperatorType: 'INCLUDES', value: '教程' }]);
  });

  it.each(['all', 'any'] as const)('完结与开启自动%s冲突，零请求', async (auto) => {
    const f = transitionFixture(0, 0);
    const info = vi.spyOn(f.apis, 'info');
    await expect(
      setCollectionCollectRules({ ...f.input, serialize: 'completed', auto, rulesFile: 'rules.json', apis: f.apis }),
    ).rejects.toMatchObject({ code: 'COLLECTION_COMPLETED_AUTO_CONFLICT' });
    expect(info).not.toHaveBeenCalled();
    expect(f.apis.setRules).not.toHaveBeenCalled();
  });

  it('原连载且已开启时只保存连载不误关自动', async () => {
    const f = transitionFixture(0, 1);
    const result = await setCollectionCollectRules({ ...f.input, serialize: 'serial', apis: f.apis });
    expect(result).toMatchObject({ serializeStatus: 0, status: 1, conditionType: 2 });
    expect(f.apis.getDraftItems).not.toHaveBeenCalled();
  });

  it('异常完结且开启时仅编辑规则会关闭自动并保存明确新条件', async () => {
    const f = transitionFixture(1, 1);
    writeFileSync(
      path.join(cwd, 'rules.json'),
      JSON.stringify([{ field: 'title', operator: 'INCLUDES', value: '新条件' }]),
    );
    const result = await setCollectionCollectRules({ ...f.input, rulesFile: 'rules.json', apis: f.apis });
    expect(result).toEqual({
      serializeStatus: 1,
      status: 0,
      conditionType: 2,
      filterConditions: [{ key: 'resourceTitle', limitOperatorType: 'INCLUDES', value: '新条件' }],
    });
    expect(f.apis.getDraftItems).not.toHaveBeenCalled();
  });

  it('已完结的合集不能仅开启自动，必须明确恢复连载', async () => {
    const f = transitionFixture(1, 0);
    writeFileSync(
      path.join(cwd, 'rules.json'),
      JSON.stringify([{ field: 'title', operator: 'INCLUDES', value: '教程' }]),
    );
    await expect(
      setCollectionCollectRules({ ...f.input, auto: 'all', rulesFile: 'rules.json', apis: f.apis }),
    ).rejects.toMatchObject({ code: 'COLLECTION_COMPLETED_AUTO_CONFLICT' });
    expect(f.apis.setRules).not.toHaveBeenCalled();
    expect(f.apis.getDraftItems).not.toHaveBeenCalled();
  });

  it.each([0, 1] as const)('明确恢复连载并提供自动规则时允许开启，原自动状态%s仍完整核对目录', async (status) => {
    const f = transitionFixture(1, status);
    writeFileSync(
      path.join(cwd, 'rules.json'),
      JSON.stringify([{ field: 'title', operator: 'INCLUDES', value: '教程' }]),
    );
    const result = await setCollectionCollectRules({
      ...f.input,
      serialize: 'serial',
      auto: 'all',
      rulesFile: 'rules.json',
      apis: f.apis,
    });
    expect(result).toMatchObject({ serializeStatus: 0, status: 1, conditionType: 1 });
    expect(f.apis.getDraftItems).toHaveBeenCalledTimes(2);
    expect(f.apis.getPublishedItems).toHaveBeenCalledTimes(2);
  });

  it('启用自动收录前比较全量已发布与草稿目录，并按 Console 规则映射写入和读回', async () => {
    writeFileSync(
      path.join(cwd, 'rules.json'),
      JSON.stringify([
        { field: 'title', operator: 'INCLUDES', value: '旅行' },
        { field: 'authIdentity', operator: 'STARTS_WITH', value: 'author' },
        { field: 'type', operator: 'EQUAL', value: 'RT003011' },
      ]),
    );
    const expected = {
      serializeStatus: 0,
      status: 1,
      conditionType: 2,
      filterConditions: [
        { key: 'resourceTitle', limitOperatorType: 'INCLUDES', value: '旅行' },
        { key: 'authIdentity', limitOperatorType: 'STARTS_WITH', value: 'alice/author' },
        { key: 'resourceTypeCode', limitOperatorType: 'EQUAL', value: 'RT003011' },
      ],
    } as const;
    let state: object = current;
    let payload: Record<string, unknown> | undefined;
    await expect(
      setCollectionCollectRules({
        prompts: terminalPrompts,
        reporter: terminalReporter,
        cwd,
        homeDir,
        selector: 'id:collection_1',
        auto: 'any',
        rulesFile: 'rules.json',
        yes: true,
        apis: {
          info: baseInfo,
          getRules: async () => ({ ret: 0, errCode: 0, data: state }),
          getPublishedItems: async () => cataloguePage([catalogueItem]),
          getDraftItems: async () => cataloguePage([catalogueItem]),
          getByCode: async () => ({
            ret: 0,
            errCode: 0,
            data: { code: 'RT003011', name: '图片', isTerminate: true, status: 1, subjectType: [1] },
          }),
          setRules: async (value) => {
            payload = value;
            state = expected;
            return { ret: 0, errCode: 0, data: {} };
          },
        },
      }),
    ).resolves.toEqual(expected);
    expect(payload).toEqual({ resourceId: 'collection_1', ...expected });
  });

  it('目录草稿尚未发布时拒绝开启自动收录，且不发送规则写入', async () => {
    writeFileSync(
      path.join(cwd, 'rules.json'),
      JSON.stringify([{ field: 'title', operator: 'INCLUDES', value: '旅行' }]),
    );
    let writes = 0;
    await expect(
      setCollectionCollectRules({
        prompts: terminalPrompts,
        reporter: terminalReporter,
        cwd,
        homeDir,
        selector: 'id:collection_1',
        auto: 'all',
        rulesFile: 'rules.json',
        yes: true,
        apis: {
          info: baseInfo,
          getRules: async () => ({ ret: 0, errCode: 0, data: current }),
          getPublishedItems: async () => cataloguePage([]),
          getDraftItems: async () => cataloguePage([catalogueItem]),
          setRules: async () => {
            writes += 1;
            return { data: {} };
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'COLLECTION_AUTO_DRAFT_DIRTY' });
    expect(writes).toBe(0);
  });

  it('平台对从未保存规则的合集返回 null 时按初始关闭状态读取', async () => {
    await expect(
      getCollectionCollectRules({
        prompts: terminalPrompts,
        reporter: terminalReporter,
        cwd,
        homeDir,
        selector: 'id:collection_1',
        apis: {
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: {
              resourceId: 'collection_1',
              resourceName: 'alice/collection',
              resourceTypeCode: 'T',
              subjectType: [4],
              userId: 7,
              status: 0,
              serializeStatus: 1,
            },
          }),
          getRules: async () => ({ ret: 0, errCode: 0, data: null }),
        },
      }),
    ).resolves.toEqual({ serializeStatus: 1, status: 0, conditionType: 1, filterConditions: [] });
  });

  it('C05.W01/W02 实际SDK的ret1/err0不能被相同状态救成成功；成功信封精确POST并读回', async () => {
    const adapter = FUtil.Axios.defaults.adapter,
      calls: unknown[] = [],
      unexpected: string[] = [];
    let fail = true;
    FUtil.configurePlatform({ getEnv: () => 'test', getAuthorization: () => undefined, getHeaders: () => ({}) });
    FUtil.Axios.defaults.adapter = async (config) => {
      calls.push({ method: config.method, url: config.url, data: JSON.parse(String(config.data)) });
      if (config.method !== 'post' || config.url !== '/v2/resources/catalogue/collection_1/items/collectRules') {
        unexpected.push('UNEXPECTED_RULE_ROUTE');
        throw new Error('UNEXPECTED_RULE_ROUTE');
      }
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: { ret: fail ? 1 : 0, errCode: 0, data: null },
      };
    };
    let infoReads = 0,
      ruleReads = 0;
    const apis = {
      info: async () => {
        infoReads++;
        return baseInfo();
      },
      getRules: async () => {
        ruleReads++;
        return { ret: 0, errCode: 0, data: current };
      },
    };
    const input = { cwd, homeDir, selector: 'id:collection_1', auto: 'off' as const, yes: true, apis };
    try {
      await expect(
        setCollectionCollectRules({ prompts: terminalPrompts, reporter: terminalReporter, ...input }),
      ).rejects.toMatchObject({ code: 'COLLECTION_RULES_WRITE_REJECTED' });
      expect(infoReads).toBe(3);
      expect(ruleReads).toBe(2);
      fail = false;
      await expect(
        setCollectionCollectRules({ prompts: terminalPrompts, reporter: terminalReporter, ...input }),
      ).resolves.toEqual(current);
      expect(infoReads).toBe(7);
      expect(ruleReads).toBe(5);
      expect(calls).toEqual(
        Array.from({ length: 2 }, () => ({
          method: 'post',
          url: '/v2/resources/catalogue/collection_1/items/collectRules',
          data: current,
        })),
      );
      expect(unexpected).toEqual([]);
    } finally {
      FUtil.Axios.defaults.adapter = adapter;
    }
  });
});

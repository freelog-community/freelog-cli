import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runCli } from '../../src/bin/program';
import * as metadata from '../../src/core/packageVersion';
import { loginAccount } from '../../src/domain/account/login';
import { authorizationConsoleUrl } from '../../src/domain/authorization/browser';
import { applyCliEnv, resetEnvForTests } from '../../src/domain/env';
import { getAuthSearchCwd, setAuthSearchCwd, setCredentialStoreForTests } from '../../src/local/auth';
import { FUtil } from '../../src/platform/api';
import { bootstrapPlatform } from '../../src/platform/bootstrap';

const adapterBefore = FUtil.Axios.defaults.adapter;
let cwd: string;
let previousAuthCwd: string;

beforeEach(() => {
  previousAuthCwd = getAuthSearchCwd();
  cwd = mkdtempSync(path.join(os.tmpdir(), 'freelog-env-routing-'));
  vi.spyOn(os, 'homedir').mockReturnValue(cwd);
  vi.stubEnv('FREELOG_ENV', undefined);
  bootstrapPlatform();
});

afterEach(() => {
  FUtil.Axios.defaults.adapter = adapterBefore;
  setAuthSearchCwd(previousAuthCwd);
  resetEnvForTests();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  rmSync(cwd, { recursive: true, force: true });
});

async function run(args: string[], installed = false) {
  const output: string[] = [];
  const error: string[] = [];
  const log = vi.spyOn(console, 'log').mockImplementation((text: string) => {
    output.push(text);
  });
  const stop = await runCli([...args, '--cwd', cwd, '--json'], {
    from: 'user',
    installed,
    writeOut: (text) => output.push(text),
    writeErr: (text) => error.push(text),
  }).finally(() => log.mockRestore());
  expect(error).toEqual([]);
  expect(output).toHaveLength(1);
  return { exit: stop, output: JSON.parse(output[0]!) };
}

it.each([
  ['--env', 'dev', 'type', 'list'],
  ['type', 'list', '--env=dev'],
  ['exhibit', 'add', 'example', '--env', 'test'],
])('已安装正式包拒绝环境选项 %j', async (...args) => {
  vi.spyOn(metadata, 'packageVersion').mockReturnValue('1.0.0');
  const adapter = vi.fn();
  FUtil.Axios.defaults.adapter = adapter;
  expect(await run(args, true)).toMatchObject({ exit: 2, output: { code: 'ENV_INVALID' } });
  expect(adapter).not.toHaveBeenCalled();
});

it.each(['dev', 'development', 'test'])('已安装正式包拒绝冲突的终端环境 %s', async (env) => {
  vi.spyOn(metadata, 'packageVersion').mockReturnValue('1.0.0');
  vi.stubEnv('FREELOG_ENV', env);
  const adapter = vi.fn();
  const get = vi.fn();
  setCredentialStoreForTests({ get, set: vi.fn(), delete: vi.fn() });
  FUtil.Axios.defaults.adapter = adapter;
  expect(await run(['type', 'list'], true)).toMatchObject({ exit: 2, output: { code: 'ENV_INVALID' } });
  expect(get).not.toHaveBeenCalled();
  expect(adapter).not.toHaveBeenCalled();
});

it.each([
  ['1.0.0', [], 'prod', 'https://api.freelog.cn'],
  ['1.0.0-rc.1', ['--env', 'dev'], 'dev', 'https://api.devfreelog.com'],
  ['1.0.0-dev.2', ['--env', 'dev'], 'dev', 'https://api.devfreelog.com'],
] as const)('已安装 %s 使用对应的 API 主机', async (version, args, env, host) => {
  vi.spyOn(metadata, 'packageVersion').mockReturnValue(version);
  await loginFixture(env);
  const adapter = vi.fn(async (config) => {
    expect(config.baseURL).toBe(host);
    return { config, status: 200, statusText: 'OK', headers: {}, data: { ret: 0, errCode: 0, data: [] } };
  });
  FUtil.Axios.defaults.adapter = adapter;
  expect(await run(['type', 'list', ...args], true)).toEqual({ exit: 0, output: [] });
  expect(adapter).toHaveBeenCalledTimes(1);
});

async function loginFixture(env: 'prod' | 'dev' | 'test') {
  applyCliEnv({ flag: env });
  await loginAccount({
    cwd,
    homeDir: cwd,
    loginName: 'alice',
    password: 'synthetic',
    loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 'synthetic' } }),
  });
}

it('未指定环境的密码登录请求生产，并保存生产选择器', async () => {
  const fetch = vi.fn(async () =>
    Response.json({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 'synthetic' } }),
  );
  vi.stubGlobal('fetch', fetch);
  applyCliEnv({});
  await expect(loginAccount({ cwd, homeDir: cwd, loginName: 'alice', password: 'synthetic' })).resolves.toMatchObject({
    env: 'prod',
  });
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    'https://api.freelog.cn/v2/passport/login',
    expect.objectContaining({ method: 'POST' }),
  );
  const requests: unknown[] = [];
  FUtil.Axios.defaults.adapter = async (config) => {
    requests.push({ host: config.baseURL, authorization: config.headers.get('Authorization') });
    return { config, status: 200, statusText: 'OK', headers: {}, data: { ret: 0, errCode: 0, data: [] } };
  };
  expect(await run(['type', 'list'])).toEqual({ exit: 0, output: [] });
  expect(requests).toEqual([{ host: 'https://api.freelog.cn', authorization: 'synthetic' }]);
});

it.each([
  { title: '无环境配置', args: [], variable: undefined, env: 'prod', host: 'https://api.freelog.cn' },
  {
    title: 'prod 覆盖 dev 环境变量',
    args: ['--env', 'prod'],
    variable: 'dev',
    env: 'prod',
    host: 'https://api.freelog.cn',
  },
  { title: '显式 dev', args: ['--env', 'dev'], variable: undefined, env: 'dev', host: 'https://api.devfreelog.com' },
  {
    title: 'dev 覆盖 test 环境变量',
    args: ['--env', 'dev'],
    variable: 'test',
    env: 'dev',
    host: 'https://api.devfreelog.com',
  },
  {
    title: '显式 test',
    args: ['--env', 'test'],
    variable: undefined,
    env: 'test',
    host: 'https://api.testfreelog.com',
  },
  { title: '显式 test 环境变量', args: [], variable: 'test', env: 'test', host: 'https://api.testfreelog.com' },
  { title: '显式 dev 环境变量', args: [], variable: 'dev', env: 'dev', host: 'https://api.devfreelog.com' },
] as const)('$title 向预期 API 主机发送一次只读请求', async ({ args, variable, env, host }) => {
  await loginFixture(env);
  vi.stubEnv('FREELOG_ENV', variable);
  const requests: Array<{ host: string | undefined; method: string | undefined; url: string | undefined }> = [];
  FUtil.Axios.defaults.adapter = async (config) => {
    requests.push({ host: config.baseURL, method: config.method, url: config.url });
    return { config, status: 200, statusText: 'OK', headers: {}, data: { ret: 0, errCode: 0, data: [] } };
  };
  expect(await run(['type', 'list', ...args])).toEqual({ exit: 0, output: [] });
  expect(requests).toEqual([{ host, method: 'get', url: '/v2/resources/types/listSimpleByGroup' }]);
});

it('默认生产查询遇到旧 dev 选择器，在凭据库与网络前拒绝', async () => {
  await loginFixture('dev');
  const get = vi.fn();
  setCredentialStoreForTests({ get, set: vi.fn(), delete: vi.fn() });
  const adapter = vi.fn(async () => {
    throw new Error('Unexpected synthetic request');
  });
  FUtil.Axios.defaults.adapter = adapter;
  const result = await run(['type', 'list']);
  expect(result).toMatchObject({
    exit: 3,
    output: { code: 'AUTH_ENV_MISMATCH', message: expect.stringContaining('本次是 prod') },
  });
  // 直接走 SDK 请求时也必须复验，不能依赖领域用例先调用 requireAuth。
  await expect(FUtil.Axios.get('/v2/resources/types/listSimpleByGroup')).rejects.toMatchObject({
    code: 'AUTH_ENV_MISMATCH',
  });
  expect(get).not.toHaveBeenCalled();
  expect(adapter).not.toHaveBeenCalled();
});

it.each([
  ['prod', 'https://console.freelog.cn'],
  ['dev', 'https://console.devfreelog.com'],
  ['test', 'https://console.testfreelog.com'],
] as const)('授权指引使用 %s 对应的 Console', (env, consoleUrl) => {
  expect(authorizationConsoleUrl(env)).toBe(consoleUrl);
});

it('默认生产可创建节点并查看本人存储空间，SDK 请求走生产主机', async () => {
  await loginFixture('prod');
  const bucket = { bucketName: 'my-space', bucketType: 1, userId: 7, createDate: '2026-12-11T00:00:00.000Z' };
  const plan = { nodeTitle: 'Title', nodeName: 'myNode', nodeDomain: 'my-node' };
  const node = { ...plan, nodeId: 99, ownerUserId: 7, status: 1 };
  let created = false;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const requests: string[] = [];
  FUtil.Axios.defaults.adapter = async (config) => {
    expect(config.baseURL).toBe('https://api.freelog.cn');
    const request = `${config.method} ${config.url}`;
    requests.push(request);
    let data: unknown;
    switch (request) {
      case 'get /v2/nodes':
        data = { dataList: [], totalItem: 0 };
        break;
      case 'get /v2/nodes/detail':
        data = created ? node : null;
        break;
      case 'post /v2/nodes':
        expect(JSON.parse(config.data)).toEqual(plan);
        created = true;
        data = node;
        break;
      case 'get /v2/storages/buckets':
        data = [bucket];
        break;
      default:
        throw new Error(`Unexpected synthetic request ${request}`);
    }
    return { config, status: 200, statusText: 'OK', headers: {}, data: { ret: 0, errCode: 0, data } };
  };
  const args = ['node', 'create', '--title', 'Title', '--name', 'myNode', '--domain', 'my-node'];
  expect(await run([...args, '--confirm-create', 'myNode'])).toEqual({ exit: 0, output: node });
  expect(await run(['storage', 'bucket', 'list'])).toEqual({ exit: 0, output: [bucket] });
  expect(requests.filter((request) => request.startsWith('post '))).toEqual(['post /v2/nodes']);
  expect(requests.at(-1)).toBe('get /v2/storages/buckets');
});

const signingArgs = ['exhibit', 'add', 'source', '--node', '123', '--name', 'sample', '--sign-policy', 'source=free'];

function mockSigningPlatform(subjectType: 1 | 4, baseUpcastResources: unknown[] = []) {
  const create = vi.fn((_body: unknown) => ({ presentableId: 'new-exhibit' }));
  FUtil.Axios.defaults.adapter = async (config) => {
    expect(config.baseURL).toBe('https://api.freelog.cn');
    expect(config.headers.get('Authorization')).toBe('synthetic');
    const request = `${config.method} ${config.url}`;
    let data: unknown;
    switch (request) {
      case 'get /v2/nodes/123':
        data = { nodeId: 123, nodeName: 'my-node', nodeTitle: '我的节点', ownerUserId: 7 };
        break;
      case 'get /v2/resources/source':
        data = {
          resourceId: 'source',
          resourceName: 'alice/source',
          resourceTitle: '来源资源',
          subjectType,
          resourceTypeCode: 'RT005001',
          latestVersion: '2.0.0',
          policies: [{ policyId: 'free', policyName: '免费策略', policyText: 'FOR PUBLIC', status: 1 }],
          baseUpcastResources,
        };
        break;
      case 'get /v2/resources/source/versions':
        data = [{ resourceId: 'source', version: '2.0.0' }];
        break;
      case 'get /v2/presentables/list':
        data = [];
        break;
      case 'get /v2/resources/types/getInfoByCode':
        data = { presentableConfig: { versionShowMode: 0 } };
        break;
      case 'get /v2/presentables/detail':
        data = null;
        break;
      case 'post /v2/presentables':
        data = create(JSON.parse(config.data));
        break;
      default:
        throw new Error(`Unexpected synthetic request ${request}`);
    }
    return { config, status: 200, statusText: 'OK', headers: {}, data: { ret: 0, errCode: 0, data } };
  };
  return create;
}

it.each([
  [1, '2.0.0'],
  [4, '1.0.0'],
] as const)('正式包向生产节点签入来源类型 %i，使用版本 %s', async (subjectType, version) => {
  vi.spyOn(metadata, 'packageVersion').mockReturnValue('1.0.0');
  await loginFixture('prod');
  const create = mockSigningPlatform(subjectType);
  expect(await run([...signingArgs, '--yes'], true)).toMatchObject({
    exit: 0,
    output: { exhibitId: 'new-exhibit', nodeId: 123, resourceId: 'source', version, reused: false },
  });
  expect(create).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      nodeId: 123,
      resourceId: 'source',
      version,
      batchSignContracts: [{ resourceId: 'source', subjectType, policyIds: ['free'] }],
    }),
  );
});

it('生产签入遇到必要上抛时指向生产 Console，并且不创建展品', async () => {
  vi.spyOn(metadata, 'packageVersion').mockReturnValue('1.0.0');
  await loginFixture('prod');
  const create = mockSigningPlatform(1, [{ resourceId: 'upstream' }]);
  expect(await run([...signingArgs, '--yes'], true)).toMatchObject({
    output: {
      code: 'AUTH_SCENE_BROWSER_REQUIRED',
      message: expect.stringContaining('https://console.freelog.cn/node'),
    },
  });
  expect(create).not.toHaveBeenCalled();
});

it('正式包签入无法使用 dev 的登录选择器', async () => {
  vi.spyOn(metadata, 'packageVersion').mockReturnValue('1.0.0');
  await loginFixture('dev');
  const get = vi.fn();
  const adapter = vi.fn();
  setCredentialStoreForTests({ get, set: vi.fn(), delete: vi.fn() });
  FUtil.Axios.defaults.adapter = adapter;
  expect(await run([...signingArgs, '--yes'], true)).toMatchObject({ exit: 3, output: { code: 'AUTH_ENV_MISMATCH' } });
  expect(get).not.toHaveBeenCalled();
  expect(adapter).not.toHaveBeenCalled();
});

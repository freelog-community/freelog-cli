import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runCli } from '../../src/bin/program';
import { loginAccount } from '../../src/domain/account/login';
import { logoutAccount } from '../../src/domain/account/logout';
import { resetEnvForTests } from '../../src/domain/env';
import { getAuthSearchCwd, setAuthSearchCwd } from '../../src/local/auth';
import { draftFilePath } from '../../src/local/draft';
import { createIdentity, identityFilePath, listIdentities } from '../../src/local/identity';
import { lockFilePath } from '../../src/local/lock';
import { FUtil } from '../../src/platform/api';
import { bootstrapPlatform } from '../../src/platform/bootstrap';
import { loginDomainWorkspace } from '../helpers/domain-workspace';

const { AxiosError } = createRequire(new URL('../../../tools-lib/package.json', import.meta.url))('axios');
const originalAdapter = FUtil.Axios.defaults.adapter;
const resourceId = 'a'.repeat(24);
const resourceName = 'alice/sample';
const type = { code: 'RT005001', name: '图片', status: 1, subjectType: 1, isTerminate: true };
const resource = {
  resourceId,
  resourceName,
  resourceTypeCode: type.code,
  resourceTitle: '样本',
  subjectType: 1,
  userId: 7,
  intro: '',
  tags: [],
  coverImages: [],
  status: 0,
  latestVersion: '',
};
const create = ['create', '--title', '样本', '--name', 'sample', '--type', type.code, '--artifact', 'sample.png'];
let cwd: string, homeDir: string, previousAuthCwd: string;

beforeEach(async () => {
  previousAuthCwd = getAuthSearchCwd();
  cwd = mkdtempSync(path.join(os.tmpdir(), 'freelog-create-case-'));
  homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-create-home-'));
  vi.spyOn(os, 'homedir').mockReturnValue(homeDir);
  await loginDomainWorkspace(cwd, homeDir);
  bootstrapPlatform();
  writeFileSync(path.join(cwd, 'sample.png'), 'isolated fixture');
});
afterEach(() => {
  FUtil.Axios.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
  setAuthSearchCwd(previousAuthCwd);
  resetEnvForTests();
  rmSync(cwd, { recursive: true, force: true });
  rmSync(homeDir, { recursive: true, force: true });
});

async function command(args: string[], json = true) {
  const out: string[] = [],
    err: string[] = [];
  const logger = vi.spyOn(console, 'log').mockImplementation((message: string) => {
    out.push(message);
  });
  const status = await runCli([...args, '--yes', ...(json ? ['--json'] : []), '--env', 'test', '--cwd', cwd], {
    from: 'user',
    writeOut: (s) => out.push(s),
    writeErr: (s) => err.push(s),
  }).finally(() => logger.mockRestore());
  expect(err).toEqual([]);
  expect(out).toHaveLength(1);
  return { status, data: json ? JSON.parse(out[0]) : out[0] };
}

function serve(
  createReply: () => unknown,
  lookup: () => unknown = () => null,
  replies: { nameLookup?: () => unknown; typeDetail?: () => unknown } = {},
) {
  const post = vi.fn(createReply);
  FUtil.Axios.defaults.adapter = async (config) => {
    let data: unknown;
    if (config.method === 'post' && config.url === '/v2/resources') data = await post();
    else if (config.method === 'get' && config.url === '/v2/resources/types/getInfoByCode')
      data = replies.typeDetail?.() ?? { ret: 0, errCode: 0, data: type };
    else if (config.method === 'get' && config.url === `/v2/resources/${encodeURIComponent(resourceName)}`)
      data = replies.nameLookup ? await replies.nameLookup() : { ret: 0, errCode: 0, data: await lookup() };
    else throw new Error('Unexpected synthetic route');
    return { config, status: 200, statusText: 'OK', headers: {}, data };
  };
  return post;
}

it('C1 远端创建后丢失回执，单次提交、保留身份，再查回和绑定', async () => {
  createIdentity(cwd, { subject: 'resource', typeCode: type.code, filePath: 'sample.png' });
  const before = readFileSync(identityFilePath(cwd, 1));
  let created = false;
  const post = serve(
    () => {
      created = true;
      throw new AxiosError('SYNTHETIC_PRIVATE_DIAGNOSTIC', 'ECONNRESET');
    },
    () => (created ? resource : null),
  );
  const result = await command(create);
  expect(result).toMatchObject({
    status: 6,
    data: { code: 'CREATE_RESULT_UNKNOWN', category: 'result_unknown', outcome: 'unknown' },
  });
  expect(result.data.message).toContain(resourceName);
  expect(result.data.message).not.toContain('SYNTHETIC');
  expect(readFileSync(identityFilePath(cwd, 1))).toEqual(before);
  expect(await command(['resource', 'show', resourceName])).toMatchObject({ status: 0, data: { resourceId } });
  expect(readFileSync(identityFilePath(cwd, 1))).toEqual(before);
  expect(await command(['bind', resourceName, '--artifact', 'sample.png'], false)).toMatchObject({
    status: 0,
    data: 'bind 成功，可用 status 查看',
  });
  expect(listIdentities(cwd)).toMatchObject([{ resourceId, resourceName, filePath: 'sample.png' }]);
  expect(existsSync(draftFilePath(cwd, 1))).toBe(false);
  expect(post).toHaveBeenCalledOnce();
});

it.each([
  [9, 5, 'CREATE_REJECTED'],
  [30, 3, 'PLATFORM_UNAUTHORIZED'],
])('C2 明确业务拒绝 %s', async (errCode, exit, code) => {
  const post = serve(() => ({ ret: 0, errCode, msg: '当前资源创建条件未满足', data: { resourceId } }));
  const result = await command(create);
  expect(result).toMatchObject({ status: exit, data: { code, outcome: 'error' } });
  if (errCode === 9) expect(result.data.message).toBe('当前资源创建条件未满足');
  expect(listIdentities(cwd)).toEqual([]);
  expect(post).toHaveBeenCalledOnce();
});

it.each([{}, { ...resource, resourceName: 'alice/other' }, { ...resource, resourceId: 'undefined' }])(
  'C3 无法核对创建回执时保留现场',
  async (data) => {
    const post = serve(() => ({ ret: 0, errCode: 0, data }));
    expect(await command(create)).toMatchObject({ status: 6, data: { code: 'CREATE_RESULT_UNKNOWN' } });
    expect(listIdentities(cwd)).toEqual([]);
    expect(post).toHaveBeenCalledOnce();
  },
);

it('C4 成功回执期间本地身份发生变化，返回线上 ID 并保留新身份', async () => {
  const post = serve(() => {
    createIdentity(cwd, { subject: 'resource', typeCode: type.code, filePath: 'sample.png' });
    return { ret: 0, errCode: 0, data: resource };
  });
  const result = await command(create);
  expect(result).toMatchObject({ status: 1, data: { code: 'CREATE_LOCAL_STATE_FAILED' } });
  expect(result.data.message).toContain(resourceId);
  expect(listIdentities(cwd)).toHaveLength(1);
  expect(listIdentities(cwd)[0].resourceId).toBeUndefined();
  expect(post).toHaveBeenCalledOnce();
});

it('C5 查重成功信封的空对象不能证明名称可用', async () => {
  const post = serve(
    () => ({ ret: 0, errCode: 0, data: resource }),
    () => ({}),
  );
  expect(await command(create)).toMatchObject({ status: 1, data: { code: 'CREATE_LOOKUP_FAILED' } });
  expect(post).not.toHaveBeenCalled();
  expect(listIdentities(cwd)).toEqual([]);
});

it.each([
  { errCode: 10001, status: 1, code: 'CREATE_LOOKUP_FAILED', category: 'other', message: '名称查重服务暂不可用' },
  {
    errCode: 30,
    status: 3,
    code: 'PLATFORM_UNAUTHORIZED',
    category: 'auth',
    message: '登录状态无效或已过期，请重新登录',
  },
])('FLCLI-85 名称查询拒绝 $errCode 不提交创建或改本地身份', async ({ errCode, status, code, category, message }) => {
  createIdentity(cwd, { subject: 'resource', typeCode: type.code, filePath: 'sample.png' });
  const before = readFileSync(identityFilePath(cwd, 1));
  const nameLookup = vi.fn(() => ({ ret: 1, errCode, msg: '名称查重服务暂不可用', data: null }));
  const post = serve(() => ({ ret: 0, errCode: 0, data: resource }), undefined, { nameLookup });

  expect(await command(create)).toEqual({ status, data: { code, message, category, outcome: 'error' } });
  expect(nameLookup).toHaveBeenCalledOnce();
  expect(post).not.toHaveBeenCalled();
  expect(readFileSync(identityFilePath(cwd, 1))).toEqual(before);
  expect(existsSync(draftFilePath(cwd, 1))).toBe(false);
});

it.each(['code', 'isTerminate', 'status', 'subjectType'] as const)(
  'FLCLI-86 类型详情缺少 %s 时不查重、不提交、不落身份',
  async (field) => {
    const partial: Partial<typeof type> = { ...type };
    delete partial[field];
    const typeDetail = vi.fn(() => ({ ret: 0, errCode: 0, data: partial }));
    const nameLookup = vi.fn(() => ({ ret: 0, errCode: 0, data: null }));
    const post = serve(() => ({ ret: 0, errCode: 0, data: resource }), undefined, { typeDetail, nameLookup });

    expect(await command(create)).toMatchObject({
      status: 1,
      data: { code: 'TYPE_RESPONSE_INVALID', category: 'other', outcome: 'error' },
    });
    expect(typeDetail).toHaveBeenCalledOnce();
    expect(nameLookup).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
    expect(listIdentities(cwd)).toEqual([]);
  },
);

it.each(['unknown', 'created'])('C6 锁清理失败时保留已判定的远端结果 %s', async (outcome) => {
  const post = serve(() => {
    const lock = lockFilePath(cwd);
    unlinkSync(lock);
    mkdirSync(lock); // A directory cannot be removed by the lock's unlink operation.
    if (outcome === 'unknown') throw new AxiosError('SYNTHETIC_DROP', 'ECONNRESET');
    return { ret: 0, errCode: 0, data: resource };
  });
  const result = await command(create);
  if (outcome === 'unknown') {
    expect(result).toMatchObject({ status: 6, data: { code: 'CREATE_RESULT_UNKNOWN' } });
    expect(listIdentities(cwd)).toEqual([]);
  } else {
    expect(result).toMatchObject({ status: 1, data: { code: 'CREATE_LOCAL_STATE_FAILED' } });
    expect(result.data.message).toContain(resourceId);
    expect(listIdentities(cwd)).toMatchObject([{ resourceId }]);
  }
  expect(post).toHaveBeenCalledOnce();
  expect(existsSync(draftFilePath(cwd, 1))).toBe(false);
});

it.each(['lookup', 'post'])('C7 在 %s 等待期间切换工程账号，不写入原身份', async (phase) => {
  createIdentity(cwd, { subject: 'resource', typeCode: type.code, filePath: 'sample.png' });
  const before = readFileSync(identityFilePath(cwd, 1));
  const switchAccount = async () => {
    logoutAccount({ cwd, homeDir });
    await loginAccount({
      cwd,
      homeDir,
      loginName: 'bob',
      password: 'synthetic',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 8, username: 'bob', token: 'synthetic' } }),
    });
  };
  const post = serve(
    async () => {
      if (phase === 'post') await switchAccount();
      return { ret: 0, errCode: 0, data: resource };
    },
    async () => {
      if (phase === 'lookup') await switchAccount();
      return null;
    },
  );
  const result = await command(create);
  expect(result).toMatchObject({
    status: 1,
    data: { code: phase === 'lookup' ? 'RESOURCE_CONTEXT_CHANGED' : 'CREATE_LOCAL_STATE_FAILED' },
  });
  if (phase === 'post') expect(result.data.message).toContain(resourceId);
  expect(post).toHaveBeenCalledTimes(phase === 'lookup' ? 0 : 1);
  expect(readFileSync(identityFilePath(cwd, 1))).toEqual(before);
});

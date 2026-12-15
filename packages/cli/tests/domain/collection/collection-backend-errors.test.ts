/** UE08：后端拒绝必须保留原因；真正未知仍保留原保护，不发送后继写入。 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { loginAccount } from '../../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { ApiResponseError } from '../../../src/platform/api';
import { createCollection } from '../../../src/domain/collection/create';
import { updateCollectionListing } from '../../../src/domain/collection/listing';
import { setCollectionCollectRules } from '../../../src/domain/collection/collectRules';
import { getCollectionTypeInfo } from '../../../src/domain/collection/resourceTypes';
import { verifyCollectionResourceContracts } from '../../../src/domain/collection/contracts';
import { loadCollectionSystemRules } from '../../../src/domain/collection/systemAttributes';

let cwd: string, homeDir: string;
const ok = (data: unknown) => ({ ret: 0, errCode: 0, data });
const denied = () => ({
  ret: 0,
  errCode: 2,
  msg: '该合集当前不允许修改，请联系平台',
  data: { resourceId: 'must-not-be-used' },
});
const sdkDenied = () => new ApiResponseError('private diagnostic', denied(), 2);
const { AxiosError } = createRequire(new URL('../../../../tools-lib/package.json', import.meta.url))('axios');
const info = () =>
  ok({
    resourceId: 'collection_1',
    resourceName: 'alice/collection',
    resourceTypeCode: 'CT001',
    subjectType: [4],
    userId: 7,
    status: 0,
    resourceTitle: '原标题',
    intro: '原简介',
    tags: [],
    serializeStatus: 0,
  });
const typeApis = {
  resourceTypes: async () => ok([{ code: 'CT001', name: '合集', isTerminate: true, status: 1, subjectType: [4] }]),
  getByCode: async () => ok({ code: 'CT001', name: '合集', isTerminate: true, status: 1, subjectType: [4] }),
};
function snapshot(root: string): unknown[] {
  return readdirSync(root, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((entry) => [
      entry.name,
      entry.isDirectory()
        ? snapshot(path.join(root, entry.name))
        : readFileSync(path.join(root, entry.name)).toString('base64'),
    ]);
}
beforeEach(async () => {
  cwd = mkdtempSync(path.join(os.tmpdir(), 'freelog-collection-errors-'));
  homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-collection-errors-home-'));
  applyCliEnv({ flag: 'test' });
  await loginAccount({
    cwd,
    homeDir,
    loginName: 'alice',
    password: 'synthetic',
    loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 'synthetic' } }),
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  resetEnvForTests();
  rmSync(cwd, { recursive: true, force: true });
  rmSync(homeDir, { recursive: true, force: true });
});

it.each(['response', 'sdk'] as const)('创建合集%s明确失败时展示msg，不保存坏data、不继续读回', async (mode) => {
  const create = vi.fn(async () => {
    if (mode === 'sdk') throw sdkDenied();
    return denied();
  });
  const before = snapshot(cwd);
  await expect(
    createCollection({
      cwd,
      homeDir,
      yes: true,
      name: 'new',
      title: '新合集',
      type: 'CT001',
      apis: { ...typeApis, info: async () => ok(null), create },
    }),
  ).rejects.toMatchObject({
    code: 'COLLECTION_CREATE_REJECTED',
    message: expect.stringContaining('该合集当前不允许修改，请联系平台'),
  });
  expect(create).toHaveBeenCalledTimes(1);
  expect(snapshot(cwd)).toEqual(before);
});

it('创建合集连接中断仍未知，保留原现场且不重发', async () => {
  const before = snapshot(cwd);
  const create = vi.fn(async () => {
    throw new Error('synthetic network interruption');
  });
  await expect(
    createCollection({
      cwd,
      homeDir,
      yes: true,
      name: 'new',
      title: '新合集',
      type: 'CT001',
      apis: { ...typeApis, info: async () => ok(null), create },
    }),
  ).rejects.toMatchObject({ code: 'COLLECTION_CREATE_RESULT_UNKNOWN' });
  expect(create).toHaveBeenCalledTimes(1);
  expect(snapshot(cwd)).toEqual(before);
});

it.each(['response', 'sdk'] as const)('资料更新%s明确拒绝显示原因且不同步标题/发第二次PUT', async (mode) => {
  const before = snapshot(cwd),
    read = vi.fn(async () => info());
  const update = vi.fn(async () => {
    if (mode === 'sdk') throw sdkDenied();
    return denied();
  });
  await expect(
    updateCollectionListing({
      cwd,
      homeDir,
      selector: 'id:collection_1',
      title: '新标题',
      yes: true,
      apis: { info: read, update },
    }),
  ).rejects.toMatchObject({
    code: 'COLLECTION_LISTING_WRITE_REJECTED',
    message: expect.stringContaining('该合集当前不允许修改，请联系平台'),
  });
  expect(update).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(2);
  expect(snapshot(cwd)).toEqual(before);
});

it.each(['response', 'sdk'] as const)('收录规则%s明确拒绝显示原因，仍不改本地现场', async (mode) => {
  const before = snapshot(cwd);
  const setRules = vi.fn(async () => {
    if (mode === 'sdk') throw sdkDenied();
    return denied();
  });
  await expect(
    setCollectionCollectRules({
      cwd,
      homeDir,
      selector: 'id:collection_1',
      serialize: 'completed',
      yes: true,
      apis: {
        info: async () => info(),
        getRules: async () => ok({ serializeStatus: 0, status: 0, conditionType: 1, filterConditions: [] }),
        setRules,
      },
    }),
  ).rejects.toMatchObject({
    code: 'COLLECTION_RULES_WRITE_REJECTED',
    message: expect.stringContaining('该合集当前不允许修改，请联系平台'),
  });
  expect(setRules).toHaveBeenCalledTimes(1);
  expect(snapshot(cwd)).toEqual(before);
});

it('合集类型查询SDK明确拒绝时不抹掉原因', async () => {
  await expect(
    getCollectionTypeInfo('CT001', {
      resourceTypes: async () => {
        throw sdkDenied();
      },
      getByCode: typeApis.getByCode,
    }),
  ).rejects.toMatchObject({ message: expect.stringContaining('该合集当前不允许修改，请联系平台') });
});
it('合同查询失败信封不能变成无合同，并显示后端原因', async () => {
  await expect(
    verifyCollectionResourceContracts({
      collectionId: 'collection_1',
      subjectIds: ['r1'],
      batchContracts: async () => denied(),
    }),
  ).rejects.toMatchObject({ message: expect.stringContaining('该合集当前不允许修改，请联系平台') });
});
it('合集系统属性查询失败不能抹掉后端原因', async () => {
  await expect(
    loadCollectionSystemRules({ code: 'CT001', attrs: [] }, { filesInfo: async () => denied() }),
  ).rejects.toMatchObject({ message: expect.stringContaining('该合集当前不允许修改，请联系平台') });
});

it.each(['info', 'rules'] as const)('规则写入成功后%s核验被拒绝，保留写后结果类别与安全原因，不重发', async (stage) => {
  let sent = false;
  const before = snapshot(cwd);
  const setRules = vi.fn(async () => {
    sent = true;
    return ok({});
  });
  await expect(
    setCollectionCollectRules({
      cwd,
      homeDir,
      selector: 'id:collection_1',
      serialize: 'completed',
      yes: true,
      apis: {
        info: async () => {
          if (sent && stage === 'info') throw sdkDenied();
          return info();
        },
        getRules: async () => {
          if (sent && stage === 'rules') throw sdkDenied();
          return ok({ serializeStatus: 0, status: 0, conditionType: 1, filterConditions: [] });
        },
        setRules,
      },
    }),
  ).rejects.toMatchObject({
    code: 'COLLECTION_RULES_VERIFY_FAILED',
    message: expect.stringMatching(/写入已发送.*该合集当前不允许修改，请联系平台.*勿直接重发/u),
  });
  expect(setRules).toHaveBeenCalledTimes(1);
  expect(snapshot(cwd)).toEqual(before);
});

it.each([
  ['create', 'COLLECTION_CREATE_RESULT_UNKNOWN'],
  ['listing', 'COLLECTION_LISTING_WRITE_UNCONFIRMED'],
  ['rules', 'COLLECTION_RULES_WRITE_UNCONFIRMED'],
] as const)('%s的HTTP错误有msg仍保留%s，不把HTTP说明当成未写入证明', async (kind, code) => {
  const write = vi.fn(async () => {
    throw new AxiosError(
      'private diagnostic',
      'ERR_BAD_RESPONSE',
      {},
      {},
      { status: 500, statusText: 'private', headers: {}, config: {}, data: { msg: '平台当前暂时无法处理该请求' } },
    );
  });
  const before = snapshot(cwd);
  const input = { cwd, homeDir, yes: true };
  const call =
    kind === 'create'
      ? createCollection({
          ...input,
          name: 'new',
          title: '新合集',
          type: 'CT001',
          apis: { ...typeApis, info: async () => ok(null), create: write },
        })
      : kind === 'listing'
        ? updateCollectionListing({
            ...input,
            selector: 'id:collection_1',
            title: '新标题',
            apis: { info: async () => info(), update: write },
          })
        : setCollectionCollectRules({
            ...input,
            selector: 'id:collection_1',
            serialize: 'completed',
            apis: {
              info: async () => info(),
              getRules: async () => ok({ serializeStatus: 0, status: 0, conditionType: 1, filterConditions: [] }),
              setRules: write,
            },
          });
  await expect(call).rejects.toMatchObject({ code, message: expect.stringContaining('平台当前暂时无法处理该请求') });
  expect(write).toHaveBeenCalledTimes(1);
  expect(snapshot(cwd)).toEqual(before);
});

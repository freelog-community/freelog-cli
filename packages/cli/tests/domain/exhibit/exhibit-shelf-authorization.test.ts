/** 正式节点上架依据：节点PRD、Console authType=3门禁；合成响应只证明协议与零写边界。 */
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CliError } from '../../../src/core/errors';
import { headlessPrompts } from '../../../src/core/headlessInteraction';
import { loginAccount } from '../../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { readExhibitAuthResult } from '../../../src/domain/exhibit/authResult';
import { shelfExhibit } from '../../../src/domain/exhibit/manage';
import { listRemoteOperations } from '../../../src/local/remoteOperations';

let homeDir: string;
const id = 'a'.repeat(24);
const ok = <T>(data: T) => ({ ret: 0, errCode: 0, data });
function fixture(subjectType: 1 | 4 | 5 = 1, initial: 0 | 1 = 0) {
  let onlineStatus = initial;
  const nodeDetails = vi.fn(async () => ok({ nodeId: 12, ownerUserId: 7, status: 1 }));
  const presentableDetails = vi.fn(async () =>
    ok({
      presentableId: id,
      nodeId: 12,
      presentableName: 'sample',
      presentableTitle: '示例',
      version: '1.0.0',
      subjectType,
      onlineStatus,
      policies: [{ policyId: 'consumer-policy', policyName: '免费', status: 1 }],
      resourceInfo: { resourceId: 'b'.repeat(24), resourceTypeCode: 'RT006', resourceType: ['图片'] },
    }),
  );
  const batchAuth = vi.fn(async (): Promise<unknown> => ok([{ presentableId: id, isAuth: true }]));
  const shelf = vi.fn(async (params: Record<string, unknown>) => {
    onlineStatus = params.onlineStatus as 0 | 1;
    return ok(true);
  });
  return { apis: { nodeDetails, presentableDetails, batchAuth, shelf }, batchAuth, shelf };
}
const input = () => ({ cwd: homeDir, homeDir, exhibitId: id, yes: true });
const pending = () => listRemoteOperations({ env: 'test', userId: 7, homeDir });

beforeEach(async () => {
  homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-shelf-auth-'));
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
  vi.restoreAllMocks();
  vi.useRealTimers();
  resetEnvForTests();
  rmSync(homeDir, { recursive: true, force: true });
});

it.each([1, 4, 5] as const)('主体%s整体未授权时不得上架或留下本次marker', async (subjectType) => {
  const f = fixture(subjectType);
  f.batchAuth.mockResolvedValue(ok([{ presentableId: id, isAuth: false, error: '资源侧授权未通过' }]));
  await expect(shelfExhibit({ ...input(), apis: f.apis, onlineStatus: 1 })).rejects.toMatchObject({
    code: 'EXHIBIT_AUTH_REQUIRED',
  });
  expect(f.batchAuth).toHaveBeenCalledExactlyOnceWith({ nodeId: 12, authType: 3, presentableIds: id });
  expect(f.shelf).not.toHaveBeenCalled();
  expect(pending()).toEqual([]);
});

it('确认期间整体授权丢失时在prepared之前停止，不把旧true续用', async () => {
  const f = fixture();
  await expect(
    shelfExhibit({
      ...input(),
      apis: f.apis,
      onlineStatus: 1,
      prompts: {
        ...headlessPrompts,
        confirmWrite: async () => {
          f.batchAuth.mockResolvedValue(ok([{ presentableId: id, isAuth: false }]));
          return 'confirmed';
        },
      },
    }),
  ).rejects.toMatchObject({ code: 'EXHIBIT_AUTH_REQUIRED' });
  expect(f.batchAuth).toHaveBeenCalledTimes(2);
  expect(f.shelf).not.toHaveBeenCalled();
  expect(pending()).toEqual([]);
});

it('授权通过仍保留原请求及读回，仅发送一次上架', async () => {
  const f = fixture();
  expect(await shelfExhibit({ ...input(), apis: f.apis, onlineStatus: 1 })).toEqual({
    exhibitId: id,
    onlineStatus: 1,
    reused: false,
  });
  expect(f.batchAuth).toHaveBeenCalledTimes(2);
  expect(f.shelf).toHaveBeenCalledExactlyOnceWith({ presentableId: id, onlineStatus: 1 });
  expect(pending()).toEqual([]);
});

it('下架不调用授权，即使授权接口不可用也能正常下架', async () => {
  const f = fixture(1, 1);
  f.batchAuth.mockRejectedValue(new Error('synthetic auth transport failure'));
  expect(await shelfExhibit({ ...input(), apis: f.apis, onlineStatus: 0 })).toMatchObject({ onlineStatus: 0 });
  expect(f.batchAuth).not.toHaveBeenCalled();
  expect(f.shelf).toHaveBeenCalledExactlyOnceWith({ presentableId: id, onlineStatus: 0 });
});

it.each([
  ['empty', ok([])],
  ['missing-result', ok(null)],
  ['wrong-id', ok([{ presentableId: 'other', isAuth: true }])],
  [
    'duplicate',
    ok([
      { presentableId: id, isAuth: true },
      { presentableId: id, isAuth: true },
    ]),
  ],
  ['wrong-node', ok([{ presentableId: id, nodeId: 99, isAuth: true }])],
  ['string-boolean', ok([{ presentableId: id, isAuth: 'true' }])],
  ['bad-diagnostic', ok([{ presentableId: id, isAuth: true, authCode: '301' }])],
  ['bad-error', ok([{ presentableId: id, isAuth: true, error: {} }])],
  ['failed-envelope', { ret: 1, errCode: 93001, data: [{ presentableId: id, isAuth: true }] }],
  ['conflicting-alias', { ...ok([{ presentableId: id, isAuth: true }]), errcode: 93001 }],
  ['missing-code', { ret: 0, data: [{ presentableId: id, isAuth: true }] }],
  ['bare-data', [{ presentableId: id, isAuth: true }]],
])('不可信授权响应%s拒绝上架，零请求零marker', async (_name, response) => {
  const f = fixture();
  f.batchAuth.mockResolvedValue(response);
  await expect(shelfExhibit({ ...input(), apis: f.apis, onlineStatus: 1 })).rejects.toMatchObject({
    code: 'EXHIBIT_AUTH_RESULT_INVALID',
  });
  expect(f.shelf).not.toHaveBeenCalled();
  expect(pending()).toEqual([]);
});

it('已在线再online仍检查当前授权，失败不自动下架', async () => {
  const f = fixture(1, 1);
  f.batchAuth.mockResolvedValue(ok([{ presentableId: id, isAuth: false }]));
  await expect(shelfExhibit({ ...input(), apis: f.apis, onlineStatus: 1 })).rejects.toMatchObject({
    code: 'EXHIBIT_AUTH_REQUIRED',
  });
  expect(f.shelf).not.toHaveBeenCalled();
  expect((await f.apis.presentableDetails()).data.onlineStatus).toBe(1);
});

it('普通上架取消不发送，不做确认后的第二次授权查询', async () => {
  const f = fixture();
  await expect(
    shelfExhibit({
      ...input(),
      apis: f.apis,
      onlineStatus: 1,
      prompts: {
        ...headlessPrompts,
        confirmWrite: async () => {
          throw new CliError('已取消', 'CANCELLED');
        },
      },
    }),
  ).rejects.toMatchObject({ code: 'CANCELLED' });
  expect(f.batchAuth).toHaveBeenCalledTimes(1);
  expect(f.shelf).not.toHaveBeenCalled();
  expect(pending()).toEqual([]);
});

it('授权读取超过30秒有界结束，不保留定时器或继续上架', async () => {
  const f = fixture();
  f.batchAuth.mockImplementation(() => new Promise(() => undefined));
  vi.useFakeTimers();
  const assertion = expect(readExhibitAuthResult({ ...input(), apis: f.apis }, 12, id)).rejects.toMatchObject({
    code: 'EXHIBIT_AUTH_RESULT_INVALID',
    message: '展品授权查询超时，未继续操作',
  });
  await vi.advanceTimersByTimeAsync(30_000);
  await assertion;
  expect(vi.getTimerCount()).toBe(0);
  expect(f.shelf).not.toHaveBeenCalled();
});

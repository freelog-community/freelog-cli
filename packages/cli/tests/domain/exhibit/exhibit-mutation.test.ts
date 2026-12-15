/** 共享展品写入不因新增资料/配置入口而放松账号和节点未决保护。 */
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loginAccount } from '../../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { runExhibitMutation } from '../../../src/domain/exhibit/mutation';
import { digest } from '../../../src/domain/exhibit/access';
import { ApiResponseError } from '../../../src/platform/api';
import { headlessPrompts } from '../../../src/core/headlessInteraction';
import { createRemoteOperation, listRemoteOperations } from '../../../src/local/remoteOperations';
import { CliError } from '../../../src/core/errors';

let homeDir: string;
const scope = () => ({ homeDir, userId: 7, env: 'test' as const });
const before = { presentableId: 'exhibit', nodeId: 12, value: 'before' };
const expected = { ...before, value: 'after' };
beforeEach(async () => {
  homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-exhibit-mutation-'));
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
  resetEnvForTests();
  rmSync(homeDir, { recursive: true, force: true });
});
const input = () => ({ cwd: homeDir, homeDir, yes: true });

it('QF03：展品写后受控读取原因保留，未知日志不能被当拒绝关闭', async () => {
  const read = vi.fn(async () => before);
  const send = vi.fn(async () => ({ ret: 0, errCode: 0, data: {} }));
  await expect(
    runExhibitMutation(input(), {
      exhibitId: 'exhibit',
      node: 12,
      action: 'info',
      before,
      expected,
      body: { presentableId: 'exhibit', presentableTitle: 'new' },
      read,
      send,
      readAfter: async () => {
        throw new CliError('展品核验暂不可用', 'PLATFORM_FORBIDDEN');
      },
    }),
  ).rejects.toMatchObject({ code: 'EXHIBIT_WRITE_UNKNOWN', message: expect.stringContaining('展品核验暂不可用') });
  expect(listRemoteOperations(scope())[0]!.operation.state).toBe('sending');
  expect(send).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledOnce();
});

it('UE10：展品明确拒绝显示后端原因并保留rejected操作，网络未知分支不受影响', async () => {
  const send = vi.fn(async () => {
    throw new ApiResponseError(
      'synthetic',
      {
        ret: 0,
        errCode: 2,
        msg: '当前展品被冻结，不能编辑',
        data: null,
      },
      2,
    );
  });
  await expect(
    runExhibitMutation(input(), {
      exhibitId: 'exhibit',
      node: 12,
      action: 'info',
      before,
      expected,
      body: { presentableId: 'exhibit', presentableTitle: 'new' },
      read: async () => before,
      send,
    }),
  ).rejects.toMatchObject({
    code: 'EXHIBIT_WRITE_REJECTED',
    message: expect.stringContaining('当前展品被冻结，不能编辑'),
  });
  expect(listRemoteOperations(scope())[0]!.operation).toMatchObject({
    state: 'rejected',
    rejection: { ret: 0, errCode: 2 },
  });
  expect(send).toHaveBeenCalledOnce();
});

it('actor drift in a rejected response preserves the sending journal for its original account', async () => {
  let sendingDigest: string | undefined;
  const send = vi.fn(async () => {
    sendingDigest = listRemoteOperations(scope())[0]!.sha256;
    applyCliEnv({ flag: 'dev' });
    throw new ApiResponseError('Synthetic rejection', { ret: 1, errCode: 42, data: null }, 42);
  });
  await expect(
    runExhibitMutation(input(), {
      exhibitId: 'exhibit',
      node: 12,
      action: 'info',
      before,
      expected,
      body: { presentableId: 'exhibit', presentableTitle: 'new' },
      read: async () => before,
      send,
    }),
  ).rejects.toMatchObject({ code: 'EXHIBIT_WRITE_UNKNOWN' });
  const record = listRemoteOperations(scope())[0]!;
  expect(record.operation.state).toBe('sending');
  expect(record.sha256).toBe(sendingDigest);
  expect(send).toHaveBeenCalledOnce();
});

it('a same-node pending record introduced during confirmation prevents a second remote write', async () => {
  const send = vi.fn();
  let pendingId: string | undefined;
  const prompts = {
    ...headlessPrompts,
    confirmWrite: async () => {
      const record = createRemoteOperation(scope(), {
        kind: 'exhibit-edit',
        targetType: 2,
        targetId: 'other-exhibit',
        sourceId: '12',
        policyIds: [],
        previousIds: [],
        editAction: 'info',
        requestSha256: digest('body'),
        previousStateSha256: digest('old'),
        desiredStateSha256: digest('new'),
      });
      pendingId = record.operation.operationId;
      return 'confirmed';
    },
  };
  await expect(
    runExhibitMutation(
      { ...input(), prompts },
      {
        exhibitId: 'exhibit',
        node: 12,
        action: 'info',
        before,
        expected,
        body: { presentableId: 'exhibit', presentableTitle: 'new' },
        read: async () => before,
        send,
      },
    ),
  ).rejects.toMatchObject({ code: 'REMOTE_OPERATION_PENDING' });
  expect(send).not.toHaveBeenCalled();
  expect(listRemoteOperations(scope()).map((record) => record.operation.operationId)).toEqual([pendingId]);
});

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createAuthRuntime } from '../../src/domain/authorization/runtime';
import { loginAccount } from '../../src/domain/account/login';
import { logoutAccount } from '../../src/domain/account/logout';
import { applyCliEnv, resetEnvForTests } from '../../src/domain/env';
import { listRemoteOperations, remoteOperationsDirectory } from '../../src/local/remoteOperations';

let homeDir: string;
beforeEach(async () => {
  homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-module-journal-'));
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
const intent = () => ({
  kind: 'exhibit-create',
  targetId: '12',
  targetType: 2,
  sourceId: 'source',
  policyIds: [],
  previousIds: [],
  requestSha256: 'a'.repeat(64),
  name: 'demo',
  version: '1.0.0',
  exhibitPlan: {
    presentableTitle: 'Demo',
    autoUpdateStatus: 0,
    sources: [{ resourceId: 'source', subjectType: 1, policyIds: ['policy'], contractIds: [] }],
  },
});

it('生产授权上下文的操作快照保留生产环境并与测试记录隔离', async () => {
  const { journal: testJournal } = createAuthRuntime({ cwd: homeDir, homeDir });
  const testRecord = testJournal.create(intent());
  logoutAccount({ cwd: homeDir, homeDir });
  applyCliEnv({ flag: 'prod' });
  await loginAccount({
    cwd: homeDir,
    homeDir,
    loginName: 'synthetic',
    password: 'synthetic',
    loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'synthetic', token: 'synthetic-prod' } }),
  });
  const { account, journal } = createAuthRuntime({ cwd: homeDir, homeDir });
  expect(account).toEqual({ env: 'prod', userId: 7 });
  expect(journal.list()).toEqual([]);
  const prodRecord = journal.create(intent());
  expect(prodRecord.operation.env).toBe('prod');
  expect(journal.list()).toEqual([prodRecord]);
  journal.close(prodRecord);
  expect(journal.list()).toEqual([]);
  expect(listRemoteOperations({ homeDir, env: 'test', userId: 7 })).toMatchObject([{ sha256: testRecord.sha256 }]);
});

it('模块的unknown意图仍经过原严格schema，不能新增kind或绕过完整计划', () => {
  const { journal } = createAuthRuntime({ cwd: homeDir, homeDir });
  expect(() => journal.create({ ...intent(), kind: 'anything' })).toThrowError(
    expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }),
  );
  expect(() => journal.create({ ...intent(), exhibitPlan: undefined })).toThrowError(
    expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }),
  );
  expect(listRemoteOperations({ homeDir, env: 'test', userId: 7 })).toEqual([]);
});

it('包传回改过的operation不能改写磁盘事实，宿主重新读取同一SHA的记录', () => {
  const { journal } = createAuthRuntime({ cwd: homeDir, homeDir });
  const record = journal.create(intent());
  const sending = journal.sending({ ...record, operation: { ...record.operation, sourceId: 'forged' } });
  expect(sending.operation).toMatchObject({ sourceId: 'source', state: 'sending' });
  const file = path.join(
    remoteOperationsDirectory({ homeDir, env: 'test', userId: 7 }),
    `${record.operation.operationId}.json`,
  );
  const before = readFileSync(file);
  expect(() => journal.close(record)).toThrowError(expect.objectContaining({ code: 'REMOTE_OPERATION_CHANGED' }));
  expect(readFileSync(file)).toEqual(before);
  journal.close(sending);
  expect(journal.list()).toEqual([]);
});

it('取得上下文后切换账号不能继续发送或关闭原账号日志', async () => {
  const { journal } = createAuthRuntime({ cwd: homeDir, homeDir });
  const record = journal.create(intent());
  logoutAccount({ cwd: homeDir, homeDir });
  await loginAccount({
    cwd: homeDir,
    homeDir,
    loginName: 'other',
    password: 'synthetic',
    loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 8, username: 'other', token: 'synthetic-other' } }),
  });
  expect(() => journal.sending(record)).toThrowError(expect.objectContaining({ code: 'NODE_CONTEXT_CHANGED' }));
  expect(() => journal.close(record)).toThrowError(expect.objectContaining({ code: 'NODE_CONTEXT_CHANGED' }));
  expect(listRemoteOperations({ homeDir, env: 'test', userId: 7 })).toMatchObject([
    { operation: { state: 'prepared' } },
  ]);
});

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../../../src/bin/program';
import { loginAccount } from '../../../src/domain/account/login';
import { applyCliEnv } from '../../../src/domain/env';
import { onlineResource } from '../../../src/domain/resource/online';
import { recoverShelf } from '../../../src/domain/resource/shelfRecovery';
import { createIdentity } from '../../../src/local/identity';
import { createPendingVersionSubmit, pendingOperationFilePath } from '../../../src/local/pendingOperation';
import * as operations from '../../../src/local/remoteOperations';
import { FServiceAPI } from '../../../src/platform/api';
import { loginDomainWorkspace, useDomainWorkspace } from '../../helpers/domain-workspace';

const ok = (data: unknown) => ({ ret: 0, errCode: 0, data });
const details = (resourceId: string, status: number) => ({
  resourceId,
  status,
  userId: 7,
  subjectType: 1,
  latestVersion: '1.0.0',
  policies: [{ status: 1 }],
});

describe('单资源上下架待办', () => {
  let cwd: string;
  let homeDir: string;
  useDomainWorkspace((workspace) => ({ cwd, homeDir } = workspace));
  const account = () => ({ env: 'test' as const, userId: 7, homeDir });
  const target = (id = 'item-a') => ({ ...account(), resourceShelfId: id });
  const addRecord = (scope: operations.ResourceShelfScope, status: 1 | 4 | 8) => {
    const resourceId = scope.resourceShelfId;
    return operations.createRemoteOperation(scope, {
      kind: 'resource-shelf',
      targetType: 1,
      targetId: resourceId,
      sourceId: resourceId,
      policyIds: [],
      previousIds: [],
      shelfStatus: status,
      requestSha256: createHash('sha256').update(JSON.stringify({ resourceId, status })).digest('hex'),
    });
  };
  const input = () => ({ cwd, homeDir, yes: true });
  const bind = (dir: string, id: string) =>
    createIdentity(dir, {
      subject: 'resource',
      resourceId: id,
      name: id,
      typeCode: 'IMAGE',
      filePath: `${id}.png`,
      env: 'test',
    });

  beforeEach(async () => {
    vi.spyOn(os, 'homedir').mockReturnValue(homeDir);
    await loginDomainWorkspace(cwd, homeDir);
    bind(cwd, 'item-a');
  });

  async function cli(args: string[]) {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const consoleOutput = vi.spyOn(console, 'log').mockImplementation((line) => {
      stdout.push(String(line));
    });
    try {
      const code = await runCli([...args, '--json', '--env', 'test', '--cwd', cwd], {
        writeOut: (line) => {
          stdout.push(line);
        },
        writeErr: (line) => {
          stderr.push(line);
        },
      });
      expect(stderr).toEqual([]);
      expect(stdout).toHaveLength(1);
      return { code, payload: JSON.parse(stdout[0]!) };
    } finally {
      consoleOutput.mockRestore();
    }
  }

  it('下架已生效但回应丢失，注册命令可列出、核验、再清理；只提交一次', async () => {
    let status = 8;
    const info = vi
      .spyOn(FServiceAPI.Resource, 'info')
      .mockImplementation(async () => ok(details('item-a', status)) as never);
    const write = vi.spyOn(FServiceAPI.Resource, 'update').mockImplementation(async () => {
      expect(operations.listRemoteOperations(target())[0]?.operation.state).toBe('sending');
      status = 4;
      throw new Error('response lost');
    });
    const result = await cli(['offline', '--yes']);
    expect(result).toMatchObject({ code: 6, payload: { code: 'SHELF_RESULT_UNKNOWN' } });
    expect(result.payload.message).toContain('resource recover --shelf item-a');
    expect(await cli(['offline', '--yes'])).toMatchObject({ code: 0, payload: { changed: false, status: 4 } });
    info.mockClear();
    expect(await cli(['resource', 'recover', '--shelf'])).toMatchObject({
      code: 0,
      payload: { operations: [{ resourceId: 'item-a', targetStatus: 4, stage: 'sending' }] },
    });
    expect(info).not.toHaveBeenCalled();
    expect(await cli(['resource', 'recover', '--shelf', 'item-a'])).toMatchObject({
      code: 0,
      payload: { actualStatus: 4, operations: [{ status: 'confirmed', cleared: false }] },
    });
    expect(info).toHaveBeenCalledExactlyOnceWith({ resourceIdOrName: 'item-a' });
    expect(operations.listRemoteOperations(target())).toHaveLength(1);
    expect(await cli(['resource', 'recover', '--shelf', 'item-a', '--apply', '--yes'])).toMatchObject({
      code: 0,
      payload: { operations: [{ status: 'confirmed', cleared: true }] },
    });
    expect(await cli(['resource', 'recover', '--shelf'])).toEqual({ code: 0, payload: { operations: [] } });
    expect(write).toHaveBeenCalledExactlyOnceWith({ resourceId: 'item-a', status: 4 });
  });

  it('生产上架的未决记录可恢复，同一账号的测试记录仍保留', async () => {
    const savedTest = addRecord(target(), 4);
    const production = path.join(cwd, 'production');
    mkdirSync(production);
    applyCliEnv({ env: {} });
    await loginAccount({
      cwd: production,
      loginName: 'alice',
      password: 'synthetic',
      loginApi: async () => ok({ userId: 7, username: 'alice', token: 'synthetic' }),
    });
    createIdentity(production, {
      subject: 'resource',
      resourceId: 'item-a',
      name: 'item-a',
      typeCode: 'IMAGE',
      filePath: 'item-a.png',
    });
    const scope = { env: 'prod' as const, userId: 7, homeDir, resourceShelfId: 'item-a' };
    let status = 4;
    const info = vi.fn(async () => ok(details('item-a', status)));
    const update = vi.fn(async () => {
      expect(operations.listRemoteOperations(scope)[0]?.operation.state).toBe('sending');
      status = 1;
      throw new Error('response lost');
    });
    const productionInput = { cwd: production, homeDir, yes: true };
    await expect(onlineResource({ ...productionInput, apis: { info, update } })).rejects.toMatchObject({
      code: 'SHELF_RESULT_UNKNOWN',
    });
    await expect(recoverShelf({ ...productionInput, resourceId: 'item-a', apply: true, info })).resolves.toMatchObject({
      actualStatus: 1,
      operations: [{ status: 'confirmed', cleared: true }],
    });
    expect(update).toHaveBeenCalledExactlyOnceWith({ resourceId: 'item-a', status: 1 });
    expect(operations.listRemoteOperations(scope)).toEqual([]);
    expect(operations.listRemoteOperations(target())).toEqual([savedTest]);
  });

  it('线上未达目标时可再次操作同一资源；成功只清当前操作，其他资源通行', async () => {
    const aWrite = vi.fn(async () => ok({}));
    const aInfo = vi.fn(async () => ok(details('item-a', 4)));
    const a = { ...input(), apis: { info: aInfo, update: aWrite } };
    await expect(onlineResource({ ...a, visibility: 'unlisted' })).rejects.toMatchObject({
      code: 'SHELF_VERIFY_FAILED',
    });
    await expect(recoverShelf({ ...input(), resourceId: 'item-a', apply: true, info: aInfo })).resolves.toMatchObject({
      actualStatus: 4,
      operations: [{ status: 'unconfirmed', cleared: false }],
    });
    const secondary = path.join(cwd, 'alternate');
    mkdirSync(secondary);
    bind(secondary, 'item-a');
    aInfo.mockClear();
    let aStatus = 4;
    aInfo.mockImplementation(async () => ok(details('item-a', aStatus)));
    aWrite.mockImplementationOnce(async () => {
      aStatus = 1;
      return ok({});
    });
    await expect(onlineResource({ ...a, cwd: secondary })).resolves.toMatchObject({ status: 1, changed: true });
    expect(aInfo).toHaveBeenCalledTimes(2);
    expect(aWrite).toHaveBeenNthCalledWith(2, { resourceId: 'item-a', status: 1 });

    bind(cwd, 'item-b');
    let state = 4;
    const bWrite = vi.fn(async () => {
      state = 1;
      return ok({});
    });
    await expect(
      onlineResource({
        ...input(),
        file: 'id:item-b',
        apis: {
          info: async () => ok(details('item-b', state)),
          update: bWrite,
        },
      }),
    ).resolves.toMatchObject({ resourceId: 'item-b', status: 1 });
    expect(bWrite).toHaveBeenCalledOnce();
    expect(aWrite).toHaveBeenCalledTimes(2);
    expect(
      operations.listResourceShelfOperations(account()).map((r) => [r.operation.targetId, r.operation.shelfStatus]),
    ).toEqual([['item-a', 8]]);
  });

  it('同资源的多笔记录用一次线上读取核验，按各自目标清理', async () => {
    const scope = target();
    operations.markRemoteOperationSending(scope, addRecord(scope, 8));
    operations.markRemoteOperationSending(scope, addRecord(scope, 1));
    const info = vi.fn(async () => ok(details('item-a', 8)));
    const checked = await recoverShelf({ ...input(), resourceId: 'item-a', apply: true, info });
    expect(checked).toMatchObject({
      actualStatus: 8,
      operations: expect.arrayContaining([
        expect.objectContaining({ targetStatus: 8, status: 'confirmed', cleared: true }),
        expect.objectContaining({ targetStatus: 1, status: 'unconfirmed', cleared: false }),
      ]),
    });
    expect(info).toHaveBeenCalledExactlyOnceWith({ resourceIdOrName: 'item-a' });
    expect(operations.listRemoteOperations(scope)).toHaveLength(1);
    expect(operations.listRemoteOperations(scope)[0]?.operation.shelfStatus).toBe(1);
  });

  it('一键清空零线上调用，只清当前账号和环境的上下架记录，坏分区保留并报告', async () => {
    addRecord(target(), 1);
    addRecord(target(), 4);
    addRecord(target('item-b'), 8);
    const corrupt = target('item-c');
    addRecord(corrupt, 1);
    const corruptPath = path.join(operations.remoteOperationsDirectory(corrupt), 'invalid.json');
    writeFileSync(corruptPath, '{');
    const foreign = { ...target(), userId: 8 };
    const otherEnvironment = { ...target(), env: 'dev' as const };
    addRecord(foreign, 1);
    addRecord(otherEnvironment, 4);
    createPendingVersionSubmit({
      cwd,
      resourceN: 1,
      resourceId: 'item-a',
      env: 'test',
      version: '1.0.0',
      fileSha1: 'fixture',
      draftSha256: 'a'.repeat(64),
    });
    const versionBefore = readFileSync(pendingOperationFilePath(cwd));
    const info = vi.spyOn(FServiceAPI.Resource, 'info');
    const update = vi.spyOn(FServiceAPI.Resource, 'update');

    expect(await cli(['resource', 'recover', '--shelf', '--clear', '--yes'])).toEqual({
      code: 0,
      payload: { clearedCount: 3, retained: [{ resourceId: 'item-c', reason: 'local_error' }] },
    });
    expect(operations.listRemoteOperations(target())).toEqual([]);
    expect(operations.listRemoteOperations(target('item-b'))).toEqual([]);
    expect(readFileSync(corruptPath, 'utf8')).toBe('{');
    expect(operations.listRemoteOperations(foreign)).toHaveLength(1);
    expect(operations.listRemoteOperations(otherEnvironment)).toHaveLength(1);
    expect(readFileSync(pendingOperationFilePath(cwd))).toEqual(versionBefore);
    expect(info).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('另一个工程无法在本资源请求仍在发送时清理，另一资源的独立分区仍可写', async () => {
    const second = path.join(cwd, 'second');
    mkdirSync(second);
    bind(second, 'item-b');
    let notifySent!: () => void;
    const sent = new Promise<void>((resolve) => {
      notifySent = resolve;
    });
    let finish!: () => void;
    const request = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let state = 4;
    const running = onlineResource({
      ...input(),
      apis: {
        info: async () => ok(details('item-a', state)),
        update: async () => {
          state = 1;
          notifySent();
          await request;
          return ok({});
        },
      },
    });
    try {
      await sent;
      const recoveryRead = vi.fn(async () => ok(details('item-a', 1)));
      await expect(
        recoverShelf({ ...input(), cwd: second, resourceId: 'item-a', apply: true, info: recoveryRead }),
      ).rejects.toMatchObject({ code: 'PROJECT_LOCKED' });
      await expect(recoverShelf({ ...input(), cwd: second, clear: true, info: recoveryRead })).resolves.toEqual({
        clearedCount: 0,
        retained: [{ resourceId: 'item-a', reason: 'busy' }],
      });
      expect(recoveryRead).not.toHaveBeenCalled();
      let b = 4;
      await expect(
        onlineResource({
          ...input(),
          cwd: second,
          apis: {
            info: async () => ok(details('item-b', b)),
            update: async () => {
              b = 1;
              return ok({});
            },
          },
        }),
      ).resolves.toMatchObject({ resourceId: 'item-b', changed: true });
    } finally {
      finish();
      await running;
    }
    expect(operations.listResourceShelfOperations(account())).toHaveLength(0);
  });

  it('中断留下原子写盘临时文件时，可确认并清理尚未发送的正式记录，无需访问平台', async () => {
    const intent = addRecord(target(), 4);
    const directory = operations.remoteOperationsDirectory(target());
    writeFileSync(path.join(directory, `.${intent.operation.operationId}.json.1234.abcdef123456.tmp`), 'incomplete');
    const info = vi.fn();
    expect(await recoverShelf(input())).toMatchObject({ operations: [{ resourceId: 'item-a', stage: 'prepared' }] });
    expect(await recoverShelf({ ...input(), resourceId: 'item-a', apply: true, info })).toMatchObject({
      operations: [{ status: 'prepared', cleared: true }],
    });
    expect(info).not.toHaveBeenCalled();
    expect(await recoverShelf(input())).toEqual({ operations: [] });
  });

  it('账号、环境及响应身份不可信时保留原记录', async () => {
    await expect(
      onlineResource({
        ...input(),
        apis: {
          info: async () => ok(details('item-a', 4)),
          update: async () => {
            throw new Error('response lost');
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'SHELF_RESULT_UNKNOWN' });
    expect(operations.listResourceShelfOperations({ ...account(), userId: 8 })).toEqual([]);
    expect(operations.listResourceShelfOperations({ ...account(), env: 'dev' })).toEqual([]);
    const recovery = { ...input(), resourceId: 'item-a', apply: true };
    await expect(recoverShelf({ ...recovery, info: async () => ok(details('item-b', 1)) })).rejects.toBeDefined();
    await expect(
      recoverShelf({
        ...recovery,
        info: async () => {
          applyCliEnv({ flag: 'dev' });
          return ok(details('item-a', 1));
        },
      }),
    ).rejects.toMatchObject({ code: 'RESOURCE_CONTEXT_CHANGED' });
    applyCliEnv({ flag: 'test' });
    expect(operations.listResourceShelfOperations(account())).toHaveLength(1);
  });

  it('待办落盘后、实际发送前环境变化时零 PUT，清理本次尚未发送的待办', async () => {
    const markSending = operations.markRemoteOperationSending;
    vi.spyOn(operations, 'markRemoteOperationSending').mockImplementationOnce((scope, record) => {
      const sending = markSending(scope, record);
      applyCliEnv({ flag: 'dev' });
      return sending;
    });
    const write = vi.fn();
    await expect(
      onlineResource({
        ...input(),
        apis: { info: async () => ok(details('item-a', 4)), update: write },
      }),
    ).rejects.toMatchObject({ code: 'RESOURCE_CONTEXT_CHANGED' });
    expect(write).not.toHaveBeenCalled();
    expect(operations.listResourceShelfOperations(account())).toHaveLength(0);
  });

  it('明确拒绝保留平台原因，清理故障时下次可只收尾而无需再次提交', async () => {
    const close = vi.spyOn(operations, 'closeRemoteOperation').mockImplementationOnce(() => {
      throw new Error('disk');
    });
    const write = vi.fn(async () => ({ ret: 0, errCode: 2, msg: '该资源暂不可上架', data: null }));
    await expect(
      onlineResource({ ...input(), apis: { info: async () => ok(details('item-a', 4)), update: write } }),
    ).rejects.toMatchObject({
      code: 'PLATFORM_REQUEST_REJECTED',
      message: expect.stringContaining('该资源暂不可上架'),
    });
    expect(await recoverShelf(input())).toMatchObject({ operations: [{ stage: 'rejected' }] });
    close.mockRestore();
    const info = vi.fn();
    expect(await recoverShelf({ ...input(), resourceId: 'item-a', apply: true, info })).toMatchObject({
      operations: [{ status: 'rejected', cleared: true }],
    });
    expect(info).not.toHaveBeenCalled();
    expect(write).toHaveBeenCalledOnce();
  });

  it('已确认目标状态时，本地清理故障只报本地收尾问题', async () => {
    vi.spyOn(operations, 'closeRemoteOperation').mockImplementationOnce(() => {
      throw new Error('disk');
    });
    let state = 4;
    const write = vi.fn(async () => {
      state = 8;
      return ok({});
    });
    await expect(
      onlineResource({
        ...input(),
        visibility: 'unlisted',
        apis: {
          info: async () => ok(details('item-a', state)),
          update: write,
        },
      }),
    ).rejects.toMatchObject({
      code: 'SHELF_LOCAL_CLEANUP_FAILED',
      message: expect.stringContaining('线上已达到目标状态'),
    });
    expect(
      await recoverShelf({ ...input(), resourceId: 'item-a', apply: true, info: async () => ok(details('item-a', 8)) }),
    ).toMatchObject({ operations: [{ status: 'confirmed', cleared: true }] });
    expect(write).toHaveBeenCalledOnce();
  });

  it('收尾参数和非法路径在平台操作前拒绝', async () => {
    const info = vi.spyOn(FServiceAPI.Resource, 'info');
    for (const args of [
      ['--shelf', '--apply', '--yes'],
      ['--shelf', 'item-a', '--apply'],
      ['--shelf', '../item-a'],
      ['--clear', '--yes'],
      ['--shelf', '--clear'],
      ['--shelf', 'item-a', '--clear', '--yes'],
      ['--shelf', '--clear', '--apply', '--yes'],
    ]) {
      expect(await cli(['resource', 'recover', ...args])).toMatchObject({
        code: 2,
        payload: { code: 'CLI_ARGUMENT_INVALID' },
      });
    }
    expect(info).not.toHaveBeenCalled();
  });
});

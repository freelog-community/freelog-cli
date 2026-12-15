import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../../../src/bin/program';
import { loginAccount } from '../../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { recoverPendingOperation } from '../../../src/domain/resource/recover';
import { draftFilePath, writeDraft } from '../../../src/local/draft';
import { createIdentity, identityFilePath } from '../../../src/local/identity';
import { acquireProjectLock } from '../../../src/local/lock';
import {
  createPendingVersionSubmit,
  markPendingVersionSubmitSending,
  pendingOperationFilePath,
} from '../../../src/local/pendingOperation';
import { transactionFilePath } from '../../../src/local/transaction';

const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
function snapshot(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const file = path.join(dir, name);
      if (statSync(file).isDirectory()) walk(file);
      else files[path.relative(root, file)] = readFileSync(file).toString('base64');
    }
  };
  walk(root);
  return files;
}

describe('ARCH02 recover领域及实际CLI默认只读', () => {
  let root: string, cwd: string, homeDir: string;
  const info = vi.fn(async () => ({
    ret: 0,
    errCode: 0,
    data: { resourceId: 'recovery-owned', userId: 7, status: 2 },
  }));
  const versionInfo = vi.fn(async () => ({
    ret: 0,
    errCode: 0,
    data: { resourceId: 'recovery-owned', version: '1.0.0', fileSha1: 'synthetic-sha' },
  }));
  beforeEach(async () => {
    root = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-recover-readonly-')));
    cwd = path.join(root, 'work');
    homeDir = path.join(root, 'home');
    mkdirSync(cwd);
    mkdirSync(homeDir);
    applyCliEnv({ flag: 'test' });
    await loginAccount({
      cwd,
      homeDir,
      loginName: 'synthetic',
      password: 'synthetic-password',
      loginApi: async () => ({
        ret: 0,
        errCode: 0,
        data: { userId: 7, username: 'synthetic', token: 'synthetic-token' },
      }),
    });
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'recovery-owned',
      resourceName: 'synthetic/owned',
      name: 'owned',
      typeCode: 'VIDEO',
      filePath: 'artifact.bin',
      env: 'test',
    });
    writeDraft(cwd, 1, { description: 'Preserve current draft', fileSha1: 'synthetic-sha' });
    info.mockClear();
    versionInfo.mockClear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    resetEnvForTests();
    expect(path.dirname(root)).toBe(realpathSync(tmpdir()));
    expect(path.basename(root)).toMatch(/^freelog-recover-readonly-/u);
    rmSync(root, { recursive: true });
  });
  function marker(state: 'prepared' | 'sending' | 'none') {
    if (state === 'none') return;
    const pending = createPendingVersionSubmit({
      cwd,
      resourceN: 1,
      resourceId: 'recovery-owned',
      env: 'test',
      version: '1.0.0',
      fileSha1: 'synthetic-sha',
      draftSha256: hash(readFileSync(draftFilePath(cwd, 1))),
    });
    if (state === 'sending') markPendingVersionSubmitSending(cwd, pending.sha256);
  }
  function txn(valid: boolean) {
    if (!valid) {
      writeFileSync(transactionFilePath(cwd), '{');
      return;
    }
    const before = readFileSync(identityFilePath(cwd, 1), 'utf8');
    const after = JSON.stringify({ ...JSON.parse(before), title: 'Pending future title' });
    writeFileSync(
      transactionFilePath(cwd),
      JSON.stringify({
        schemaVersion: 1,
        entries: [{ path: '1.json', before, after, beforeSha256: hash(before), afterSha256: hash(after) }],
      }),
    );
  }
  for (const state of ['prepared', 'sending', 'none'] as const) {
    it.each(['valid-txn', 'bad-txn', 'live-lock'] as const)(
      `${state}默认领域查询遇%s不恢复、不取锁，全部字节保留`,
      async (condition) => {
        marker(state);
        if (condition !== 'live-lock') txn(condition === 'valid-txn');
        const lock = condition === 'live-lock' ? acquireProjectLock(cwd, 'synthetic-writer') : undefined;
        try {
          const before = snapshot(root);
          const output = await recoverPendingOperation({
            cwd,
            homeDir,
            apis: { info, resourceVersionInfo1: versionInfo },
          });
          expect(output).toContain(state === 'none' ? '没有结果未知' : state === 'prepared' ? '尚未发送' : '已确认');
          if (state !== 'none') expect(output).toContain('沿用原工作目录');
          expect(snapshot(root)).toEqual(before);
          expect(info).toHaveBeenCalledTimes(state === 'sending' ? 1 : 0);
          expect(versionInfo).toHaveBeenCalledTimes(state === 'sending' ? 1 : 0);
        } finally {
          lock?.release();
        }
      },
    );
    it(`${state} apply缺yes在锁、事务及查询之前拒绝`, async () => {
      marker(state);
      txn(true);
      const lock = acquireProjectLock(cwd, 'synthetic-writer');
      try {
        const before = snapshot(root);
        await expect(
          recoverPendingOperation({ cwd, homeDir, apply: true, apis: { info, resourceVersionInfo1: versionInfo } }),
        ).rejects.toMatchObject({ code: 'RECOVER_APPLY_NEED_YES' });
        expect(snapshot(root)).toEqual(before);
        expect(info).not.toHaveBeenCalled();
        expect(versionInfo).not.toHaveBeenCalled();
      } finally {
        lock.release();
      }
    });
  }
  it.each(['valid-txn', 'bad-txn', 'live-lock'] as const)(
    '实际resource recover prepared入口遇%s仍只读',
    async (condition) => {
      marker('prepared');
      if (condition !== 'live-lock') txn(condition === 'valid-txn');
      const lock = condition === 'live-lock' ? acquireProjectLock(cwd, 'synthetic-writer') : undefined;
      const output: string[] = [];
      const errors: string[] = [];
      vi.spyOn(console, 'log').mockImplementation((value) => {
        output.push(String(value));
      });
      try {
        const before = snapshot(root);
        expect(
          await runCli(['resource', 'recover', '--cwd', cwd, '--env', 'test'], {
            writeOut: (value) => output.push(value),
            writeErr: (value) => errors.push(value),
          }),
        ).toBe(0);
        expect(output.join('')).toContain('尚未发送');
        expect(errors).toEqual([]);
        expect(snapshot(root)).toEqual(before);
      } finally {
        lock?.release();
      }
    },
  );
  it('显式apply仍恢复可信事务，并只清prepared记录、保留稿', async () => {
    marker('prepared');
    txn(true);
    const draftBefore = readFileSync(draftFilePath(cwd, 1));
    await expect(recoverPendingOperation({ cwd, apply: true, yes: true })).resolves.toContain('工作稿已保留');
    expect(JSON.parse(readFileSync(identityFilePath(cwd, 1), 'utf8')).title).toBe('Pending future title');
    expect(existsSync(transactionFilePath(cwd))).toBe(false);
    expect(existsSync(pendingOperationFilePath(cwd))).toBe(false);
    expect(readFileSync(draftFilePath(cwd, 1))).toEqual(draftBefore);
    expect(info).not.toHaveBeenCalled();
  });
  for (const target of ['resource', 'version'] as const) {
    it.each([null, undefined, [], 0, false, ''])(`${target}信封data=%j不能回退顶层匹配身份`, async (data) => {
      marker('sending');
      const before = snapshot(root);
      const top =
        target === 'resource'
          ? { resourceId: 'recovery-owned', userId: 7, status: 2 }
          : { resourceId: 'recovery-owned', version: '1.0.0', fileSha1: 'synthetic-sha' };
      const bad = vi.fn(async () => ({ ret: 0, errCode: 0, ...top, data }));
      await expect(
        recoverPendingOperation({
          cwd,
          homeDir,
          apply: true,
          yes: true,
          apis: {
            info: target === 'resource' ? bad : info,
            resourceVersionInfo1: target === 'version' ? bad : versionInfo,
          },
        }),
      ).rejects.toMatchObject({
        code: target === 'resource' ? 'RECOVER_RESOURCE_INFO_INVALID' : 'RECOVER_NOT_CONFIRMED',
      });
      expect(snapshot(root)).toEqual(before);
      expect(bad).toHaveBeenCalledTimes(1);
    });
    it.each([{ ret: 1 }, { errCode: 500 }, { errcode: '0' }, { ret: 0 }] as const)(
      `${target}失败/缺data信封不能以匹配内容清理记录：%j`,
      async (status) => {
        marker('sending');
        const before = snapshot(root);
        const resourceData = { resourceId: 'recovery-owned', userId: 7, status: 2 };
        const versionData = { resourceId: 'recovery-owned', version: '1.0.0', fileSha1: 'synthetic-sha' };
        const response =
          'ret' in status && status.ret === 0
            ? { ...status, ...(target === 'resource' ? resourceData : versionData) }
            : { ...status, data: target === 'resource' ? resourceData : versionData };
        const bad = vi.fn(async () => response);
        await expect(
          recoverPendingOperation({
            cwd,
            homeDir,
            apply: true,
            yes: true,
            apis: {
              info: target === 'resource' ? bad : info,
              resourceVersionInfo1: target === 'version' ? bad : versionInfo,
            },
          }),
        ).rejects.toMatchObject({
          code: target === 'resource' ? 'RECOVER_RESOURCE_INFO_INVALID' : 'RECOVER_NOT_CONFIRMED',
        });
        expect(snapshot(root)).toEqual(before);
        expect(bad).toHaveBeenCalledTimes(1);
        if (target === 'resource') expect(versionInfo).not.toHaveBeenCalled();
      },
    );
  }
});

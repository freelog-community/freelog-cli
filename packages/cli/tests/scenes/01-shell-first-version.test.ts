import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loginAccount } from '../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../src/domain/env';
import { createResource } from '../../src/domain/resource/create';
import { runCreateVersion } from '../../src/domain/resource/version/createVersion';
import { evaluateGates } from '../../src/domain/resource/version/gates';
import { readDraft } from '../../src/local/draft';
import { fileTypeFixture } from '../helpers/domain-workspace';

describe('S1–S8 壳与首版', () => {
  let cwd: string;
  let homeDir: string;

  beforeEach(async () => {
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-s1-'));
    homeDir = mkdtempSync(path.join(tmpdir(), 'freelog-s1h-'));
    applyCliEnv({ flag: 'test' });
    await loginAccount({
      cwd,
      homeDir,
      loginName: 'alice',
      password: 'x',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 1, username: 'alice', token: 't' } }),
    });
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
    resetEnvForTests();
  });

  it('S1/S4 建壳不上传，再 --prepare 不 POST，--yes 提交 1.0.0', async () => {
    writeFileSync(path.join(cwd, 'a.mp4'), 'bin');
    const created = await createResource({
      cwd,
      homeDir,
      title: '片',
      type: 'VIDEO',
      name: 'clip',
      file: 'a.mp4',
      yes: true,
      apis: {
        getByCode: async ({ code }) => ({
          ret: 0,
          errCode: 0,
          data: { code, name: '图片', isTerminate: true, status: 1, subjectType: 1 },
        }),
        info: async () => ({ ret: 0, errCode: 0, data: null }),
        create: async () => ({ ret: 0, errCode: 0, data: { resourceId: 'res_s1' } }),
      },
    });
    expect(created.resourceId).toBe('res_s1');
    expect(created.title).toBe('片');

    const createVersion = vi.fn();
    await runCreateVersion({
      cwd,
      homeDir,
      prepare: true,
      yes: true,
      artifact: 'a.mp4',
      apis: {
        getByCode: async ({ code }) => fileTypeFixture(code),
        getResourceBySha1: async () => ({ ret: 0, errCode: 0, data: [] }),
        info: async () => ({
          ret: 0,
          errCode: 0,
          data: { baseUpcastResources: [], resourceId: 'res_s1', userId: 1, status: 4 },
        }),
        fileIsExist: async () => ({ ret: 0, errCode: 0, data: { isExisting: true } }),
        filesInfo: async () => ({ ret: 0, errCode: 0, data: { metaInfoArray: [] } }),
        createVersion,
      },
    });
    expect(createVersion).toHaveBeenCalledTimes(0);
    expect(readDraft(cwd, 1)?.fileSha1).toBeTruthy();

    await runCreateVersion({
      cwd,
      homeDir,
      yes: true,
      apis: {
        getByCode: async ({ code }) => fileTypeFixture(code),
        getResourceBySha1: async () => ({ ret: 0, errCode: 0, data: [] }),
        info: async () => ({
          ret: 0,
          errCode: 0,
          data: { baseUpcastResources: [], resourceId: 'res_s1', userId: 1, status: 4 },
        }),
        fileIsExist: async () => ({ ret: 0, errCode: 0, data: { isExisting: true } }),
        filesInfo: async () => ({ ret: 0, errCode: 0, data: { metaInfoArray: [] } }),
        createVersion: async (payload) => {
          expect(payload.version).toBe('1.0.0');
          return { ret: 0, errCode: 0, data: {} };
        },
      },
    });
    expect(readDraft(cwd, 1)).toBeUndefined();
  });

  it('S5 已有 latest 不能 create-version，文案带 latest', () => {
    expect(() => evaluateGates({ latestVersion: '1.2.0' }, 'create-version')).toThrow(/线上 latest 是 1.2.0/);
  });

  it('名称查重接口除 404 外失败时，绝不把未知状态当作可创建', async () => {
    writeFileSync(path.join(cwd, 'a.mp4'), 'bin');
    await expect(
      createResource({
        cwd,
        homeDir,
        title: '片',
        type: 'VIDEO',
        name: 'clip',
        file: 'a.mp4',
        yes: true,
        apis: {
          getByCode: async ({ code }) => ({
            ret: 0,
            errCode: 0,
            data: { code, name: '图片', isTerminate: true, status: 1, subjectType: 1 },
          }),
          info: async () => {
            throw Object.assign(new Error('offline'), { response: { status: 503 } });
          },
          create: async () => ({ ret: 0, errCode: 0, data: { resourceId: 'must-not-create' } }),
        },
      }),
    ).rejects.toMatchObject({ code: 'CREATE_LOOKUP_FAILED' });
  });

  it('S6 更新稿不能当首版用', () => {
    expect(() =>
      evaluateGates(
        { draft: { fromVersion: '1.0.0', baseUpcastResources: [], authExcludedItems: [] } },
        'create-version',
      ),
    ).toThrow(/这是更新版本的稿，发行版本不用/);
  });
});

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loginAccount } from '../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../src/domain/env';
import { runCreateVersion } from '../../src/domain/resource/version/createVersion';
import { draftPull } from '../../src/domain/resource/version/draftPull';
import { runUpdateVersion } from '../../src/domain/resource/version/updateVersion';
import { createIdentity, updateIdentity } from '../../src/local/identity';
import { readDraft, writeDraft } from '../../src/local/draft';

describe('S18–S25 工作稿覆盖', () => {
  let cwd: string;
  let homeDir: string;

  beforeEach(async () => {
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-s3-'));
    homeDir = mkdtempSync(path.join(tmpdir(), 'freelog-s3h-'));
    applyCliEnv({ flag: 'test' });
    await loginAccount({
      cwd,
      homeDir,
      loginName: 'alice',
      password: 'x',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 1, username: 'alice', token: 't' } }),
    });
    createIdentity(cwd, {
      subject: 'resource',
      name: 'clip',
      typeCode: 'VIDEO',
      filePath: 'clip.mp4',
      resourceId: 'res_s3',
      env: 'test',
    });
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
    resetEnvForTests();
  });

  it('S12/S19 pull 盖之前打摘要', async () => {
    writeDraft(cwd, 1, {
      fromVersion: '1.0.0',
      fileSha1: 'oldsha1xx',
      filename: 'old.mp4',
      customPropertyDescriptors: [{ key: 'a' }],
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    const text = await draftPull({
      cwd,
      homeDir,
      yes: true,
      apis: {
        info: async () => ({
          ret: 0,
          errCode: 0,
          data: {
            baseUpcastResources: [],
            latestVersion: '1.1.0',
            resourceId: 'res_s3',
            userId: 1,
            status: 4,
            subjectType: 1,
          },
        }),
        getVersionListByResourceID: async () => ({
          data: { dataList: [{ version: '1.1.0' }] },
        }),
        resourceVersionInfo1: async () => ({
          ret: 0,
          errCode: 0,
          data: { resourceId: 'res_s3', version: '1.1.0', fileSha1: 'new', filename: 'new.mp4', dependencies: [] },
        }),
      },
    });
    expect(text).toContain('将覆盖本地工作稿');
    expect(text).toContain('来源：1.0.0');
  });

  it('S18/S20 新号不够大，文案写死线上已经是', async () => {
    writeDraft(cwd, 1, {
      fromVersion: '1.2.0',
      fileSha1: 'sha',
      filename: 'a.mp4',
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    await expect(
      runUpdateVersion({
        cwd,
        homeDir,
        version: '1.2.0',
        yes: true,
        apis: {
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: { baseUpcastResources: [], latestVersion: '1.2.0', resourceId: 'res_s3', userId: 1, status: 4 },
          }),
        },
      }),
    ).rejects.toMatchObject({
      message: '线上已经是 1.2.0，不能发 1.2.0',
    });
    expect(readDraft(cwd, 1)?.fileSha1).toBe('sha');
  });

  it('S21 首版残留稿 --yes 不默默盖', async () => {
    writeDraft(cwd, 1, {
      fileSha1: 'first',
      filename: 'a.mp4',
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    await expect(
      runUpdateVersion({
        cwd,
        homeDir,
        version: '1.0.1',
        yes: true,
        apis: {
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: { baseUpcastResources: [], latestVersion: '1.0.0', resourceId: 'res_s3', userId: 1, status: 4 },
          }),
        },
      }),
    ).rejects.toMatchObject({ message: '请先 version draft pull --yes' });
  });

  it('S67 reset 先校验再确认：错误或取消都保留工作稿', async () => {
    writeFileSync(path.join(cwd, 'clip.mp4'), 'x');
    writeDraft(cwd, 1, {
      fromVersion: '1.0.0',
      fileSha1: 'keep',
      filename: 'clip.mp4',
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    const confirmReset = vi.fn(async () => true);
    await expect(
      runUpdateVersion({
        cwd,
        homeDir,
        reset: true,
        confirmReset,
        artifact: 'clip.mp4',
        version: 'not-semver',
        yes: true,
        apis: {
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: { baseUpcastResources: [], latestVersion: '1.0.0', resourceId: 'res_s3', userId: 1, status: 4 },
          }),
        },
      }),
    ).rejects.toMatchObject({ code: 'VERSION_INVALID' });
    expect(confirmReset).not.toHaveBeenCalled();
    expect(readDraft(cwd, 1)?.fileSha1).toBe('keep');

    await expect(
      runUpdateVersion({
        cwd,
        homeDir,
        reset: true,
        confirmReset,
        artifact: 'missing.mp4',
        bump: 'patch',
        yes: true,
        apis: {
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: { baseUpcastResources: [], latestVersion: '1.0.0', resourceId: 'res_s3', userId: 1, status: 4 },
          }),
        },
      }),
    ).rejects.toMatchObject({ code: 'FILE_MISSING' });
    expect(confirmReset).not.toHaveBeenCalled();
    expect(readDraft(cwd, 1)?.fileSha1).toBe('keep');

    await expect(
      runUpdateVersion({
        cwd,
        homeDir,
        reset: true,
        artifact: 'clip.mp4',
        bump: 'patch',
        yes: true,
        apis: {
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: { baseUpcastResources: [], latestVersion: '1.0.0', resourceId: 'res_s3', userId: 1, status: 4 },
          }),
        },
      }),
    ).rejects.toMatchObject({ code: 'RESET_CONFIRMATION_REQUIRED' });
    expect(readDraft(cwd, 1)?.fileSha1).toBe('keep');

    await expect(
      runUpdateVersion({
        cwd,
        homeDir,
        reset: true,
        confirmReset: async () => false,
        artifact: 'clip.mp4',
        bump: 'patch',
        yes: true,
        apis: {
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: { baseUpcastResources: [], latestVersion: '1.0.0', resourceId: 'res_s3', userId: 1, status: 4 },
          }),
          resourceVersionInfo1: async (params) => ({
            ret: 0,
            errCode: 0,
            data: { resourceId: 'res_s3', version: params.version, fileSha1: 'base-sha' },
          }),
        },
      }),
    ).resolves.toEqual({ resourceId: 'res_s3', outcome: 'cancelled', version: null, draftRetained: true });
    expect(readDraft(cwd, 1)?.fileSha1).toBe('keep');
  });

  it('S67 create reset 的门禁与本地路径预检也在确认前保留旧稿', async () => {
    writeDraft(cwd, 1, {
      fileSha1: 'keep',
      filename: 'missing.mp4',
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    const confirmReset = vi.fn(async () => true);
    await expect(
      runCreateVersion({
        cwd,
        homeDir,
        reset: true,
        prepare: true,
        confirmReset,
        artifact: 'missing.mp4',
        yes: true,
        apis: {
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: { baseUpcastResources: [], resourceId: 'res_s3', userId: 1, status: 4 },
          }),
        },
      }),
    ).rejects.toMatchObject({ code: 'FILE_MISSING' });
    expect(confirmReset).not.toHaveBeenCalled();
    expect(readDraft(cwd, 1)?.fileSha1).toBe('keep');
  });

  it('create reset取消回执明确未发行，保留原稿且不准备文件或提交', async () => {
    writeFileSync(path.join(cwd, 'clip.mp4'), 'x');
    writeDraft(cwd, 1, { fileSha1: 'keep', filename: 'clip.mp4' });
    const before = readDraft(cwd, 1);
    const fileIsExist = vi.fn();
    const createVersion = vi.fn();
    await expect(
      runCreateVersion({
        cwd,
        homeDir,
        prepare: true,
        reset: true,
        confirmReset: async () => false,
        yes: true,
        apis: {
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: { baseUpcastResources: [], resourceId: 'res_s3', userId: 1, status: 4 },
          }),
          fileIsExist,
          createVersion,
        },
      }),
    ).resolves.toEqual({ resourceId: 'res_s3', outcome: 'cancelled', version: null, draftRetained: true });
    expect(readDraft(cwd, 1)).toEqual(before);
    expect(fileIsExist).not.toHaveBeenCalled();
    expect(createVersion).not.toHaveBeenCalled();
  });

  it('S69 reset 在确认前校验上传形态，普通目录和主题空目录都保留旧稿', async () => {
    writeDraft(cwd, 1, {
      fromVersion: '1.0.0',
      fileSha1: 'keep',
      filename: 'clip.mp4',
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    mkdirSync(path.join(cwd, 'ordinary-dir'));
    const ordinaryConfirm = vi.fn(async () => true);
    await expect(
      runUpdateVersion({
        cwd,
        homeDir,
        reset: true,
        confirmReset: ordinaryConfirm,
        artifact: 'ordinary-dir',
        bump: 'patch',
        yes: true,
        apis: {
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: { baseUpcastResources: [], latestVersion: '1.0.0', resourceId: 'res_s3', userId: 1, status: 4 },
          }),
        },
      }),
    ).rejects.toMatchObject({ code: 'FILE_DIRECTORY_UNSUPPORTED' });
    expect(ordinaryConfirm).not.toHaveBeenCalled();
    expect(readDraft(cwd, 1)?.fileSha1).toBe('keep');

    updateIdentity(cwd, 1, { typeCode: 'RT001', filePath: 'theme-dist' });
    writeDraft(cwd, 1, {
      fromVersion: '1.0.0',
      fileSha1: 'keep',
      filename: 'theme.zip',
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    mkdirSync(path.join(cwd, 'theme-dist'));
    const themeConfirm = vi.fn(async () => true);
    await expect(
      runCreateVersion({
        cwd,
        homeDir,
        reset: true,
        prepare: true,
        confirmReset: themeConfirm,
        artifact: 'theme-dist',
        yes: true,
        apis: {
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: { baseUpcastResources: [], resourceId: 'res_s3', userId: 1, status: 4 },
          }),
        },
      }),
    ).rejects.toMatchObject({ code: 'ZIP_EMPTY' });
    expect(themeConfirm).not.toHaveBeenCalled();
    expect(readDraft(cwd, 1)?.fileSha1).toBe('keep');
  });

  it('S67 reset 已确认后外部拉取失败，不恢复用户明确放弃的旧稿', async () => {
    writeFileSync(path.join(cwd, 'clip.mp4'), 'x');
    writeDraft(cwd, 1, {
      fromVersion: '1.0.0',
      fileSha1: 'old',
      filename: 'clip.mp4',
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    await expect(
      runUpdateVersion({
        cwd,
        homeDir,
        reset: true,
        confirmReset: async () => true,
        artifact: 'clip.mp4',
        bump: 'patch',
        yes: true,
        apis: {
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: { baseUpcastResources: [], latestVersion: '1.0.0', resourceId: 'res_s3', userId: 1, status: 4 },
          }),
          resourceVersionInfo1: async () => ({ ret: 0, errCode: 0, data: {} }),
        },
      }),
    ).rejects.toMatchObject({ code: 'DRAFT_VERSION_MISSING' });
    expect(readDraft(cwd, 1)?.fileSha1).toBe('old');
  });

  it('S67 pull 覆盖先校验线上版本，取消时保留旧稿', async () => {
    writeDraft(cwd, 1, {
      fromVersion: '1.0.0',
      fileSha1: 'old',
      filename: 'old.mp4',
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    const text = await draftPull({
      cwd,
      homeDir,
      confirmOverwrite: async () => false,
      apis: {
        info: async () => ({
          ret: 0,
          errCode: 0,
          data: {
            baseUpcastResources: [],
            latestVersion: '1.1.0',
            resourceId: 'res_s3',
            userId: 1,
            status: 4,
            subjectType: 1,
          },
        }),
        resourceVersionInfo1: async () => ({
          ret: 0,
          errCode: 0,
          data: { resourceId: 'res_s3', version: '1.1.0', fileSha1: 'new', filename: 'new.mp4', dependencies: [] },
        }),
      },
    });
    expect(text).toBe('已取消');
    expect(readDraft(cwd, 1)?.fileSha1).toBe('old');
  });
});

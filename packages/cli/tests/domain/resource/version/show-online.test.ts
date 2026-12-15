import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loginAccount } from '../../../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../../../src/domain/env';
import { showOnline } from '../../../../src/domain/resource/version/show';
import { createIdentity } from '../../../../src/local/identity';

describe('version show 线上版本事实', () => {
  let cwd: string;
  let homeDir: string;

  beforeEach(async () => {
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-show-online-'));
    homeDir = mkdtempSync(path.join(tmpdir(), 'freelog-show-online-home-'));
    applyCliEnv({ flag: 'test' });
    await loginAccount({
      cwd,
      homeDir,
      loginName: 'alice',
      password: 'x',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 'token' } }),
    });
    createIdentity(cwd, {
      subject: 'resource',
      name: 'show-online',
      typeCode: 'VIDEO',
      filePath: 'video.mp4',
      resourceId: 'resource-show-online',
      env: 'test',
    });
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
    resetEnvForTests();
  });

  const info = async () => ({
    ret: 0,
    errCode: 0,
    data: { resourceId: 'resource-show-online', userId: 7, status: 4, subjectType: 1, latestVersion: '1.0.0' },
  });
  const getVersionListByResourceID = async () => ({
    ret: 0,
    errCode: 0,
    data: [{ version: '1.0.0' }, { version: '1.2.0' }],
  });
  const getResourceTypeInfoByCode = async () => ({
    ret: 0,
    errCode: 0,
    data: {
      code: 'VIDEO',
      name: '视频',
      status: 1,
      subjectType: 1,
      isTerminate: true,
      resourceConfig: { supportOptionalConfig: 2 },
    },
  });

  it('成功信封中的空 data 必须明确视为版本不存在', async () => {
    await expect(
      showOnline({
        cwd,
        homeDir,
        version: '1.2.0',
        apis: {
          info,
          getVersionListByResourceID,
          resourceVersionInfo1: async () => ({ ret: 0, errCode: 0, data: null }),
        },
      }),
    ).rejects.toMatchObject({ code: 'VERSION_NOT_FOUND' });
  });

  it('版本详情必须证明请求的 resourceId 与 version，不能只回成功信封', async () => {
    await expect(
      showOnline({
        cwd,
        homeDir,
        version: '1.0.0',
        apis: {
          info,
          getVersionListByResourceID,
          resourceVersionInfo1: async () => ({ ret: 0, errCode: 0, data: { resourceId: 'other', version: '1.0.0' } }),
        },
      }),
    ).rejects.toMatchObject({ code: 'VERSION_INFO_INVALID' });
  });

  it('返回完整版本事实后才打印线上详情', async () => {
    await expect(
      showOnline({
        cwd,
        homeDir,
        version: '1.0.0',
        apis: {
          info,
          getVersionListByResourceID,
          getResourceTypeInfoByCode,
          resourceVersionInfo1: async () => ({
            ret: 0,
            errCode: 0,
            data: { resourceId: 'resource-show-online', version: '1.0.0', filename: 'video.mp4' },
          }),
        },
      }),
    ).resolves.toContain('video.mp4');
  });
  it.each([{ ret: 1, errCode: 0 }, { ret: 0, errCode: 9 }, { errcode: '0' }])(
    '版本详情失败信封%j即使身份匹配也不输出成功',
    async (status) => {
      await expect(
        showOnline({
          cwd,
          homeDir,
          version: '1.0.0',
          apis: {
            info,
            getVersionListByResourceID,
            resourceVersionInfo1: async () => ({
              ret: 0,
              errCode: 0,
              ...status,
              data: { resourceId: 'resource-show-online', version: '1.0.0', filename: 'video.mp4' },
            }),
          },
        }),
      ).rejects.toMatchObject({ code: 'PLATFORM_RESPONSE_INVALID' });
    },
  );
});

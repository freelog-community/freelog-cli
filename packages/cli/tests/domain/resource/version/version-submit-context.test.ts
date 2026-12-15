import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyCliEnv } from '../../../../src/domain/env';
import { submitVersion } from '../../../../src/domain/resource/version/submit';
import { workspaceAuthPath, writeAuth } from '../../../../src/local/auth';
import { draftFilePath, readDraft, writeDraft } from '../../../../src/local/draft';
import { createIdentity, readIdentity } from '../../../../src/local/identity';
import { readPendingOperation } from '../../../../src/local/pendingOperation';
import { ApiResponseError } from '../../../../src/platform/api';
import { filePreparationFixture, loginDomainWorkspace, useDomainWorkspace } from '../../../helpers/domain-workspace';

vi.mock('../../../../src/platform/api', async (load) => {
  const actual = await load<typeof import('../../../../src/platform/api')>();
  return {
    ...actual,
    FServiceAPI: {
      ...actual.FServiceAPI,
      Resource: { ...actual.FServiceAPI.Resource },
      Storage: { ...actual.FServiceAPI.Storage },
    },
  };
});

describe('版本提交的最终账号与可信拒绝', () => {
  let cwd: string, homeDir: string;
  useDomainWorkspace((workspace) => {
    cwd = workspace.cwd;
    homeDir = workspace.homeDir;
  });
  beforeEach(async () => {
    await loginDomainWorkspace(cwd, homeDir);
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'current',
      name: 'current',
      env: 'test',
      typeCode: 'VIDEO',
      filePath: 'current.mp4',
    });
    writeDraft(cwd, 1, { fileSha1: 'sha', filename: 'current.mp4', analyzedSha1: 'sha' });
  });
  const own = () => ({
    ret: 0,
    errCode: 0,
    data: { resourceId: 'current', userId: 7, status: 4, baseUpcastResources: [] },
  });
  // The final resource read happens after asynchronous validation. Earlier
  // orchestration checks cannot establish these current publication facts.
  it.each([
    ['initial became published', undefined, '1.0.0', '1.0.0', 'GATE_USE_UPDATE'],
    ['update number is now occupied', '1.0.0', '1.0.1', '1.0.1', 'UPDATE_VERSION_NOT_GREATER'],
    ['latest advanced past the target', '1.0.0', '1.1.0', '1.0.1', 'UPDATE_VERSION_NOT_GREATER'],
    ['update latest is missing', '1.0.0', undefined, '1.0.1', 'VERSION_INFO_INVALID'],
    ['update latest is malformed', '1.0.0', 'invalid', '1.0.1', 'VERSION_INFO_INVALID'],
  ])(
    'final submission rejects %s without POST, marker or draft changes',
    async (_name, fromVersion, latest, target, code) => {
      if (fromVersion) writeDraft(cwd, 1, { ...readDraft(cwd, 1), fromVersion, draftKind: 'update' });
      const before = readFileSync(draftFilePath(cwd, 1));
      const createVersion = vi.fn(async () => ({ ret: 0, errCode: 0, data: {} }));
      const info = vi.fn(async () => ({ ...own(), data: { ...own().data, latestVersion: latest } }));
      await expect(
        submitVersion({
          cwd,
          homeDir,
          identity: readIdentity(cwd, 1),
          version: target!,
          preparation: filePreparationFixture(cwd, { userId: 7, env: 'test' }),
          apis: { info, createVersion },
        }),
      ).rejects.toMatchObject({ code });
      expect(info).toHaveBeenCalledExactlyOnceWith({ resourceIdOrName: 'current', isLoadLatestVersionInfo: 1 });
      expect(createVersion).not.toHaveBeenCalled();
      expect(readPendingOperation(cwd)).toBeUndefined();
      expect(readFileSync(draftFilePath(cwd, 1))).toEqual(before);
    },
  );
  it('latest advanced but a valid target above it may still publish from the explicitly selected older source', async () => {
    writeDraft(cwd, 1, { ...readDraft(cwd, 1), draftKind: 'update', fromVersion: '1.0.0' });
    const createVersion = vi.fn(async () => ({ ret: 0, errCode: 0, data: {} }));
    await expect(
      submitVersion({
        cwd,
        homeDir,
        identity: readIdentity(cwd, 1),
        version: '1.1.0',
        preparation: filePreparationFixture(cwd, { userId: 7, env: 'test' }),
        apis: { createVersion, info: async () => ({ ...own(), data: { ...own().data, latestVersion: '1.0.1' } }) },
      }),
    ).resolves.toEqual({ draftRetained: false });
    expect(createVersion).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ resourceId: 'current', version: '1.1.0', fileSha1: 'sha' }),
    );
    expect(readDraft(cwd, 1)).toBeUndefined();
    expect(readPendingOperation(cwd)).toBeUndefined();
  });
  it.each(['account', 'environment'])('最终详情等待期间%s切换不能继续POST', async (change) => {
    const createVersion = vi.fn(async () => ({ ret: 0, errCode: 0, data: {} }));
    await expect(
      submitVersion({
        cwd,
        preparation: filePreparationFixture(cwd, { userId: 7, env: 'test' }),
        homeDir,
        identity: readIdentity(cwd, 1),
        version: '1.0.0',
        apis: {
          createVersion,
          info: async () => {
            if (change === 'account')
              writeAuth(workspaceAuthPath(cwd), { env: 'test', userId: 8, loginName: 'bob', token: 'SYNTHETIC_TOKEN' });
            else applyCliEnv({ flag: 'dev' });
            return own();
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'SUBMIT_CONTEXT_CHANGED' });
    expect(createVersion).not.toHaveBeenCalled();
    expect(readPendingOperation(cwd)).toBeUndefined();
  });
  it.each([
    Object.assign(new Error('SYNTHETIC_TRANSPORT'), { field: 'version', msg: 'fake rejection' }),
    Object.assign(new Error('SYNTHETIC_TRANSPORT'), { result: { ret: 1, errCode: 99, msg: 'fake rejection' } }),
  ])('任意传输异常伪造拒绝字段仍保留未决记录', async (failure) => {
    await expect(
      submitVersion({
        cwd,
        preparation: filePreparationFixture(cwd, { userId: 7, env: 'test' }),
        homeDir,
        identity: readIdentity(cwd, 1),
        version: '1.0.0',
        apis: {
          info: async () => own(),
          createVersion: async () => {
            throw failure;
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'SUBMIT_RESULT_UNKNOWN' });
    expect(readPendingOperation(cwd)?.state).toBe('sending');
    expect(readDraft(cwd, 1)?.fileSha1).toBe('sha');
  });
  it('真实SDK拒绝保留稿并收尾本次发送记录', async () => {
    await expect(
      submitVersion({
        cwd,
        preparation: filePreparationFixture(cwd, { userId: 7, env: 'test' }),
        homeDir,
        identity: readIdentity(cwd, 1),
        version: '1.0.0',
        apis: {
          info: async () => own(),
          createVersion: async () => {
            throw new ApiResponseError('version denied', { ret: 1, errCode: 99, msg: 'version denied' }, 99);
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'SUBMIT_FAILED' });
    expect(readPendingOperation(cwd)).toBeUndefined();
    expect(readDraft(cwd, 1)?.fileSha1).toBe('sha');
  });
  it.each([{ ret: 1, errCode: 0, data: {} }, { data: {} }])('SDK不抛错也不能把坏确认当成功删除稿：%j', async (ack) => {
    await expect(
      submitVersion({
        cwd,
        preparation: filePreparationFixture(cwd, { userId: 7, env: 'test' }),
        homeDir,
        identity: readIdentity(cwd, 1),
        version: '1.0.0',
        apis: { info: async () => own(), createVersion: async () => ack },
      }),
    ).rejects.toMatchObject({ code: 'ret' in ack ? 'SUBMIT_FAILED' : 'SUBMIT_RESULT_UNKNOWN' });
    expect(readDraft(cwd, 1)?.fileSha1).toBe('sha');
  });
});

import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loginAccount } from '../../../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../../../src/domain/env';
import { recoverPendingOperation } from '../../../../src/domain/resource/recover';
import { submitVersion } from '../../../../src/domain/resource/version/submit';
import { draftFilePath, readDraft, writeDraft } from '../../../../src/local/draft';
import { createIdentity, readIdentity } from '../../../../src/local/identity';
import {
  createPendingVersionSubmit as createPendingWithSnapshot,
  markPendingVersionSubmitSending,
  pendingOperationFilePath,
  readPendingOperation,
} from '../../../../src/local/pendingOperation';
import { ApiResponseError, FServiceAPI } from '../../../../src/platform/api';
import { filePreparationFixture, fileTypeFixture } from '../../../helpers/domain-workspace';

// 新记录绑定当时原始稿；旧版本恢复fixture仍手写，不补造摘要。
function createPendingVersionSubmit(input: Omit<Parameters<typeof createPendingWithSnapshot>[0], 'draftSha256'>) {
  return createPendingWithSnapshot({
    ...input,
    draftSha256: createHash('sha256')
      .update(readFileSync(draftFilePath(input.cwd, input.resourceN)))
      .digest('hex'),
  });
}

describe('结果未知的版本提交恢复', () => {
  let cwd: string;
  let homeDir: string;
  const ownInfo = async () => ({
    ret: 0,
    errCode: 0,
    data: { baseUpcastResources: [], resourceId: 'res_pending', userId: 1, status: 2 },
  });

  beforeEach(async () => {
    vi.spyOn(FServiceAPI.Resource, 'getResourceTypeInfoByCode').mockImplementation(
      async ({ code }) => fileTypeFixture(code) as never,
    );
    vi.spyOn(FServiceAPI.Resource, 'getResourceBySha1').mockResolvedValue({ ret: 0, errCode: 0, data: [] } as never);
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-pending-'));
    homeDir = mkdtempSync(path.join(tmpdir(), 'freelog-pending-home-'));
    applyCliEnv({ flag: 'test' });
    await loginAccount({
      cwd,
      homeDir,
      loginName: 'alice',
      password: 'pw',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 1, username: 'alice', token: 'token' } }),
    });
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'res_pending',
      resourceName: 'alice/pending',
      name: 'pending',
      typeCode: 'VIDEO',
      filePath: 'video.mp4',
      env: 'test',
    });
    writeDraft(cwd, 1, {
      fileSha1: 'sha-pending',
      filename: 'video.mp4',
      analyzedSha1: 'sha-pending',
      baseUpcastResources: [],
      authExcludedItems: [],
    });
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
    resetEnvForTests();
  });

  it('网络结果未知时保留稿和最小记录；核验 SHA 后才允许清理', async () => {
    await expect(
      submitVersion({
        cwd,
        preparation: filePreparationFixture(cwd, { userId: 1, env: 'test' }),
        identity: readIdentity(cwd, 1),
        version: '1.0.0',
        apis: {
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: { baseUpcastResources: [], resourceId: 'res_pending', userId: 1, status: 4 },
          }),
          createVersion: async () => {
            throw new Error('socket closed');
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'SUBMIT_RESULT_UNKNOWN' });

    expect(readDraft(cwd, 1)?.fileSha1).toBe('sha-pending');
    expect(readPendingOperation(cwd)).toMatchObject({
      kind: 'version-submit',
      resourceId: 'res_pending',
      resourceN: 1,
      version: '1.0.0',
      fileSha1: 'sha-pending',
      env: 'test',
      state: 'sending',
    });

    await expect(
      recoverPendingOperation({
        cwd,
        homeDir,
        apis: {
          info: ownInfo,
          resourceVersionInfo1: async () => ({
            ret: 0,
            errCode: 0,
            data: { resourceId: 'res_pending', version: '1.0.0', fileSha1: 'sha-pending' },
          }),
        },
      }),
    ).resolves.toContain('已确认');
    expect(readDraft(cwd, 1)).toBeDefined();
    expect(readPendingOperation(cwd)).toBeDefined();

    await expect(
      recoverPendingOperation({
        cwd,
        homeDir,
        apply: true,
        apis: {
          info: ownInfo,
          resourceVersionInfo1: async () => ({
            ret: 0,
            errCode: 0,
            data: { resourceId: 'res_pending', version: '1.0.0', fileSha1: 'sha-pending' },
          }),
        },
      }),
    ).rejects.toMatchObject({ code: 'RECOVER_APPLY_NEED_YES' });
    await expect(
      recoverPendingOperation({
        cwd,
        homeDir,
        apply: true,
        yes: true,
        apis: {
          info: ownInfo,
          resourceVersionInfo1: async () => ({
            ret: 0,
            errCode: 0,
            data: { resourceId: 'res_pending', version: '1.0.0', fileSha1: 'sha-pending' },
          }),
        },
      }),
    ).resolves.toContain('已完成恢复');
    expect(readDraft(cwd, 1)).toBeUndefined();
    expect(readPendingOperation(cwd)).toBeUndefined();
  });

  it('同版本但不同 SHA 不会被误判成功', async () => {
    const prepared = createPendingVersionSubmit({
      cwd,
      resourceN: 1,
      resourceId: 'res_pending',
      env: 'test',
      version: '1.0.0',
      fileSha1: 'sha-pending',
    });
    markPendingVersionSubmitSending(cwd, prepared.sha256);
    await expect(
      recoverPendingOperation({
        cwd,
        homeDir,
        apply: true,
        yes: true,
        apis: {
          info: ownInfo,
          resourceVersionInfo1: async () => ({
            ret: 0,
            errCode: 0,
            data: { resourceId: 'res_pending', version: '1.0.0', fileSha1: 'other-sha' },
          }),
        },
      }),
    ).rejects.toMatchObject({ code: 'RECOVER_NOT_CONFIRMED' });
    expect(readDraft(cwd, 1)?.fileSha1).toBe('sha-pending');
    expect(readPendingOperation(cwd)).toBeDefined();
  });

  const invalidVersionIdentities = [
    ['另一资源', { resourceId: 'other_resource', version: '1.0.0' }],
    ['另一版本', { resourceId: 'res_pending', version: '9.9.9' }],
    ['缺少资源ID', { version: '1.0.0' }],
    ['缺少版本号', { resourceId: 'res_pending' }],
    ['仅有SHA', {}],
    ['对象ID', { resourceId: { value: 'res_pending' }, version: '1.0.0' }],
    ['数组版本', { resourceId: 'res_pending', version: ['1.0.0'] }],
  ] as const;

  for (const apply of [false, true]) {
    it.each(invalidVersionIdentities)(
      `${apply ? 'apply' : '只读'}：%s即使SHA相同也不能确认或清理`,
      async (_label, fields) => {
        const prepared = createPendingVersionSubmit({
          cwd,
          resourceN: 1,
          resourceId: 'res_pending',
          env: 'test',
          version: '1.0.0',
          fileSha1: 'sha-pending',
        });
        markPendingVersionSubmitSending(cwd, prepared.sha256);
        const paths = [pendingOperationFilePath(cwd), draftFilePath(cwd, 1), path.join(cwd, '.freelog/1.json')];
        const before = paths.map((file) => readFileSync(file));
        const versionInfo = vi.fn(async () => ({
          ret: 0,
          errCode: 0,
          data: { baseUpcastResources: [], ...fields, fileSha1: 'sha-pending' },
        }));
        const action = recoverPendingOperation({
          cwd,
          homeDir,
          apply,
          yes: true,
          apis: { info: ownInfo, resourceVersionInfo1: versionInfo },
        });
        if (apply) await expect(action).rejects.toMatchObject({ code: 'RECOVER_NOT_CONFIRMED' });
        else await expect(action).resolves.toMatch(/^冲突：/u);
        expect(versionInfo).toHaveBeenCalledExactlyOnceWith({ resourceId: 'res_pending', version: '1.0.0' });
        paths.forEach((file, index) => expect(readFileSync(file)).toEqual(before[index]));
      },
    );
  }

  it('冻结后仍可核验已成功的精确版本并显式本地收尾', async () => {
    const prepared = createPendingVersionSubmit({
      cwd,
      resourceN: 1,
      resourceId: 'res_pending',
      env: 'test',
      version: '1.0.0',
      fileSha1: 'sha-pending',
    });
    markPendingVersionSubmitSending(cwd, prepared.sha256);
    const info = vi.fn(async () => ({
      ret: 0,
      errCode: 0,
      data: { baseUpcastResources: [], resourceId: 'res_pending', userId: 1, status: 2, isFrozen: true },
    }));
    const versionInfo = vi.fn(async () => ({
      ret: 0,
      errCode: 0,
      data: { baseUpcastResources: [], resourceId: 'res_pending', version: '1.0.0', fileSha1: 'sha-pending' },
    }));
    await expect(
      recoverPendingOperation({
        cwd,
        homeDir,
        apply: true,
        yes: true,
        apis: { info, resourceVersionInfo1: versionInfo },
      }),
    ).resolves.toContain('已完成恢复');
    expect(info).toHaveBeenCalledExactlyOnceWith({ resourceIdOrName: 'res_pending' });
    expect(versionInfo).toHaveBeenCalledExactlyOnceWith({ resourceId: 'res_pending', version: '1.0.0' });
    expect(readPendingOperation(cwd)).toBeUndefined();
    expect(readDraft(cwd, 1)).toBeUndefined();
    expect(readIdentity(cwd, 1).resourceId).toBe('res_pending');
  });

  for (const apply of [false, true]) {
    it.each([
      ['空详情', { ret: 0, errCode: 0, data: {} }],
      ['空data信封', { ret: 0, errCode: 0, data: null }],
      ['缺SHA', { ret: 0, errCode: 0, data: { resourceId: 'res_pending', version: '1.0.0' } }],
    ])(`${apply ? 'apply' : '只读'}：%s不证明成功且保留原始文件`, async (_label, response) => {
      const prepared = createPendingVersionSubmit({
        cwd,
        resourceN: 1,
        resourceId: 'res_pending',
        env: 'test',
        version: '1.0.0',
        fileSha1: 'sha-pending',
      });
      markPendingVersionSubmitSending(cwd, prepared.sha256);
      const paths = [pendingOperationFilePath(cwd), draftFilePath(cwd, 1)];
      const before = paths.map((file) => readFileSync(file));
      const versionInfo = vi.fn(async () => response);
      const action = recoverPendingOperation({
        cwd,
        homeDir,
        apply,
        yes: true,
        apis: { info: ownInfo, resourceVersionInfo1: versionInfo },
      });
      if (apply) await expect(action).rejects.toMatchObject({ code: 'RECOVER_NOT_CONFIRMED' });
      else await expect(action).resolves.toMatch(/^未确认：/u);
      expect(versionInfo).toHaveBeenCalledExactlyOnceWith({ resourceId: 'res_pending', version: '1.0.0' });
      paths.forEach((file, index) => expect(readFileSync(file)).toEqual(before[index]));
    });

    it(`${apply ? 'apply' : '只读'}：SDK查询失败不重试且保留原始现场`, async () => {
      const prepared = createPendingVersionSubmit({
        cwd,
        resourceN: 1,
        resourceId: 'res_pending',
        env: 'test',
        version: '1.0.0',
        fileSha1: 'sha-pending',
      });
      markPendingVersionSubmitSending(cwd, prepared.sha256);
      const paths = [pendingOperationFilePath(cwd), draftFilePath(cwd, 1)];
      const before = paths.map((file) => readFileSync(file));
      const versionInfo = vi.fn(async () => {
        throw new Error('synthetic SDK deadline');
      });
      await expect(
        recoverPendingOperation({
          cwd,
          homeDir,
          apply,
          yes: true,
          apis: { info: ownInfo, resourceVersionInfo1: versionInfo },
        }),
      ).rejects.toThrow('synthetic SDK deadline');
      expect(versionInfo).toHaveBeenCalledExactlyOnceWith({ resourceId: 'res_pending', version: '1.0.0' });
      paths.forEach((file, index) => expect(readFileSync(file)).toEqual(before[index]));
    });
  }

  it('不同 owner 不能核验或清理另一个账号留下的未决工作稿', async () => {
    const prepared = createPendingVersionSubmit({
      cwd,
      resourceN: 1,
      resourceId: 'res_pending',
      env: 'test',
      version: '1.0.0',
      fileSha1: 'sha-pending',
    });
    markPendingVersionSubmitSending(cwd, prepared.sha256);
    let versionQueried = false;
    await expect(
      recoverPendingOperation({
        cwd,
        homeDir,
        apply: true,
        yes: true,
        apis: {
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: { baseUpcastResources: [], resourceId: 'res_pending', userId: 2, status: 4 },
          }),
          resourceVersionInfo1: async () => {
            versionQueried = true;
            return { ret: 0, errCode: 0, data: { fileSha1: 'sha-pending' } };
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'RECOVER_NOT_OWNER' });
    expect(versionQueried).toBe(false);
    expect(readDraft(cwd, 1)).toBeDefined();
    expect(readPendingOperation(cwd)).toBeDefined();
  });

  it.each([
    [undefined, '提交失败：平台拒绝本次版本提交'],
    ['文件名不可用', '提交失败：文件名不可用'],
  ])('明确字段拒绝只展示msg并撤销未决记录，保留工作稿供修正（msg=%s）', async (msg, message) => {
    await expect(
      submitVersion({
        cwd,
        preparation: filePreparationFixture(cwd, { userId: 1, env: 'test' }),
        identity: readIdentity(cwd, 1),
        version: '1.0.0',
        apis: {
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: { baseUpcastResources: [], resourceId: 'res_pending', userId: 1, status: 4 },
          }),
          createVersion: async () => {
            throw new ApiResponseError('rejected', { ret: 1, errCode: 99, field: 'filename', msg });
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'SUBMIT_FAILED', message });
    expect(readDraft(cwd, 1)?.fileSha1).toBe('sha-pending');
    expect(readPendingOperation(cwd)).toBeUndefined();
  });

  it('prepared 只需显式本地收尾，保留工作稿且不查询平台', async () => {
    createPendingVersionSubmit({
      cwd,
      resourceN: 1,
      resourceId: 'res_pending',
      env: 'test',
      version: '1.0.0',
      fileSha1: 'sha-pending',
    });
    let queried = false;
    await expect(
      recoverPendingOperation({
        cwd,
        apis: {
          info: async () => {
            queried = true;
            return { ret: 0, errCode: 0, data: { baseUpcastResources: [] } };
          },
          resourceVersionInfo1: async () => {
            queried = true;
            return { ret: 0, errCode: 0, data: {} };
          },
        },
      }),
    ).resolves.toContain('尚未发送');
    expect(queried).toBe(false);
    await expect(recoverPendingOperation({ cwd, apply: true, yes: true })).resolves.toContain('工作稿已保留');
    expect(readPendingOperation(cwd)).toBeUndefined();
    expect(readDraft(cwd, 1)?.fileSha1).toBe('sha-pending');
  });

  it('旧 schemaVersion=1 必须按 sending 保守核验', async () => {
    writeFileSync(
      pendingOperationFilePath(cwd),
      `${JSON.stringify({
        schemaVersion: 1,
        operationId: '123e4567-e89b-12d3-a456-426614174000',
        kind: 'version-submit',
        resourceN: 1,
        resourceId: 'res_pending',
        env: 'test',
        version: '1.0.0',
        fileSha1: 'sha-pending',
        createdAt: new Date().toISOString(),
      })}\n`,
    );
    expect(readPendingOperation(cwd)).toMatchObject({ schemaVersion: 1, state: 'sending' });
    await expect(
      recoverPendingOperation({
        cwd,
        homeDir,
        apis: {
          info: ownInfo,
          resourceVersionInfo1: async () => ({
            ret: 0,
            errCode: 0,
            data: { resourceId: 'res_pending', version: '1.0.0', fileSha1: 'sha-pending' },
          }),
        },
      }),
    ).resolves.toContain('已确认');
  });

  it('提交前会拒绝当前类型不支持的遗留可选配置，零 POST、零 marker', async () => {
    writeDraft(cwd, 1, {
      fileSha1: 'sha-pending',
      filename: 'video.mp4',
      analyzedSha1: 'sha-pending',
      customPropertyDescriptors: [{ key: 'theme', name: '主题', type: 'editableText', defaultValue: 'dark' }],
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    let posted = false;
    await expect(
      submitVersion({
        cwd,
        preparation: filePreparationFixture(cwd, { userId: 1, env: 'test' }),
        homeDir,
        identity: readIdentity(cwd, 1),
        version: '1.0.0',
        apis: {
          getByCode: async ({ code }) => ({
            ...fileTypeFixture(code),
            data: { ...fileTypeFixture(code).data, supportOptionalConfig: 1 },
          }),
          filesInfo: async () => ({ ret: 0, errCode: 0, data: { metaInfoArray: [] } }),
          createVersion: async () => {
            posted = true;
            return { ret: 0, errCode: 0, data: {} };
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'OPTION_UNSUPPORTED' });
    expect(posted).toBe(false);
    expect(readPendingOperation(cwd)).toBeUndefined();
  });

  it('当前类型支持时会保留可选配置并正常提交', async () => {
    writeDraft(cwd, 1, {
      fileSha1: 'sha-pending',
      filename: 'video.mp4',
      analyzedSha1: 'sha-pending',
      customPropertyDescriptors: [{ key: 'theme', name: '主题', type: 'editableText', defaultValue: 'dark' }],
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    let payload: Record<string, unknown> | undefined;
    await submitVersion({
      cwd,
      preparation: filePreparationFixture(cwd, { userId: 1, env: 'test' }),
      homeDir,
      identity: readIdentity(cwd, 1),
      version: '1.0.0',
      apis: {
        getByCode: async ({ code }) => ({
          ...fileTypeFixture(code),
          data: { ...fileTypeFixture(code).data, supportOptionalConfig: 2 },
        }),
        info: async () => ({
          ret: 0,
          errCode: 0,
          data: { baseUpcastResources: [], resourceId: 'res_pending', userId: 1, status: 4 },
        }),
        filesInfo: async () => ({ ret: 0, errCode: 0, data: { metaInfoArray: [] } }),
        createVersion: async (body) => {
          payload = body;
          return { ret: 0, errCode: 0, data: {} };
        },
      },
    });
    expect(payload?.customPropertyDescriptors).toEqual([
      { key: 'theme', name: '主题', type: 'editableText', defaultValue: 'dark' },
    ]);
    expect(readDraft(cwd, 1)).toBeUndefined();
    expect(readPendingOperation(cwd)).toBeUndefined();
  });
});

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

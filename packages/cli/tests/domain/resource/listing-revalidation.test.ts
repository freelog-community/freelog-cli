/** FLCLI-45：确认后复验可写性；并发资料变化不影响本次字段，提交仍仅一次。 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { updateListing } from '../../../src/domain/resource/listing';
import { createIdentity, identityFilePath, readIdentity, updateIdentity } from '../../../src/local/identity';
import { draftFilePath, writeDraft } from '../../../src/local/draft';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { loginAccount } from '../../../src/domain/account/login';
import { logoutAccount } from '../../../src/domain/account/logout';
import { headlessPrompts } from '../../../src/core/headlessInteraction';
import { loginDomainWorkspace } from '../../helpers/domain-workspace';

describe('资源资料确认后复验', () => {
  let cwd: string, homeDir: string, remote: Record<string, unknown>;
  const info = vi.fn(async () => ({ ret: 0, errCode: 0, data: structuredClone(remote) }));
  const update = vi.fn(
    async (body: Record<string, unknown>): Promise<{ ret: number; errCode: number; data: unknown; msg?: string }> => {
      Object.assign(remote, body);
      return { ret: 0, errCode: 0, data: {} };
    },
  );
  const uploadImage = vi.fn(async () => ({ ret: 0, errCode: 0, data: { url: 'https://cdn.example/cover.png' } }));
  const snapshot = () => [identityFilePath(cwd, 1), draftFilePath(cwd, 1)].map((f) => readFileSync(f));
  const run = (onConfirm: () => void | Promise<void>, cover?: string, yes = false) =>
    updateListing({
      cwd,
      homeDir,
      title: '新标题',
      cover,
      yes,
      prompts: {
        ...headlessPrompts,
        isInteractive: () => true,
        confirmWrite: async () => {
          await onConfirm();
          return 'confirmed';
        },
      },
      apis: { info, update, uploadImage },
    });

  beforeEach(async () => {
    cwd = mkdtempSync(path.join(os.tmpdir(), 'freelog-listing-recheck-'));
    homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-listing-recheck-home-'));
    await loginDomainWorkspace(cwd, homeDir);
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'a'.repeat(24),
      resourceName: 'alice/recheck',
      name: 'recheck',
      title: '旧标题',
      typeCode: 'RT005001',
      filePath: 'image.png',
      env: 'test',
    });
    writeDraft(cwd, 1, {
      fromVersion: '1.0.0',
      description: '必须保留的工作稿',
      fileSha1: 'b'.repeat(40),
      filename: 'image.png',
    });
    writeFileSync(path.join(cwd, 'cover.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    remote = {
      resourceId: 'a'.repeat(24),
      userId: 7,
      status: 4,
      resourceName: 'alice/recheck',
      resourceTitle: '旧标题',
      intro: '原简介',
      tags: ['保留'],
      coverImages: [],
      latestVersion: '1.0.0',
    };
    info.mockClear();
    update.mockClear();
    uploadImage.mockReset();
    uploadImage.mockResolvedValue({ ret: 0, errCode: 0, data: { url: 'https://cdn.example/cover.png' } });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    resetEnvForTests();
    rmSync(cwd, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
  });

  it.each([false, true])('确认或上传期间多次修改资料仍提交选中字段（上传=%s）', async (cover) => {
    const draft = readFileSync(draftFilePath(cwd, 1));
    const change = () => {
      remote.resourceTitle = '其他界面修改一次';
      remote.resourceTitle = '其他界面再次修改';
      remote.intro = '其他界面的新简介';
      remote.tags = ['其他界面的标签'];
      remote.status = 1;
    };
    if (cover)
      uploadImage.mockImplementationOnce(async () => {
        change();
        return { ret: 0, errCode: 0, data: { url: 'https://cdn.example/cover.png' } };
      });
    await expect(run(change, cover ? 'cover.png' : undefined)).resolves.toMatchObject({
      changed: true,
      listing: { title: '新标题', intro: '其他界面的新简介', tags: ['其他界面的标签'], status: 1 },
    });
    expect(info).toHaveBeenCalledTimes(cover ? 4 : 3);
    expect(update).toHaveBeenCalledExactlyOnceWith({
      resourceId: 'a'.repeat(24),
      resourceTitle: '新标题',
      ...(cover ? { coverImages: ['https://cdn.example/cover.png'] } : {}),
    });
    expect(info.mock.invocationCallOrder[0]).toBeLessThan(update.mock.invocationCallOrder[0]);
    expect(info.mock.invocationCallOrder[cover ? 2 : 1]).toBeLessThan(update.mock.invocationCallOrder[0]);
    expect(update.mock.invocationCallOrder[0]).toBeLessThan(info.mock.invocationCallOrder[cover ? 3 : 2]);
    expect(readFileSync(draftFilePath(cwd, 1))).toEqual(draft);
  });

  it('确认前资源已冻结时拦截，零上传和提交', async () => {
    remote.status = 2;
    const before = snapshot();
    const confirm = vi.fn();
    await expect(run(confirm, 'cover.png')).rejects.toMatchObject({ code: 'RESOURCE_FROZEN' });
    expect(confirm).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledTimes(1);
    expect(uploadImage).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(snapshot()).toEqual(before);
  });

  it.each([false, true])('确认期间资源被冻结时停止上传和提交（yes=%s）', async (yes) => {
    const before = snapshot();
    await expect(
      run(
        () => {
          remote.status = 2;
        },
        'cover.png',
        yes,
      ),
    ).rejects.toMatchObject({ code: 'RESOURCE_FROZEN', message: '资源已被冻结，不能修改' });
    expect(info).toHaveBeenCalledTimes(2);
    expect(uploadImage).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(snapshot()).toEqual(before);
  });

  it('封面上传期间资源冻结，标明素材已上传，零提交资料', async () => {
    const before = snapshot();
    uploadImage.mockImplementationOnce(async () => {
      remote.isFrozen = true;
      return { ret: 0, errCode: 0, data: { url: 'https://cdn.example/cover.png' } };
    });
    await expect(run(() => {}, 'cover.png')).rejects.toMatchObject({
      code: 'RESOURCE_FROZEN',
      message: '资源已被冻结，不能修改。封面素材已上传，资源资料未提交。',
    });
    expect(info).toHaveBeenCalledTimes(3);
    expect(uploadImage).toHaveBeenCalledOnce();
    expect(update).not.toHaveBeenCalled();
    expect(snapshot()).toEqual(before);
  });

  it('确认后读取失败时保持读取错误，零上传和 PUT', async () => {
    const before = snapshot();
    await expect(
      run(() => {
        info.mockRejectedValueOnce(new Error('SYNTHETIC_READ_INTERRUPTED'));
      }, 'cover.png'),
    ).rejects.toMatchObject({ code: 'PLATFORM_READ_FAILED' });
    expect(info).toHaveBeenCalledTimes(2);
    expect(uploadImage).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(snapshot()).toEqual(before);
  });

  it('平台在通过复验后仍可拒绝冻结写入，显示原因且零重试', async () => {
    const before = snapshot();
    update.mockResolvedValueOnce({ ret: 0, errCode: 9, msg: '资源已被冻结，不能修改', data: null });
    await expect(run(() => {})).rejects.toMatchObject({
      code: 'PLATFORM_REQUEST_REJECTED',
      message: '资源已被冻结，不能修改',
    });
    expect(info).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenCalledTimes(1);
    expect(snapshot()).toEqual(before);
  });

  it('确认期间切换账号：零上传/PUT，原身份稿保留', async () => {
    const before = snapshot();
    await expect(
      run(async () => {
        logoutAccount({ cwd, homeDir });
        await loginAccount({
          cwd,
          homeDir,
          loginName: 'bob',
          password: 'synthetic',
          loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 8, username: 'bob', token: 'synthetic' } }),
        });
      }, 'cover.png'),
    ).rejects.toMatchObject({ code: 'RESOURCE_CONTEXT_CHANGED' });
    expect(update).not.toHaveBeenCalled();
    expect(uploadImage).not.toHaveBeenCalled();
    expect(snapshot()).toEqual(before);
  });

  it('确认期间切换环境：不向新环境提交旧目标', async () => {
    const before = snapshot();
    await expect(
      run(() => {
        applyCliEnv({ flag: 'dev' });
      }, 'cover.png'),
    ).rejects.toMatchObject({ code: 'RESOURCE_CONTEXT_CHANGED' });
    expect(update).not.toHaveBeenCalled();
    expect(uploadImage).not.toHaveBeenCalled();
    expect(snapshot()).toEqual(before);
  });

  it('PUT期间同编号被换绑：旧资源可已成功，但不能把旧标题同步进新身份', async () => {
    const draft = readFileSync(draftFilePath(cwd, 1));
    update.mockImplementationOnce(async (body) => {
      Object.assign(remote, body);
      updateIdentity(cwd, 1, { resourceId: 'c'.repeat(24), resourceName: 'alice/rebound', title: '新身份标题' });
      return { ret: 0, errCode: 0, data: {} };
    });
    await expect(run(() => {})).rejects.toMatchObject({ code: 'UPDATE_LOCAL_CACHE_FAILED' });
    expect(update).toHaveBeenCalledExactlyOnceWith({ resourceId: 'a'.repeat(24), resourceTitle: '新标题' });
    expect(readIdentity(cwd, 1)).toMatchObject({
      resourceId: 'c'.repeat(24),
      resourceName: 'alice/rebound',
      title: '新身份标题',
    });
    expect(readFileSync(draftFilePath(cwd, 1))).toEqual(draft);
    expect(remote.resourceTitle).toBe('新标题');
  });

  it('无关版本元数据变化不误挡，只修改选中标题并保留工作稿', async () => {
    const draft = readFileSync(draftFilePath(cwd, 1));
    await expect(
      run(() => {
        remote.latestVersion = '1.0.1';
      }),
    ).resolves.toMatchObject({ changed: true, listing: { title: '新标题', intro: '原简介' } });
    expect(update).toHaveBeenCalledExactlyOnceWith({ resourceId: 'a'.repeat(24), resourceTitle: '新标题' });
    expect(readFileSync(draftFilePath(cwd, 1))).toEqual(draft);
    expect(uploadImage).not.toHaveBeenCalled();
  });
});

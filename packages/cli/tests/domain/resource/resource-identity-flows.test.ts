import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { bindResource } from '../../../src/domain/resource/bind';
import { createResource } from '../../../src/domain/resource/create';
import { initProject } from '../../../src/domain/init/scaffold';
import { statusProject } from '../../../src/domain/status';
import { runCreateVersion } from '../../../src/domain/resource/version/createVersion';
import { runUpdateVersion } from '../../../src/domain/resource/version/updateVersion';
import { readDraft, writeDraft } from '../../../src/local/draft';
import { createIdentity, readIdentity } from '../../../src/local/identity';
import { useDomainWorkspace, loginDomainWorkspace as login } from '../../helpers/domain-workspace';

vi.mock('../../../src/platform/api', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../src/platform/api')>();
  return {
    ...original,
    FServiceAPI: {
      ...original.FServiceAPI,
      Resource: { ...original.FServiceAPI.Resource },
      Storage: { ...original.FServiceAPI.Storage },
    },
  };
});

describe('单资源创建与绑定身份', () => {
  let cwd: string;
  let homeDir: string;
  useDomainWorkspace((workspace) => {
    cwd = workspace.cwd;
    homeDir = workspace.homeDir;
  });

  it('create 建壳不上传；已绑定状态不妨碍同工程新增另一资源', async () => {
    await login(cwd, homeDir);
    writeFileSync(path.join(cwd, 'demo.mp4'), 'demo');
    const created = await createResource({
      cwd,
      homeDir,
      title: '标题',
      type: 'VIDEO',
      name: 'demo',
      file: 'demo.mp4',
      yes: true,
      apis: {
        getByCode: async ({ code }) => ({
          ret: 0,
          errCode: 0,
          data: { code, name: '视频', isTerminate: true, status: 1, subjectType: 1 },
        }),
        info: async () => ({ ret: 0, errCode: 0, data: null }),
        create: async (params) => {
          expect(params).not.toHaveProperty('policies');
          return { ret: 0, errCode: 0, data: { resourceId: 'res_1', resourceName: 'alice/demo' } };
        },
      },
    });
    expect(created.resourceId).toBe('res_1');
    expect(created.title).toBe('标题');
    expect(created.env).toBe('test');
    expect(readIdentity(cwd, 1)).toMatchObject({ resourceId: 'res_1', filePath: 'demo.mp4' });

    writeFileSync(path.join(cwd, 'demo2.mp4'), 'demo2');
    const second = await createResource({
      cwd,
      homeDir,
      title: '标题2',
      type: 'VIDEO',
      name: 'demo2',
      file: 'demo2.mp4',
      yes: true,
      apis: {
        getByCode: async ({ code }) => ({
          ret: 0,
          errCode: 0,
          data: { code, name: '视频', isTerminate: true, status: 1, subjectType: 1 },
        }),
        info: async () => ({ ret: 0, errCode: 0, data: null }),
        create: async () => ({ ret: 0, errCode: 0, data: { resourceId: 'res_2' } }),
      },
    });
    expect(second).toMatchObject({ n: 2, resourceId: 'res_2', name: 'demo2' });
    expect(readIdentity(cwd, 2)).toMatchObject({ resourceId: 'res_2', filePath: 'demo2.mp4' });
  });

  it('已有主题/插件工程可显式指定构建目录后创建资源壳', async () => {
    await login(cwd, homeDir);
    await expect(
      createResource({
        cwd,
        homeDir,
        title: '主题',
        name: 'theme-without-template',
        type: 'RT001',
        yes: true,
      }),
    ).rejects.toMatchObject({ code: 'CREATE_ARTIFACT_REQUIRED' });

    const dist = path.join(cwd, 'dist');
    mkdirSync(dist);
    writeFileSync(path.join(dist, 'index.html'), '<main>theme</main>');

    const created = await createResource({
      cwd,
      homeDir,
      title: '已有主题',
      name: 'existing-theme',
      type: 'RT001',
      file: 'dist',
      yes: true,
      apis: {
        getByCode: async ({ code }) => ({
          ret: 0,
          errCode: 0,
          data: { code, name: '主题', isTerminate: true, status: 1, subjectType: [1] },
        }),
        info: async () => ({ ret: 0, errCode: 0, data: null }),
        create: async (body) => {
          expect(body).toMatchObject({ resourceTypeCode: 'RT001' });
          return { ret: 0, errCode: 0, data: { resourceId: 'res_existing_theme' } };
        },
      },
    });
    expect(created).toMatchObject({ typeCode: 'RT001', filePath: 'dist', resourceId: 'res_existing_theme' });
    expect(existsSync(path.join(cwd, '.freelog', '1.template.json'))).toBe(false);

    const createVersion = vi.fn(async () => ({ ret: 0, errCode: 0, data: {} }));
    await runCreateVersion({
      cwd,
      homeDir,
      artifact: 'dist',
      prepare: true,
      yes: true,
      apis: {
        info: async () => ({
          ret: 0,
          errCode: 0,
          data: { baseUpcastResources: [], resourceId: 'res_existing_theme', userId: 7, status: 4 },
        }),
        fileIsExist: async () => ({ ret: 0, errCode: 0, data: { isExisting: true } }),
        filesInfo: async () => ({ ret: 0, errCode: 0, data: { metaInfoArray: [] } }),
        createVersion,
      },
    });
    expect(readDraft(cwd, created.n)?.filename).toMatch(/\.zip$/u);
    await runCreateVersion({
      cwd,
      homeDir,
      yes: true,
      apis: {
        info: async () => ({
          ret: 0,
          errCode: 0,
          data: { baseUpcastResources: [], resourceId: 'res_existing_theme', userId: 7, status: 4 },
        }),
        fileIsExist: async () => ({ ret: 0, errCode: 0, data: { isExisting: true } }),
        filesInfo: async () => ({ ret: 0, errCode: 0, data: { metaInfoArray: [] } }),
        createVersion,
      },
    });
    expect(createVersion).toHaveBeenCalledWith(
      expect.objectContaining({ version: '1.0.0', filename: expect.stringMatching(/\.zip$/u) }),
    );
    expect(readDraft(cwd, created.n)).toBeUndefined();
  });

  it('bind 接入身份，只接受单资源，status 不写盘', async () => {
    await login(cwd, homeDir);
    await expect(
      bindResource({
        cwd,
        homeDir,
        target: 'col_1',
        apis: {
          info: async () => ({ ret: 0, errCode: 0, data: { resourceId: 'col_1', subjectType: 4, userId: 7 } }),
        },
      }),
    ).rejects.toMatchObject({ code: 'BIND_COLLECTION' });

    await expect(
      bindResource({
        cwd,
        homeDir,
        target: 'other_1',
        apis: {
          info: async () => ({ ret: 0, errCode: 0, data: { resourceId: 'other_1', subjectType: 5, userId: 7 } }),
        },
      }),
    ).rejects.toMatchObject({ code: 'BIND_SUBJECT_INVALID' });

    writeFileSync(path.join(cwd, 'a.mp4'), 'a');
    const bound = await bindResource({
      cwd,
      homeDir,
      target: 'res_9',
      file: 'a.mp4',
      apis: {
        info: async () => ({
          ret: 0,
          errCode: 0,
          data: {
            resourceId: 'res_9',
            subjectType: [1],
            userId: 7,
            resourceName: 'alice/clip',
            // 规范读取DTO明确提供标题，不能从短标识猜测缓存。
            resourceTitle: 'clip',
            resourceTypeCode: 'VIDEO',
          },
        }),
      },
    });
    expect(bound.resourceId).toBe('res_9');
    expect(bound.filePath).toBe('a.mp4');
    expect(bound.title).toBe('clip');

    const before = readIdentity(cwd, 1);
    const text = await statusProject({
      cwd,
      homeDir,
      apis: {
        info: async () => ({
          ret: 0,
          errCode: 0,
          data: { resourceId: 'res_9', latestVersion: '1.0.0' },
        }),
      },
    });
    expect(text).toContain('res_9');
    expect(readIdentity(cwd, 1)).toEqual(before);

    writeFileSync(path.join(cwd, 'dev-only.mp4'), 'dev');
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'res_dev',
      resourceName: 'alice/dev-only',
      name: 'dev-only',
      typeCode: 'VIDEO',
      filePath: 'dev-only.mp4',
      env: 'dev',
    });
    await expect(
      bindResource({
        cwd,
        homeDir,
        target: 'res_rebound',
        selector: 'id:res_dev',
        file: 'dev-only.mp4',
        force: true,
        yes: true,
        apis: {
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: {
              resourceId: 'res_rebound',
              resourceName: 'alice/rebound',
              resourceTitle: 'rebound',
              resourceTypeCode: 'VIDEO',
              subjectType: [1],
              userId: 7,
            },
          }),
        },
      }),
    ).rejects.toMatchObject({ code: 'BIND_ENV_MISMATCH' });
  });

  it('create 查重以 ownerId / creatorId 判定自己的线上壳', async () => {
    await login(cwd, homeDir);
    writeFileSync(path.join(cwd, 'existing.mp4'), 'existing');
    await expect(
      createResource({
        cwd,
        homeDir,
        title: '已有壳',
        type: 'VIDEO',
        name: 'existing-shell',
        file: 'existing.mp4',
        yes: true,
        apis: {
          getByCode: async () => ({
            ret: 0,
            errCode: 0,
            data: { code: 'VIDEO', name: '视频', status: 1, subjectType: 1, isTerminate: true },
          }),
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: { baseUpcastResources: [], resourceId: 'res_existing', ownerId: 7 },
          }),
        },
      }),
    ).rejects.toMatchObject({ code: 'CREATE_OWN_SHELL' });
  });

  it('多资源工程 bind 可新增状态，也可接续唯一未绑定状态', async () => {
    await login(cwd, homeDir);
    for (const name of ['a.mp4', 'b.mp4', 'c.mp4', 'd.mp4', 'unbound.mp4']) {
      writeFileSync(path.join(cwd, name), name);
    }
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'res_a',
      name: 'a',
      title: 'A',
      typeCode: 'VIDEO',
      filePath: 'a.mp4',
      env: 'test',
    });
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'res_b',
      name: 'b',
      title: 'B',
      typeCode: 'VIDEO',
      filePath: 'b.mp4',
      env: 'test',
    });
    const info = async () => ({
      ret: 0,
      errCode: 0,
      data: {
        resourceId: 'res_c',
        resourceName: 'alice/c',
        resourceTitle: 'C',
        resourceTypeCode: 'VIDEO',
        subjectType: [1],
        userId: 7,
      },
    });
    const added = await bindResource({ cwd, homeDir, target: 'res_c', file: 'c.mp4', apis: { info } });
    expect(added).toMatchObject({ n: 3, resourceId: 'res_c', filePath: 'c.mp4' });

    createIdentity(cwd, { subject: 'resource', typeCode: 'VIDEO', filePath: 'unbound.mp4' });
    const infoD = async () => ({
      ret: 0,
      errCode: 0,
      data: {
        resourceId: 'res_d',
        resourceName: 'alice/d',
        resourceTitle: 'D',
        resourceTypeCode: 'VIDEO',
        subjectType: [1],
        userId: 7,
      },
    });
    const continued = await bindResource({ cwd, homeDir, target: 'res_d', file: 'd.mp4', apis: { info: infoD } });
    expect(continued).toMatchObject({ n: 5, resourceId: 'res_d', filePath: 'd.mp4' });
    expect(readIdentity(cwd, 4)).toMatchObject({ filePath: 'unbound.mp4' });
    expect(readIdentity(cwd, 4)).not.toHaveProperty('resourceId');
  });

  it('多份未绑定状态可用 artifact: 精确接续，不必记住状态编号', async () => {
    await login(cwd, homeDir);
    writeFileSync(path.join(cwd, 'video.mp4'), 'video');
    writeFileSync(path.join(cwd, 'cover.jpg'), 'cover');
    createIdentity(cwd, { subject: 'resource', typeCode: 'VIDEO', filePath: 'video.mp4' });
    createIdentity(cwd, { subject: 'resource', typeCode: 'IMAGE', filePath: 'cover.jpg' });

    const created = await createResource({
      cwd,
      homeDir,
      selector: 'artifact:cover.jpg',
      title: '封面',
      name: 'cover',
      yes: true,
      apis: {
        getByCode: async ({ code }) => ({
          ret: 0,
          errCode: 0,
          data: { code, name: '视频', isTerminate: true, status: 1, subjectType: 1 },
        }),
        info: async () => ({ ret: 0, errCode: 0, data: null }),
        create: async () => ({ ret: 0, errCode: 0, data: { resourceId: 'res_cover' } }),
      },
    });

    expect(created).toMatchObject({ n: 2, resourceId: 'res_cover', filePath: 'cover.jpg' });
    expect(readIdentity(cwd, 1)).not.toHaveProperty('resourceId');
  });

  it('bind 兼容平台以 ownerId 返回 owner，仍拒绝非本人', async () => {
    await login(cwd, homeDir);
    writeFileSync(path.join(cwd, 'owner-id.mp4'), 'owner-id');
    const bound = await bindResource({
      cwd,
      homeDir,
      target: 'res_owner_id',
      file: 'owner-id.mp4',
      apis: {
        info: async () => ({
          ret: 0,
          errCode: 0,
          data: {
            resourceId: 'res_owner_id',
            resourceName: 'alice/owner-id',
            resourceTitle: 'owner-id',
            resourceTypeCode: 'VIDEO',
            subjectType: 1,
            ownerId: 7,
          },
        }),
      },
    });
    expect(bound.resourceId).toBe('res_owner_id');

    writeFileSync(path.join(cwd, 'not-owner.mp4'), 'not-owner');
    await expect(
      bindResource({
        cwd,
        homeDir,
        target: 'res_not_owner',
        file: 'not-owner.mp4',
        apis: {
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: {
              resourceId: 'res_not_owner',
              resourceName: 'other/not-owner',
              resourceTitle: 'not-owner',
              resourceTypeCode: 'VIDEO',
              subjectType: 1,
              creatorId: 8,
            },
          }),
        },
      }),
    ).rejects.toMatchObject({ code: 'BIND_NOT_OWNER' });
  });

  it('唯一未绑定状态不会被另一份新 artifact 的 create 静默接续', async () => {
    await login(cwd, homeDir);
    writeFileSync(path.join(cwd, 'planned.mp4'), 'planned');
    writeFileSync(path.join(cwd, 'cover.jpg'), 'cover');
    createIdentity(cwd, { subject: 'resource', typeCode: 'VIDEO', filePath: 'planned.mp4' });

    const created = await createResource({
      cwd,
      homeDir,
      title: '封面',
      name: 'cover',
      type: 'IMAGE',
      file: 'cover.jpg',
      yes: true,
      apis: {
        getByCode: async ({ code }) => ({
          ret: 0,
          errCode: 0,
          data: { code, name: '视频', isTerminate: true, status: 1, subjectType: 1 },
        }),
        info: async () => ({ ret: 0, errCode: 0, data: null }),
        create: async () => ({ ret: 0, errCode: 0, data: { resourceId: 'res_cover', resourceName: 'alice/cover' } }),
      },
    });

    expect(created).toMatchObject({ n: 2, resourceId: 'res_cover', filePath: 'cover.jpg' });
    expect(readIdentity(cwd, 1)).toMatchObject({ filePath: 'planned.mp4' });
    expect(readIdentity(cwd, 1)).not.toHaveProperty('resourceId');
  });

  it('接续已有身份时也拒绝已删除的普通文件或主题构建目录', async () => {
    await login(cwd, homeDir);
    createIdentity(cwd, { subject: 'resource', typeCode: 'VIDEO', filePath: 'gone.mp4' });
    await expect(
      createResource({
        cwd,
        homeDir,
        title: '缺失文件',
        name: 'gone-file',
        yes: true,
        apis: {
          getByCode: async ({ code }) => ({
            ret: 0,
            errCode: 0,
            data: { code, name: '视频', isTerminate: true, status: 1, subjectType: 1 },
          }),
        },
      }),
    ).rejects.toMatchObject({ code: 'ARTIFACT_ANCHOR_MISSING' });

    rmSync(path.join(cwd, '.freelog'), { recursive: true, force: true });
    await login(cwd, homeDir);
    const dist = path.join(cwd, 'dist');
    mkdirSync(dist);
    createIdentity(cwd, { subject: 'resource', typeCode: 'RT001', filePath: 'dist' });
    rmSync(dist, { recursive: true, force: true });
    await expect(
      bindResource({
        cwd,
        homeDir,
        target: 'res_gone_theme',
        apis: {
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: {
              resourceId: 'res_gone_theme',
              resourceName: 'alice/gone-theme',
              resourceTitle: '缺失主题',
              resourceTypeCode: 'RT001',
              subjectType: [1],
              userId: 7,
            },
          }),
        },
      }),
    ).rejects.toMatchObject({ code: 'ARTIFACT_ANCHOR_MISSING' });
  });

  it('已有主题工程 bind 必须记录构建目录，且不写模板元数据', async () => {
    await login(cwd, homeDir);
    const info = async () => ({
      ret: 0,
      errCode: 0,
      data: {
        resourceId: 'res_bound_theme',
        resourceName: 'alice/bound-theme',
        resourceTitle: 'bound-theme',
        resourceTypeCode: 'RT001',
        subjectType: [1],
        userId: 7,
      },
    });
    await expect(
      bindResource({
        cwd,
        homeDir,
        target: 'res_bound_theme',
        apis: { info },
      }),
    ).rejects.toMatchObject({ code: 'BIND_ARTIFACT_REQUIRED' });
    const dist = path.join(cwd, 'dist');
    mkdirSync(dist);
    writeFileSync(path.join(dist, 'index.html'), '<main>bound theme</main>');
    const bound = await bindResource({
      cwd,
      homeDir,
      target: 'res_bound_theme',
      file: 'dist',
      apis: { info },
    });
    expect(bound).toMatchObject({ resourceId: 'res_bound_theme', typeCode: 'RT001', filePath: 'dist' });
    expect(existsSync(path.join(cwd, '.freelog', '1.template.json'))).toBe(false);

    writeDraft(cwd, bound.n, { fromVersion: '1.0.0' });
    const createVersion = vi.fn(async () => ({ ret: 0, errCode: 0, data: {} }));
    await expect(
      runUpdateVersion({
        cwd,
        homeDir,
        artifact: 'dist',
        bump: 'patch',
        yes: true,
        apis: {
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: {
              baseUpcastResources: [],
              resourceId: 'res_bound_theme',
              latestVersion: '1.0.0',
              userId: 7,
              status: 4,
            },
          }),
          resourceVersionInfo1: async (params) => ({
            ret: 0,
            errCode: 0,
            data: { resourceId: 'res_bound_theme', version: params.version, fileSha1: 'base-sha' },
          }),
          fileIsExist: async () => ({ ret: 0, errCode: 0, data: { isExisting: true } }),
          filesInfo: async () => ({ ret: 0, errCode: 0, data: { metaInfoArray: [] } }),
          createVersion,
        },
      }),
    ).resolves.toEqual({ resourceId: 'res_bound_theme', outcome: 'published', version: '1.0.1', draftRetained: false });
    expect(createVersion).toHaveBeenCalledWith(
      expect.objectContaining({ version: '1.0.1', filename: expect.stringMatching(/\.zip$/u) }),
    );
    expect(readDraft(cwd, bound.n)).toBeUndefined();
  });

  it('主题工程建壳沿用固定 RT001，--yes 不要求重复 --type', async () => {
    const created = await initProject({
      cwd,
      shortcut: 'theme',
      template: 'vite-vue',
      yes: true,
      templateSource: async () => undefined,
    });
    await login(cwd, homeDir);
    const shell = await createResource({
      cwd,
      homeDir,
      title: '主题',
      name: 'my-theme',
      yes: true,
      apis: {
        getByCode: async ({ code }) => ({
          ret: 0,
          errCode: 0,
          data: { code, name: '主题', isTerminate: true, status: 1, subjectType: [1] },
        }),
        info: async () => ({ ret: 0, errCode: 0, data: null }),
        create: async (body) => {
          expect(body).toMatchObject({ resourceTypeCode: 'RT001' });
          return { ret: 0, errCode: 0, data: { resourceId: 'res_theme' } };
        },
      },
    });
    expect(shell).toMatchObject({ n: created.n, resourceId: 'res_theme', typeCode: 'RT001' });

    const anotherCwd = mkdtempSync(path.join(tmpdir(), 'freelog-fixed-theme-'));
    try {
      await initProject({
        cwd: anotherCwd,
        shortcut: 'theme',
        template: 'vite-vue',
        yes: true,
        templateSource: async () => undefined,
      });
      await login(anotherCwd, homeDir);
      await expect(
        createResource({
          cwd: anotherCwd,
          homeDir,
          title: '主题',
          name: 'wrong-theme',
          type: 'RT005001',
          yes: true,
        }),
      ).rejects.toMatchObject({ code: 'CREATE_FIXED_TYPE' });
    } finally {
      rmSync(anotherCwd, { recursive: true, force: true });
    }
  });
});

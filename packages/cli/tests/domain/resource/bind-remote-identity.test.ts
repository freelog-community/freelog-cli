import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loginAccount } from '../../../src/domain/account/login';
import { bindResource } from '../../../src/domain/resource/bind';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { writeDraft } from '../../../src/local/draft';
import {
  createIdentity,
  identityFilePath,
  prepareIdentityUpdate,
  readIdentity,
  serializeIdentity,
} from '../../../src/local/identity';
import { acquireProjectLock, lockFilePath } from '../../../src/local/lock';
import { transactionFilePath } from '../../../src/local/transaction';

function snapshot(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  function walk(directory: string) {
    for (const name of readdirSync(directory).sort()) {
      const file = path.join(directory, name);
      if (statSync(file).isDirectory()) walk(file);
      else files[path.relative(root, file)] = readFileSync(file).toString('base64');
    }
  }
  walk(root);
  return files;
}

const remote = () => ({
  resourceId: 'res_new',
  resourceName: 'alice/new',
  resourceTitle: '  原样标题  ',
  resourceTypeCode: 'VIDEO',
  resourceType: ['视频', '电影'],
  subjectType: 1,
  userId: 7,
});
const malformed: Array<{ label: string; mutate: (dto: Record<string, unknown>) => void }> = [
  ...['resourceId', 'resourceName', 'resourceTitle', 'resourceTypeCode'].flatMap((field) =>
    [null, undefined, 7, {}, [], true, '', '  '].map((value) => ({
      label: `${field}:${JSON.stringify(value)}`,
      mutate: (dto: Record<string, unknown>) => {
        dto[field] = value;
      },
    })),
  ),
  ...['resourceId', 'resourceTypeCode'].map((field) => ({
    label: `${field}有首尾空白`,
    mutate: (dto: Record<string, unknown>) => {
      dto[field] = ` ${dto[field]} `;
    },
  })),
  ...['short', '/name', 'alice/', 'alice/two/segments', ' /name', `alice/${'n'.repeat(61)}`].map((value) => ({
    label: `fullName:${value}`,
    mutate: (dto: Record<string, unknown>) => {
      dto.resourceName = value;
    },
  })),
  {
    label: '标题101',
    mutate: (dto) => {
      dto.resourceTitle = '长'.repeat(101);
    },
  },
  {
    label: '仅name别名',
    mutate: (dto) => {
      delete dto.resourceName;
      dto.name = 'new';
    },
  },
  {
    label: '仅title别名',
    mutate: (dto) => {
      delete dto.resourceTitle;
      dto.title = '别名标题';
    },
  },
  {
    label: '展示名称链不能代替code',
    mutate: (dto) => {
      delete dto.resourceTypeCode;
    },
  },
];

describe('bind精确请求身份与DTO/本地快照（ARCH04）', () => {
  let cwd: string, homeDir: string;
  beforeEach(async () => {
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-bind-remote-'));
    homeDir = mkdtempSync(path.join(tmpdir(), 'freelog-bind-remote-home-'));
    applyCliEnv({ flag: 'test' });
    await loginAccount({
      cwd,
      homeDir,
      loginName: 'alice',
      password: 'synthetic',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 'synthetic-token' } }),
    });
    writeFileSync(path.join(cwd, 'artifact.mp4'), 'original artifact');
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'res_old',
      resourceName: 'alice/old',
      name: 'old',
      title: '旧标题',
      typeCode: 'VIDEO',
      filePath: 'artifact.mp4',
      env: 'test',
    });
    writeDraft(cwd, 1, {
      fromVersion: '1.0.0',
      description: '不能误删的原稿',
      fileSha1: 'synthetic-sha',
      filename: 'artifact.mp4',
    });
  });
  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
    resetEnvForTests();
  });
  const request = () => ({ cwd, homeDir, target: 'res_new', selector: 'file:1.json', force: true, yes: true });

  it.each(['', '   '])('空目标%s零GET且不改身份/稿', async (target) => {
    const before = snapshot(cwd),
      info = vi.fn(async () => ({ ret: 0, errCode: 0, data: remote() }));
    await expect(bindResource({ ...request(), target, apis: { info } })).rejects.toMatchObject({
      code: 'BIND_TARGET_REQUIRED',
    });
    expect(info).not.toHaveBeenCalled();
    expect(snapshot(cwd)).toEqual(before);
  });

  it.each(['res_requested', 'alice/requested'])(
    '返回另一本人资源不匹配请求%s，force不能授权换错对象或删稿',
    async (target) => {
      const before = snapshot(cwd),
        info = vi.fn(async () => ({ ret: 0, errCode: 0, data: remote() }));
      await expect(bindResource({ ...request(), target, apis: { info } })).rejects.toMatchObject({
        code: 'BIND_TARGET_MISMATCH',
      });
      expect(info).toHaveBeenCalledExactlyOnceWith({ resourceIdOrName: target, isLoadLatestVersionInfo: 1 });
      expect(snapshot(cwd)).toEqual(before);
    },
  );

  it.each(malformed)('$label拒绝String或别名修复，身份/稿原字节不变', async ({ mutate }) => {
    const dto: Record<string, unknown> = remote();
    mutate(dto);
    const before = snapshot(cwd),
      info = vi.fn(async () => ({ ret: 0, errCode: 0, data: dto }));
    await expect(bindResource({ ...request(), apis: { info } })).rejects.toMatchObject({ code: 'BIND_INFO_INVALID' });
    expect(info).toHaveBeenCalledOnce();
    expect(snapshot(cwd)).toEqual(before);
  });

  it.each([true, '01', [true], [[1]], { value: 1 }])('subjectType=%j不能经Number强转放行', async (subjectType) => {
    const before = snapshot(cwd),
      info = vi.fn(async () => ({ ret: 0, errCode: 0, data: { ...remote(), subjectType } }));
    await expect(bindResource({ ...request(), apis: { info } })).rejects.toMatchObject({
      code: 'BIND_SUBJECT_INVALID',
    });
    expect(snapshot(cwd)).toEqual(before);
  });

  it.each([1, '1', [1], ['1'], [4, 1]])(
    '真实subjectType=%j、完整DTO及精确ID保持合法换绑和同事务删稿',
    async (subjectType) => {
      const info = vi.fn(async () => ({ ret: 0, errCode: 0, data: { ...remote(), subjectType } }));
      const saved = await bindResource({ ...request(), target: '  res_new  ', apis: { info } });
      expect(saved).toMatchObject({
        n: 1,
        resourceId: 'res_new',
        resourceName: 'alice/new',
        name: 'new',
        title: '  原样标题  ',
        typeCode: 'VIDEO',
      });
      expect(info).toHaveBeenCalledExactlyOnceWith({ resourceIdOrName: 'res_new', isLoadLatestVersionInfo: 1 });
      expect(existsSync(path.join(cwd, '.freelog/1.version.json'))).toBe(false);
      expect(existsSync(transactionFilePath(cwd))).toBe(false);
    },
  );

  it('按完整name查询保持精确，展示名称链不影响真实code', async () => {
    const saved = await bindResource({
      ...request(),
      target: ' alice/new ',
      apis: { info: async () => ({ ret: 0, errCode: 0, data: remote() }) },
    });
    expect(saved.resourceName).toBe('alice/new');
    expect(saved.typeCode).toBe('VIDEO');
  });

  it('短段60/title100合法边界及非预设code格式不被额外限制或改写', async () => {
    const dto = {
      ...remote(),
      resourceName: `alice/${'名'.repeat(60)}`,
      resourceTitle: '题'.repeat(100),
      resourceTypeCode: 'custom-code.001',
    };
    const info = vi.fn(async () => ({ ret: 0, errCode: 0, data: dto }));
    const saved = await bindResource({ ...request(), target: dto.resourceName, apis: { info } });
    expect(saved).toMatchObject({
      resourceName: dto.resourceName,
      name: '名'.repeat(60),
      title: dto.resourceTitle,
      typeCode: 'custom-code.001',
    });
    expect(info).toHaveBeenCalledOnce();
  });

  it('精确远端ID已在另一slot时，force+yes也不能忽略显式selector覆盖原稿', async () => {
    writeFileSync(path.join(cwd, 'other.mp4'), 'other slot artifact');
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'res_new',
      resourceName: 'alice/new',
      name: 'new',
      title: '另一份',
      typeCode: 'VIDEO',
      filePath: 'other.mp4',
      env: 'test',
    });
    const before = snapshot(cwd),
      info = vi.fn(async () => ({ ret: 0, errCode: 0, data: remote() }));
    await expect(bindResource({ ...request(), apis: { info } })).rejects.toMatchObject({ code: 'BIND_ID_TAKEN' });
    expect(info).toHaveBeenCalledOnce();
    expect(snapshot(cwd)).toEqual(before);
  });

  it.each(['valid', 'invalid'] as const)('GET期间外部%s身份替换拒绝，不以新状态重新选目标或删稿', async (change) => {
    let external: Record<string, string> = {};
    const info = vi.fn(async () => {
      const file = identityFilePath(cwd, 1);
      writeFileSync(
        file,
        change === 'invalid'
          ? '{'
          : JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), title: '外部编辑新标题' }),
      );
      external = snapshot(cwd);
      delete external[path.relative(cwd, lockFilePath(cwd))];
      return { ret: 0, errCode: 0, data: remote() };
    });
    await expect(bindResource({ ...request(), apis: { info } })).rejects.toMatchObject({
      code: change === 'invalid' ? 'IDENTITY_INVALID' : 'BIND_LOCAL_STATE_CHANGED',
    });
    expect(info).toHaveBeenCalledOnce();
    expect(snapshot(cwd)).toEqual(external);
  });

  it('显式selector空串在锁之前拒绝，不触及已有活锁', async () => {
    const lock = acquireProjectLock(cwd, 'synthetic-held');
    try {
      const before = snapshot(cwd),
        info = vi.fn(async () => ({ ret: 0, errCode: 0, data: remote() }));
      await expect(bindResource({ ...request(), selector: '', apis: { info } })).rejects.toMatchObject({
        code: 'IDENTITY_RESOURCE_NOT_FOUND',
        message: '找不到资源选择器 ',
      });
      expect(info).not.toHaveBeenCalled();
      expect(snapshot(cwd)).toEqual(before);
    } finally {
      lock.release();
    }
  });

  it('显式selector空串在事务恢复之前拒绝，不能前滚合法待恢复事务', async () => {
    const file = identityFilePath(cwd, 1),
      before = readFileSync(file, 'utf8');
    const after = serializeIdentity(prepareIdentityUpdate(cwd, 1, { title: '待恢复标题' }));
    const hash = (value: string) => createHash('sha256').update(value).digest('hex');
    writeFileSync(
      transactionFilePath(cwd),
      JSON.stringify({
        schemaVersion: 1,
        entries: [{ path: '1.json', before, beforeSha256: hash(before), after, afterSha256: hash(after) }],
      }),
    );
    const original = snapshot(cwd),
      info = vi.fn(async () => ({ ret: 0, errCode: 0, data: remote() }));
    await expect(bindResource({ ...request(), selector: '', apis: { info } })).rejects.toMatchObject({
      code: 'IDENTITY_RESOURCE_NOT_FOUND',
    });
    expect(info).not.toHaveBeenCalled();
    expect(snapshot(cwd)).toEqual(original);
    expect(readIdentity(cwd, 1).title).toBe('旧标题');
  });
});

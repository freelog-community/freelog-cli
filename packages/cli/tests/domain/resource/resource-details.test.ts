import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readResourceDetails } from '../../../src/domain/resource/details';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { setCredentialStoreForTests, workspaceAuthPath, writeAuth } from '../../../src/local/auth';
import { createIdentity } from '../../../src/local/identity';
import { writeDraft } from '../../../src/local/draft';
import { pendingOperationFilePath } from '../../../src/local/pendingOperation';
import { transactionFilePath } from '../../../src/local/transaction';

const id = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const source = {
  resourceId: id,
  resourceName: 'alice/picture',
  resourceTitle: '线上标题',
  resourceTypeCode: 'RT004001',
  subjectType: 1,
  userId: 7,
  intro: '',
  tags: [] as string[],
  coverImages: [] as string[],
  status: 4,
  latestVersion: '1.0.0',
};
const ok = (data: unknown = source) => ({ ret: 0, errCode: 0, data });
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

describe('资源资料只读查询：身份/信封/账号稳定性（管理02）', () => {
  let root: string, cwd: string, homeDir: string;
  beforeEach(async () => {
    root = mkdtempSync(path.join(tmpdir(), 'freelog-resource-details-'));
    cwd = path.join(root, 'work');
    homeDir = path.join(root, 'home');
    mkdirSync(cwd);
    mkdirSync(homeDir);
    const credentials = new Map<string, string>();
    setCredentialStoreForTests({
      get: (key) => credentials.get(key),
      set: (key, value) => credentials.set(key, value),
      delete: (key) => credentials.delete(key),
    });
    applyCliEnv({ flag: 'dev' });
    await signIn(7);
  });
  afterEach(() => {
    resetEnvForTests();
    setCredentialStoreForTests();
    if (path.dirname(root) !== path.resolve(tmpdir()) || !path.basename(root).startsWith('freelog-resource-details-'))
      throw new Error('Unexpected resource-details fixture root');
    rmSync(root, { recursive: true, force: true });
  });
  async function signIn(userId: number) {
    writeAuth(workspaceAuthPath(cwd), { env: 'dev', userId, loginName: 'alice', token: 'SYNTHETIC_TOKEN' });
  }
  const input = () => ({ cwd, homeDir, source: id });
  function local() {
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: id,
      resourceName: 'alice/picture',
      name: 'picture',
      title: '旧缓存',
      typeCode: 'RT004001',
      filePath: 'picture.png',
      env: 'dev',
    });
  }

  it.each([0, 1, 2, 4])('本人status=%s无需上架/写权限，未发行允许空latest', async (status) => {
    const data = { ...source, status, latestVersion: status === 0 ? '' : '1.0.0' };
    const info = vi.fn(async () => ok({ ...data, internalValue: 'SYNTHETIC_PRIVATE' }));
    const before = snapshot(root);
    const result = await readResourceDetails({ ...input(), apis: { info } });
    expect(result).toEqual(data);
    expect(info).toHaveBeenCalledExactlyOnceWith({ resourceIdOrName: id });
    expect(snapshot(root)).toEqual(before);
  });

  it('完整授权名精确查询，不把同一owner的另一资源当作目标', async () => {
    const info = vi.fn(async () => ok({ ...source, resourceName: 'alice/another' }));
    await expect(readResourceDetails({ ...input(), source: 'alice/picture', apis: { info } })).rejects.toMatchObject({
      code: 'RESOURCE_INFO_IDENTITY_MISMATCH',
    });
    expect(info).toHaveBeenCalledExactlyOnceWith({ resourceIdOrName: 'alice/picture' });
  });
  it.each([{ errcode: 0 }, { errCode: 0, errcode: 0 }])('合法别名详情信封原样投影且保持工作区：%j', async (codes) => {
    local();
    writeDraft(cwd, 1, { description: '保留稿' });
    const before = snapshot(root);
    const info = vi.fn(async () => ({ ret: 0, ...codes, data: source }));
    expect(await readResourceDetails({ ...input(), apis: { info } })).toEqual(source);
    expect(info).toHaveBeenCalledExactlyOnceWith({ resourceIdOrName: id });
    expect(snapshot(root)).toEqual(before);
  });
  it('冲突详情信封携合法DTO仍拒绝，身份及稿字节不变', async () => {
    local();
    writeDraft(cwd, 1, { description: '保留稿' });
    const before = snapshot(root);
    const info = vi.fn(async () => ({ ...ok(), errcode: 9 }));
    await expect(readResourceDetails({ ...input(), apis: { info } })).rejects.toMatchObject({
      code: 'RESOURCE_INFO_RESPONSE_INVALID',
    });
    expect(info).toHaveBeenCalledTimes(1);
    expect(snapshot(root)).toEqual(before);
  });

  it.each(['标题', 'id:aaaaaaaaaaaaaaaaaaaaaaaa', 'name:alice/picture', 'alice/picture/extra', ' alice/picture', ''])(
    '无效线上目标%s在请求前拒绝，不按标题或选择器猜测',
    async (target) => {
      const info = vi.fn(async () => ok());
      await expect(readResourceDetails({ ...input(), source: target, apis: { info } })).rejects.toMatchObject({
        code: 'RESOURCE_INFO_TARGET_INVALID',
      });
      expect(info).not.toHaveBeenCalled();
    },
  );

  it.each([
    { resourceId: 'bbbbbbbbbbbbbbbbbbbbbbbb', code: 'RESOURCE_INFO_IDENTITY_MISMATCH' },
    { userId: 8, code: 'RESOURCE_INFO_NOT_OWNER' },
    { userId: '7', code: 'RESOURCE_INFO_RESPONSE_INVALID' },
    { subjectType: 4, code: 'RESOURCE_INFO_SUBJECT_INVALID' },
    { subjectType: '1', code: 'RESOURCE_INFO_SUBJECT_INVALID' },
    { resourceName: '', code: 'RESOURCE_INFO_RESPONSE_INVALID' },
    { resourceTitle: null, code: 'RESOURCE_INFO_RESPONSE_INVALID' },
    { resourceTypeCode: '', code: 'RESOURCE_INFO_RESPONSE_INVALID' },
    { intro: undefined, code: 'RESOURCE_INFO_RESPONSE_INVALID' },
    { tags: ['ok', 1], code: 'RESOURCE_INFO_RESPONSE_INVALID' },
    { coverImages: {}, code: 'RESOURCE_INFO_RESPONSE_INVALID' },
    { status: 3, code: 'RESOURCE_INFO_RESPONSE_INVALID' },
    { latestVersion: undefined, code: 'RESOURCE_INFO_RESPONSE_INVALID' },
  ])('可信信封中的字段异常$code仍拒绝成功投影', async ({ code, ...patch }) => {
    await expect(
      readResourceDetails({ ...input(), apis: { info: async () => ok({ ...source, ...patch }) } }),
    ).rejects.toMatchObject({ code });
  });

  it.each([
    source,
    { data: source },
    { ret: 0, data: source },
    { ret: '0', errCode: 0, data: source },
    { ret: 1, errCode: 0, data: source },
    { ret: 0, errCode: 1, data: source },
    { ...ok(), errcode: 1 },
    { ...ok(), errcode: null },
    { ret: 0, errCode: 0 },
    ok([]),
  ])('非严格成功信封不因携带资料变成成功（%#）', async (response) => {
    await expect(readResourceDetails({ ...input(), apis: { info: async () => response } })).rejects.toMatchObject({
      code: 'RESOURCE_INFO_RESPONSE_INVALID',
    });
  });

  it.each([id, 'alice/picture'])('成功null表示精确目标%s不存在，仍保留全部本地字节', async (target) => {
    local();
    writeDraft(cwd, 1, { description: '保留稿' });
    const before = snapshot(root);
    await expect(
      readResourceDetails({ ...input(), source: target, apis: { info: async () => ok(null) } }),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND', message: '资源不存在，请检查资源ID' });
    expect(snapshot(root)).toEqual(before);
  });

  it('合法可选小写errcode=0被接受，投影不返回平台内部字段且数组不共享', async () => {
    const data = { ...source, tags: ['原创'], coverImages: ['https://image.invalid/cover.png'], privateSecret: 'fake' };
    const result = await readResourceDetails({
      ...input(),
      apis: { info: async () => ({ ...ok(data), errcode: 0 }) },
    });
    expect(result).toEqual({ ...source, tags: ['原创'], coverImages: ['https://image.invalid/cover.png'] });
    result.tags.push('仅修改返回值');
    result.coverImages.length = 0;
    expect(data.tags).toEqual(['原创']);
    expect(data.coverImages).toEqual(['https://image.invalid/cover.png']);
  });

  it('本地目标查询只读身份/稿，已有pending/事务不前滚、不清理、不刷标题', async () => {
    local();
    writeDraft(cwd, 1, { description: '本地稿' });
    writeFileSync(pendingOperationFilePath(cwd), '{preserved unknown');
    writeFileSync(transactionFilePath(cwd), '{preserved transaction');
    const before = snapshot(root);
    expect(await readResourceDetails({ cwd, homeDir, file: 'file:1.json', apis: { info: async () => ok() } })).toEqual(
      source,
    );
    expect(snapshot(root)).toEqual(before);
  });

  it('本地缓存授权名与远端不一致时拒绝，不用标题相同代替身份', async () => {
    local();
    await expect(
      readResourceDetails({
        cwd,
        homeDir,
        file: 'file:1.json',
        apis: { info: async () => ok({ ...source, resourceName: 'alice/renamed' }) },
      }),
    ).rejects.toMatchObject({ code: 'RESOURCE_INFO_IDENTITY_MISMATCH' });
  });

  it('本地身份环境不匹配时请求前拒绝；显式线上目标仍按当前登录环境独立读取', async () => {
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: id,
      resourceName: 'alice/picture',
      name: 'picture',
      title: '缓存标题',
      typeCode: 'RT004001',
      filePath: 'picture.png',
      env: 'test',
    });
    const info = vi.fn(async () => ok());
    await expect(readResourceDetails({ cwd, homeDir, apis: { info } })).rejects.toMatchObject({
      code: 'RESOURCE_ENV_MISMATCH',
    });
    expect(info).not.toHaveBeenCalled();
    expect(await readResourceDetails({ ...input(), apis: { info } })).toEqual(source);
  });

  it('仅init的未绑定身份不能当成线上资料，且不发送请求', async () => {
    createIdentity(cwd, { subject: 'resource', typeCode: 'RT004001', filePath: 'picture.png' });
    const info = vi.fn(async () => ok());
    await expect(readResourceDetails({ cwd, homeDir, apis: { info } })).rejects.toMatchObject({
      code: 'GATE_NO_RESOURCE',
    });
    expect(info).not.toHaveBeenCalled();
  });

  it('显式线上位置参数也必须登录，不能绕过账号读取', async () => {
    rmSync(workspaceAuthPath(cwd));
    const info = vi.fn(async () => ok());
    await expect(readResourceDetails({ ...input(), apis: { info } })).rejects.toMatchObject({
      code: 'AUTH_REQUIRED',
    });
    expect(info).not.toHaveBeenCalled();
  });

  it('领域入口也拒绝同时提供位置目标和本地选择器', async () => {
    const info = vi.fn(async () => ok());
    await expect(readResourceDetails({ ...input(), file: '', apis: { info } })).rejects.toMatchObject({
      code: 'RESOURCE_INFO_TARGET_CONFLICT',
    });
    expect(info).not.toHaveBeenCalled();
  });

  it.each(['success', 'throw'] as const)('请求%s期间切换账号，返回前拒绝旧账号资料/异常', async (result) => {
    await expect(
      readResourceDetails({
        ...input(),
        apis: {
          info: async () => {
            await signIn(8);
            if (result === 'throw') throw new Error('SYNTHETIC_SECRET');
            return ok();
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'RESOURCE_INFO_CONTEXT_CHANGED' });
  });

  it('请求期间环境变化，成功数据仍不得输出', async () => {
    await expect(
      readResourceDetails({
        ...input(),
        apis: {
          info: async () => {
            applyCliEnv({ flag: 'test' });
            return ok();
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'RESOURCE_INFO_CONTEXT_CHANGED' });
  });
});

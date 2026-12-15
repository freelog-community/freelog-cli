import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../../src/bin/program';
import { isInteractive, selectQuestion } from '../../src/core/tty';
import { loginAccount } from '../../src/domain/account/login';
import { createResource } from '../../src/domain/resource/create';
import { syncResourceTitles } from '../../src/domain/resource/sync';
import { applyCliEnv, resetEnvForTests } from '../../src/domain/env';
import { setCredentialStoreForTests } from '../../src/local/auth';
import { createIdentity, identityFilePath } from '../../src/local/identity';
import { resolveIdentity } from '../../src/local/resolve';
import { transactionFilePath } from '../../src/local/transaction';
import { FServiceAPI } from '../../src/platform/api';

vi.mock('../../src/core/tty', async (original) => ({
  ...(await original<typeof import('../../src/core/tty')>()),
  isInteractive: vi.fn(),
  selectQuestion: vi.fn(),
}));
vi.mock('../../src/platform/api', async (original) => {
  const actual = await original<typeof import('../../src/platform/api')>();
  return {
    ...actual,
    FServiceAPI: {
      ...actual.FServiceAPI,
      Resource: {
        ...actual.FServiceAPI.Resource,
        info: vi.fn(),
        create: vi.fn(),
        getResourceTypeInfoByCode: vi.fn(),
        resourceTypes: vi.fn(),
      },
    },
  };
});
function snapshot(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  const visit = (directory: string) => {
    for (const name of readdirSync(directory).sort()) {
      const file = path.join(directory, name);
      if (statSync(file).isDirectory()) {
        files[`${path.relative(root, file)}/`] = 'directory';
        visit(file);
      } else files[path.relative(root, file)] = readFileSync(file).toString('base64');
    }
  };
  visit(root);
  return files;
}
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
describe('显式空资源选择器不得退化为唯一目标/新建/批量（ARCH08）', () => {
  let root: string, cwd: string, homeDir: string;
  let credentialGet: ReturnType<typeof vi.fn>;
  const out: string[] = [],
    err: string[] = [];
  const error = { code: 'IDENTITY_RESOURCE_NOT_FOUND', message: '找不到资源选择器 ' };
  beforeEach(async () => {
    vi.resetAllMocks();
    root = mkdtempSync(path.join(tmpdir(), 'freelog-empty-selector-'));
    cwd = path.join(root, 'work');
    homeDir = path.join(root, 'home');
    mkdirSync(cwd);
    mkdirSync(homeDir);
    const values = new Map<string, string>();
    credentialGet = vi.fn((key: string) => values.get(key));
    setCredentialStoreForTests({
      get: credentialGet,
      set: (key, value) => {
        values.set(key, value);
      },
      delete: (key) => values.delete(key),
    });
    applyCliEnv({ flag: 'test' });
    await loginAccount({
      cwd,
      homeDir,
      loginName: 'alice',
      password: 'synthetic',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 'synthetic-token' } }),
    });
    credentialGet.mockClear();
    writeFileSync(path.join(cwd, 'new.mp4'), 'new artifact');
    vi.mocked(isInteractive).mockReturnValue(false);
    vi.mocked(FServiceAPI.Resource.info).mockImplementation(async (params) => {
      const id = params.resourceIdOrName;
      return {
        ret: 0,
        errCode: 0,
        data: id === 'alice/new' ? null : { resourceId: id, resourceTitle: '新标题', latestVersion: '1.0.0' },
      } as never;
    });
    vi.mocked(FServiceAPI.Resource.create).mockResolvedValue({
      ret: 0,
      data: { resourceId: 'res_new', resourceName: 'alice/new' },
    } as never);
    vi.mocked(FServiceAPI.Resource.getResourceTypeInfoByCode).mockResolvedValue({
      data: { code: 'VIDEO', name: '视频', status: 1, subjectType: 1, isTerminate: true },
    } as never);
    out.length = 0;
    err.length = 0;
    vi.spyOn(console, 'log').mockImplementation((value) => {
      out.push(`${String(value)}\n`);
    });
    vi.spyOn(console, 'error').mockImplementation((value) => {
      err.push(`${String(value)}\n`);
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    resetEnvForTests();
    expect(path.dirname(path.resolve(root))).toBe(path.resolve(tmpdir()));
    expect(path.basename(root).startsWith('freelog-empty-selector-')).toBe(true);
    rmSync(root, { recursive: true });
  });
  function identities(count: number) {
    for (let n = 1; n <= count; n += 1) {
      writeFileSync(path.join(cwd, `${n}.mp4`), `${n}`);
      createIdentity(cwd, {
        subject: 'resource',
        resourceId: `res_${n}`,
        resourceName: `alice/item-${n}`,
        name: `item-${n}`,
        title: `旧标题${n}`,
        typeCode: 'VIDEO',
        filePath: `${n}.mp4`,
        env: 'test',
      });
    }
  }
  function untouched(before: Record<string, string>) {
    expect(snapshot(root)).toEqual(before);
    expect(FServiceAPI.Resource.info).not.toHaveBeenCalled();
    expect(FServiceAPI.Resource.create).not.toHaveBeenCalled();
    expect(FServiceAPI.Resource.getResourceTypeInfoByCode).not.toHaveBeenCalled();
    expect(FServiceAPI.Resource.resourceTypes).not.toHaveBeenCalled();
    expect(credentialGet).not.toHaveBeenCalled();
    expect(selectQuestion).not.toHaveBeenCalled();
  }
  it.each([0, 1, 2])('resolveIdentity在%s份身份下均明确拒绝空串而非使用缺省路由', (count) => {
    identities(count);
    const before = snapshot(root);
    expect(() => resolveIdentity(cwd, '')).toThrow(expect.objectContaining(error));
    untouched(before);
  });
  it('直接create不忽略空串并新建线上壳', async () => {
    identities(1);
    const before = snapshot(root);
    await expect(
      createResource({
        cwd,
        homeDir,
        title: '新标题',
        name: 'new',
        type: 'VIDEO',
        file: 'new.mp4',
        selector: '',
        yes: true,
      }),
    ).rejects.toMatchObject(error);
    untouched(before);
  });
  it('直接sync不把空串解释为同步全部标题', async () => {
    identities(2);
    const before = snapshot(root);
    await expect(syncResourceTitles({ cwd, homeDir, selector: '' })).rejects.toMatchObject(error);
    untouched(before);
  });
  const commands = [
    ['status'],
    ['version', 'draft', 'description', '--description', '不能改'],
    ['version', 'option', 'rm', 'options_example'],
    ['create', '--title', '新标题', '--name', 'new', '--type', 'VIDEO', '--artifact', 'new.mp4'],
    ['bind', 'res_1', '--artifact', 'new.mp4'],
    ['resource', 'sync'],
  ];
  for (const argv of commands)
    it.each([false, true])(`实际CLI ${argv.join(' ')}：TTY=%s不问句、不读凭据、不请求`, async (interactive) => {
      identities(1);
      vi.mocked(isInteractive).mockReturnValue(interactive);
      const before = snapshot(root);
      expect(
        await runCli([...argv, '--resource', '', '--cwd', cwd, '--env', 'test', '--yes', '--json'], {
          writeOut: (text) => out.push(text),
          writeErr: (text) => err.push(text),
        }),
      ).toBe(4);
      expect(out.join('')).toBe(`${JSON.stringify({ ...error, category: 'not_found', outcome: 'error' })}\n`);
      expect(err.join('')).toBe('');
      untouched(before);
    });
  it.each([
    ['status'],
    ['version', 'option', 'rm', 'options_example'],
    ['create', '--title', '新标题', '--name', 'new', '--type', 'VIDEO', '--artifact', 'new.mp4'],
    ['resource', 'sync'],
  ])('实际CLI %j在空选择器时不能先前滚可信事务', async (...argv: string[]) => {
    identities(1);
    const file = identityFilePath(cwd, 1),
      beforeText = readFileSync(file, 'utf8');
    const afterText = `${JSON.stringify({ ...JSON.parse(beforeText), title: '事务后的标题' }, null, 2)}\n`;
    writeFileSync(
      transactionFilePath(cwd),
      JSON.stringify({
        schemaVersion: 1,
        entries: [
          {
            path: '1.json',
            before: beforeText,
            beforeSha256: digest(beforeText),
            after: afterText,
            afterSha256: digest(afterText),
          },
        ],
      }),
    );
    const before = snapshot(root);
    expect(
      await runCli([...argv, '--resource', '', '--cwd', cwd, '--env', 'test', '--yes', '--json'], {
        writeOut: (text) => out.push(text),
        writeErr: (text) => err.push(text),
      }),
    ).toBe(4);
    expect(out.join('')).toBe(`${JSON.stringify({ ...error, category: 'not_found', outcome: 'error' })}\n`);
    untouched(before);
  });
  it('未传selector仍可解析唯一身份，完整file/id/name/artifact选择仍精确', () => {
    identities(1);
    for (const selector of [undefined, 'file:1.json', 'id:res_1', 'name:alice/item-1', 'artifact:1.mp4'])
      expect(resolveIdentity(cwd, selector).n).toBe(1);
  });
  it('未传sync selector保持批量语义；显式合法selector只同步一份', async () => {
    identities(2);
    await syncResourceTitles({ cwd, homeDir });
    expect(FServiceAPI.Resource.info).toHaveBeenCalledTimes(2);
    vi.mocked(FServiceAPI.Resource.info).mockClear();
    await syncResourceTitles({ cwd, homeDir, selector: 'file:1.json' });
    expect(FServiceAPI.Resource.info).toHaveBeenCalledExactlyOnceWith({
      resourceIdOrName: 'res_1',
      isLoadLatestVersionInfo: 1,
    });
  });
});

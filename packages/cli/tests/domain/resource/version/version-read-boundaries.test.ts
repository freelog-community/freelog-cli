import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loginAccount } from '../../../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../../../src/domain/env';
import { showOnline } from '../../../../src/domain/resource/version/show';
import { draftPull } from '../../../../src/domain/resource/version/draftPull';
import { createIdentity } from '../../../../src/local/identity';
import { readDraft, writeDraft } from '../../../../src/local/draft';

describe('S07/S08 remote reads cannot cross identity, owner or resource boundaries', () => {
  let cwd: string, homeDir: string;
  const resourceId = 'resource_read_boundaries';
  const info = (patch: Record<string, unknown> = {}) => ({
    ret: 0,
    errCode: 0,
    data: {
      resourceId,
      userId: 7,
      status: 4,
      subjectType: 1,
      latestVersion: '1.1.0',
      baseUpcastResources: [],
      ...patch,
    },
  });
  const detail = (patch: Record<string, unknown> = {}) => ({
    ret: 0,
    errCode: 0,
    data: {
      resourceId,
      version: '1.1.0',
      fileSha1: 'a'.repeat(40),
      filename: 'new.txt',
      description: 'remote',
      dependencies: [],
      ...patch,
    },
  });
  const snapshot = (root: string): Record<string, string> => {
    const result: Record<string, string> = {};
    const walk = (directory: string) => {
      for (const name of readdirSync(directory).sort()) {
        const file = path.join(directory, name);
        if (statSync(file).isDirectory()) walk(file);
        else result[path.relative(root, file)] = readFileSync(file).toString('hex');
      }
    };
    walk(root);
    return result;
  };
  beforeEach(async () => {
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-read-boundaries-'));
    homeDir = mkdtempSync(path.join(tmpdir(), 'freelog-read-boundaries-home-'));
    applyCliEnv({ flag: 'test' });
    await loginAccount({
      cwd,
      homeDir,
      loginName: 'alice',
      password: 'synthetic',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 'synthetic' } }),
    });
    for (const [name, id] of [
      ['one', resourceId],
      ['two', 'resource_other'],
    ] as const) {
      const identity = createIdentity(cwd, {
        subject: 'resource',
        resourceId: id,
        resourceName: `alice/${name}`,
        name,
        typeCode: 'TEXT',
        filePath: `${name}.txt`,
        env: 'test',
      });
      writeFileSync(path.join(cwd, `${name}.txt`), `original-${name}`);
      writeDraft(cwd, identity.n, {
        fromVersion: '1.0.0',
        fileSha1: 'b'.repeat(40),
        filename: `${name}.txt`,
        description: `keep-${name}`,
      });
    }
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(cwd, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
    resetEnvForTests();
  });

  const failures: Array<[string, Record<string, unknown>, string]> = [
    ['different resource', { resourceId: 'other' }, 'VERSION_INFO_INVALID'],
    ['missing resource', { resourceId: undefined }, 'VERSION_INFO_INVALID'],
    ['different owner', { userId: 8 }, 'RESOURCE_NOT_OWNER'],
    ['missing owner', { userId: undefined }, 'VERSION_INFO_INVALID'],
    ['frozen status', { status: 2 }, 'RESOURCE_FROZEN'],
    ['frozen flag', { isFrozen: true }, 'RESOURCE_FROZEN'],
    ['collection', { subjectType: 4 }, 'VERSION_SUBJECT_INVALID'],
    ['missing subject', { subjectType: undefined }, 'VERSION_SUBJECT_INVALID'],
  ];
  it.each(failures)('show rejects %s before the version request', async (_name, patch, code) => {
    const before = snapshot(cwd),
      homeBefore = snapshot(homeDir),
      version = vi.fn(async () => detail());
    await expect(
      showOnline({
        cwd,
        homeDir,
        file: 'file:1.json',
        apis: { info: async () => info(patch), resourceVersionInfo1: version },
      }),
    ).rejects.toMatchObject({ code });
    expect(version).not.toHaveBeenCalled();
    expect(snapshot(cwd)).toEqual(before);
    expect(snapshot(homeDir)).toEqual(homeBefore);
  });
  for (const stage of ['initial', 'write'] as const) {
    it.each(failures)(`pull rejects %s at ${stage} check and preserves every draft`, async (_name, patch, code) => {
      const before = snapshot(cwd),
        homeBefore = snapshot(homeDir),
        version = vi.fn(async () => detail());
      const readInfo = vi
        .fn()
        .mockResolvedValueOnce(info(stage === 'initial' ? patch : {}))
        .mockResolvedValue(info(patch));
      const confirm = vi.fn(async () => true);
      await expect(
        draftPull({
          cwd,
          homeDir,
          file: 'file:1.json',
          confirmOverwrite: confirm,
          apis: { info: readInfo, resourceVersionInfo1: version },
        }),
      ).rejects.toMatchObject({ code });
      expect(version).toHaveBeenCalledTimes(stage === 'initial' ? 0 : 1);
      expect(confirm).toHaveBeenCalledTimes(stage === 'initial' ? 0 : 1);
      expect(snapshot(cwd)).toEqual(before);
      expect(snapshot(homeDir)).toEqual(homeBefore);
    });
  }
  it.each([{ resourceId: 'other' }, { resourceId: undefined }, { version: '9.0.0' }, { version: undefined }])(
    'pull refuses mismatched source %j even with a valid SHA',
    async (patch) => {
      const before = snapshot(cwd),
        confirm = vi.fn(async () => true);
      await expect(
        draftPull({
          cwd,
          homeDir,
          file: 'file:1.json',
          confirmOverwrite: confirm,
          apis: { info: async () => info(), resourceVersionInfo1: async () => detail(patch) },
        }),
      ).rejects.toMatchObject({ code: 'VERSION_INFO_INVALID' });
      expect(confirm).not.toHaveBeenCalled();
      expect(snapshot(cwd)).toEqual(before);
    },
  );
  it('an owned ordinary resource still shows and pulls the exact source without touching a sibling', async () => {
    const sibling = readFileSync(path.join(cwd, '.freelog/2.version.json'));
    await expect(
      showOnline({
        cwd,
        homeDir,
        file: 'file:1.json',
        json: true,
        apis: {
          info: async () => info(),
          getVersionListByResourceID: async () => ({ ret: 0, errCode: 0, data: [{ version: '1.1.0' }] }),
          resourceVersionInfo1: async () => detail(),
        },
      }),
    ).resolves.toContain('new.txt');
    await expect(
      draftPull({
        cwd,
        homeDir,
        file: 'file:1.json',
        yes: true,
        apis: { info: async () => info(), resourceVersionInfo1: async () => detail() },
      }),
    ).resolves.toContain('已覆盖');
    expect(readDraft(cwd, 1)).toMatchObject({ fromVersion: '1.1.0', fileSha1: 'a'.repeat(40), description: 'remote' });
    expect(readFileSync(path.join(cwd, '.freelog/2.version.json'))).toEqual(sibling);
  });
});

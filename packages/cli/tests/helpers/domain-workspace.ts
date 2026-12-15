import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, vi } from 'vitest';
import { loginAccount } from '../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../src/domain/env';
import { FServiceAPI } from '../../src/platform/api';
import { sseResult } from './sse';
import { readIdentity } from '../../src/local/identity';
import { readDraft } from '../../src/local/draft';
import type { FilePreparation } from '../../src/domain/resource/version/fileRules';

/** Explicit contract-only fixture for direct submit tests; it never claims real preparation. */
export function filePreparationFixture(cwd: string, actor: { userId: number; env: string }): FilePreparation {
  const identity = readIdentity(cwd, 1);
  const draft = readDraft(cwd, 1)!;
  const local = identity.filePath ? path.resolve(cwd, identity.filePath) : undefined;
  return {
    sha1: draft.fileSha1!,
    bytes: local && existsSync(local) ? statSync(local).size : 0,
    source: identity.storageSource ? 'storage' : 'local',
    resourceId: identity.resourceId!,
    typeCode: identity.typeCode,
    ...actor,
    confirmedResourceIds: [],
  };
}

/** Synthetic platform type DTO shared only by suites which opt into these request fixtures. */
export function fileTypeFixture(code: string) {
  return {
    ret: 0,
    errCode: 0,
    data: {
      code,
      name: code,
      status: 1,
      subjectType: [1],
      isTerminate: true,
      attrs: [],
      resourceConfig: { fileCommitMode: [1, 2], fileMaxSize: 200, fileMaxSizeUnit: 1 },
    },
  };
}

/** Register a fresh project/home and the existing SDK defaults for every test in a suite. */
export function useDomainWorkspace(onReady: (workspace: { cwd: string; homeDir: string }) => void): void {
  const originalEnv = process.env.FREELOG_ENV;
  let cwd: string;
  let homeDir: string;
  beforeEach(() => {
    vi.spyOn(FServiceAPI.Resource, 'getResourceTypeInfoByCode').mockImplementation(
      async ({ code }) => fileTypeFixture(code) as never,
    );
    vi.spyOn(FServiceAPI.Resource, 'getResourceBySha1').mockResolvedValue({ ret: 0, errCode: 0, data: [] } as never);
    vi.spyOn(FServiceAPI.Storage, 'filesListInfoSse').mockImplementation(
      sseResult({ metaAnalyzeStatus: 2, metaInfoArray: [] }) as never,
    );
    // 版本附加字段来自无SHA类型元数据；本共享夹具显式声明没有字段，非空场景自行覆盖。
    vi.spyOn(FServiceAPI.Storage, 'filesInfo').mockResolvedValue({
      ret: 0,
      errCode: 0,
      data: { metaInfoArray: [] },
    } as never);
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-rest-'));
    homeDir = mkdtempSync(path.join(tmpdir(), 'freelog-home-'));
    process.env.FREELOG_ENV = 'dev';
    applyCliEnv({ flag: 'test' });
    onReady({ cwd, homeDir });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(cwd, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
    if (originalEnv === undefined) delete process.env.FREELOG_ENV;
    else process.env.FREELOG_ENV = originalEnv;
    resetEnvForTests();
  });
}

/** Authenticate only against a synthetic API; the global setup keeps credentials in memory. */
export async function loginDomainWorkspace(cwd: string, homeDir: string): Promise<void> {
  applyCliEnv({ flag: 'test' });
  await loginAccount({
    cwd,
    homeDir,
    loginName: 'alice',
    password: 'x',
    loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 't' } }),
  });
}

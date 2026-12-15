vi.mock('../../src/platform/api', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/platform/api')>();
  const { activeDependencyContracts } = await import('../helpers/dependency-contracts');
  return {
    ...original,
    FServiceAPI: {
      ...original.FServiceAPI,
      Contract: { ...original.FServiceAPI.Contract, batchContracts: vi.fn(activeDependencyContracts) },
    },
  };
});
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loginAccount } from '../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../src/domain/env';
import { attrAdd } from '../../src/domain/resource/version/form/attr';
import { parseLine } from '../../src/domain/resource/version/form/parseLine';
import { readDraft } from '../../src/local/draft';
import { createIdentity } from '../../src/local/identity';
import { draftEditResourceInfo } from '../helpers/draft-edit-workspace';
import { sseEvents } from '../helpers/sse';

describe('S26–S35 文件属性', () => {
  let cwd: string;

  beforeEach(async () => {
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-s4-'));
    applyCliEnv({ flag: 'test' });
    await loginAccount({
      cwd,
      homeDir: cwd,
      loginName: 'alice',
      password: 'x',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 1, username: 'alice', token: 't' } }),
    });
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'res_clip',
      name: 'clip',
      typeCode: 'VIDEO',
      filePath: 'clip.mp4',
      env: 'test',
    });
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
    resetEnvForTests();
  });

  it('S26 一行式加属性', async () => {
    expect(parseLine('名称=宽 键=width 值=1').key).toBe('width');
    await attrAdd(cwd, {
      line: '名称=宽 键=width 值=1',
      yes: true,
      apis: {
        info: draftEditResourceInfo('res_clip', 1),
        getByCode: async () => ({ ret: 0, errCode: 0, data: { attrs: [] } }),
        filesInfo: async () => ({ ret: 0, errCode: 0, data: { metaInfoArray: [] } }),
      },
    });
    expect(readDraft(cwd, 1)?.customPropertyDescriptors?.[0]?.key).toBe('width');
  });

  it('S27 --yes 且本地不在须 --artifact；S35 SSE 未完成文案', async () => {
    const { confirmLocalPath } = await import('../../src/domain/resource/version/file');
    const { waitAnalyze } = await import('../../src/domain/artifacts/analyze');
    const identity = {
      n: 1,
      schemaVersion: 1 as const,
      subject: 'resource' as const,
      name: 'clip',
      typeCode: 'VIDEO',
      filePath: 'gone.mp4',
    };
    expect(() => confirmLocalPath(identity, undefined, true, cwd)).toThrow(/请 --artifact/);

    await expect(
      waitAnalyze('sha', 'VIDEO', { filesListInfoSse: sseEvents({ metaAnalyzeStatus: 1 }) }),
    ).rejects.toMatchObject({ code: 'FILE_ANALYZE_STREAM_INCOMPLETE' });
  });
});

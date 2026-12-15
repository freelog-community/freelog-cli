import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { waitAnalyze } from '../../../../src/domain/artifacts/analyze';
import { assertArtifactPath, zipDirectoryContents } from '../../../../src/domain/resource/version/zip';
import { sseEvents, sseResult } from '../../../helpers/sse';
import { useDomainWorkspace } from '../../../helpers/domain-workspace';

vi.mock('../../../../src/platform/api', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../../src/platform/api')>();
  return {
    ...original,
    FServiceAPI: {
      ...original.FServiceAPI,
      Resource: { ...original.FServiceAPI.Resource },
      Storage: { ...original.FServiceAPI.Storage },
    },
  };
});

describe('版本产物与解析', () => {
  let cwd: string;
  useDomainWorkspace((workspace) => {
    cwd = workspace.cwd;
  });

  it('RT001/002 的目录临时压缩、文件直传；其它类型目录失败', async () => {
    const dir = path.join(cwd, 'dist');
    mkdirSync(dir);
    writeFileSync(path.join(dir, 'index.js'), 'ok');
    expect(() => assertArtifactPath('VIDEO', dir)).toThrow(/不支持文件夹/);
    writeFileSync(path.join(cwd, 'a.zip'), 'zip');
    expect(() => assertArtifactPath('RT001', path.join(cwd, 'a.zip'))).not.toThrow();
    const zip = await zipDirectoryContents(dir);
    try {
      expect(zip.endsWith('.zip')).toBe(true);
    } finally {
      // ZIP位于系统临时目录，工程fixture清理不到；断言失败也回收本次返回文件。
      rmSync(zip);
    }
  });

  it('SSE 连接不产出终态时失败，收到终态时完成', async () => {
    await expect(
      waitAnalyze('sha', 'VIDEO', { filesListInfoSse: sseEvents({ metaAnalyzeStatus: 1 }) }),
    ).rejects.toMatchObject({ code: 'FILE_ANALYZE_STREAM_INCOMPLETE' });

    const done = await waitAnalyze('sha', 'VIDEO', { filesListInfoSse: sseResult({ metaAnalyzeStatus: 2 }) });
    expect(done.metaAnalyzeStatus).toBe(2);
  });
});

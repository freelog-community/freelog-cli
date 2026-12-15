import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { draftDiscard } from '../../../../src/domain/resource/version/draftDiscard';
import { showLocal } from '../../../../src/domain/resource/version/show';
import { deleteDraft, readDraft, writeDraft } from '../../../../src/local/draft';
import { createIdentity } from '../../../../src/local/identity';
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

describe('版本工作稿存储与本地操作', () => {
  let cwd: string;
  useDomainWorkspace((workspace) => {
    cwd = workspace.cwd;
  });

  it('工作稿读写删，坏文件失败', () => {
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'res_draft',
      name: 'a',
      typeCode: 'VIDEO',
      filePath: 'draft.mp4',
    });
    const draft = writeDraft(cwd, 1, {
      fileSha1: 'abc',
      filename: 'a.mp4',
      description: 'd',
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    expect(readDraft(cwd, 1)?.fileSha1).toBe('abc');
    expect(draft.baseUpcastResources).toEqual([]);
    writeFileSync(path.join(cwd, '.freelog', '1.version.json'), '{');
    expect(() => readDraft(cwd, 1)).toThrow(/无法解析/);
    writeDraft(cwd, 1, draft);
    expect(deleteDraft(cwd, 1)).toBe(true);
    expect(readDraft(cwd, 1)).toBeUndefined();
  });

  it('show --local 不打版本接口；discard 没稿退出句', async () => {
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'res_show',
      name: 'a',
      typeCode: 'VIDEO',
      filePath: 'show.mp4',
    });
    await expect(draftDiscard(cwd)).resolves.toBe('没有工作稿');
    writeDraft(cwd, 1, {
      fileSha1: 'abc',
      filename: 'a.mp4',
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    expect(showLocal(cwd)).toContain('abc');
    expect(showLocal(cwd)).toContain('这是本地未提交的版本工作稿');
    await expect(draftDiscard(cwd, undefined, true)).resolves.toBe('已丢掉工作稿');
    expect(() => showLocal(cwd)).toThrow(/没有本地版本工作稿/);
  });
});

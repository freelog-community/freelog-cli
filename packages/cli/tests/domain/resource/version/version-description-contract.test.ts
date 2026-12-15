import { describe, expect, it, vi } from 'vitest';
import { readDraft, writeDraft } from '../../../../src/local/draft';
import { createIdentity } from '../../../../src/local/identity';
import { useDomainWorkspace, loginDomainWorkspace as login } from '../../../helpers/domain-workspace';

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

describe('已发布版本说明契约', () => {
  let cwd: string;
  let homeDir: string;
  useDomainWorkspace((workspace) => {
    cwd = workspace.cwd;
    homeDir = workspace.homeDir;
  });

  it('S16 description 只改线上不写稿', async () => {
    await login(cwd, homeDir);
    createIdentity(cwd, {
      subject: 'resource',
      name: 'n',
      typeCode: 'VIDEO',
      filePath: 'discard.mp4',
      resourceId: 'res_d',
      env: 'test',
    });
    writeDraft(cwd, 1, {
      fromVersion: '1.0.0',
      fileSha1: 'abc',
      filename: 'a.mp4',
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    const { updateOnlineDescription } = await import('../../../../src/domain/resource/version/description');
    const descriptions: Record<string, string> = { '1.0.0': '旧说明', '2.0.0': '最新说明' };
    const updateResourceVersionInfo = vi.fn(async (params: Record<string, unknown>) => {
      descriptions[String(params.version)] = String(params.description);
      return { ret: 0, errCode: 0, data: {} };
    });
    const info = vi.fn(async () => ({
      ret: 0,
      errCode: 0,
      data: { baseUpcastResources: [], latestVersion: '2.0.0', resourceId: 'res_d', userId: 7, status: 4 },
    }));
    const getVersionListByResourceID = async () => ({
      ret: 0,
      errCode: 0,
      data: [{ version: '1.0.0' }, { version: '2.0.0' }],
    });
    const resourceVersionInfo1 = async (params: Record<string, unknown>) => ({
      ret: 0,
      errCode: 0,
      data: {
        resourceId: 'res_d',
        version: params.version,
        description: descriptions[String(params.version)],
        fileSha1: 'a'.repeat(40),
        filename: 'a.mp4',
      },
    });
    await updateOnlineDescription({
      cwd,
      homeDir,
      version: '1.0.0',
      description: '只改描述',
      apis: {
        info,
        getVersionListByResourceID,
        resourceVersionInfo1,
        updateResourceVersionInfo,
      },
    });
    expect(updateResourceVersionInfo).toHaveBeenCalledWith({
      resourceId: 'res_d',
      version: '1.0.0',
      description: '只改描述',
    });

    updateResourceVersionInfo.mockClear();
    await updateOnlineDescription({
      cwd,
      homeDir,
      description: '',
      apis: {
        info,
        getVersionListByResourceID,
        resourceVersionInfo1,
        updateResourceVersionInfo,
      },
    });
    expect(updateResourceVersionInfo).toHaveBeenCalledWith({
      resourceId: 'res_d',
      version: '2.0.0',
      description: '',
    });
    expect(readDraft(cwd, 1)?.fileSha1).toBe('abc');
  });
});

import { describe, expect, it, vi } from 'vitest';
import { updateListing } from '../../../src/domain/resource/listing';
import { offlineResource, onlineResource, validateForOnline } from '../../../src/domain/resource/online';
import { validateOnline } from '../../../src/domain/resource/validate';
import { createIdentity } from '../../../src/local/identity';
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

describe('资源资料与上下架流程', () => {
  let cwd: string;
  let homeDir: string;
  useDomainWorkspace((workspace) => {
    cwd = workspace.cwd;
    homeDir = workspace.homeDir;
  });

  it('listing payload 无 status；online 门禁；offline status 4', async () => {
    await login(cwd, homeDir);
    createIdentity(cwd, {
      subject: 'resource',
      name: 'n',
      typeCode: 'VIDEO',
      filePath: 'listing.mp4',
      resourceId: 'res_l',
      env: 'test',
    });
    const listingRemote: Record<string, unknown> = {
      resourceId: 'res_l',
      userId: 7,
      subjectType: 1,
      status: 4,
      resourceName: 'owner/n',
      resourceTitle: '旧标题',
      intro: '',
      tags: [],
      coverImages: [],
      latestVersion: '1.0.0',
      policies: [{ status: 1 }],
    };
    const listingInfo = async () => ({ ret: 0, errCode: 0, data: structuredClone(listingRemote) });
    const payload = await updateListing({
      cwd,
      homeDir,
      title: '新标题',
      yes: true,
      apis: {
        info: listingInfo,
        update: async (body) => {
          expect(body).not.toHaveProperty('status');
          Object.assign(listingRemote, body);
          return { ret: 0, errCode: 0, data: {} };
        },
      },
    });
    expect(payload).not.toHaveProperty('status');

    expect(() => validateForOnline({ latestVersion: '1.0.0', policies: [] })).toThrow(/至少一条启用策略/);
    await expect(
      validateOnline({
        cwd,
        homeDir,
        forTarget: 'online',
        apis: {
          info: async () => ({
            ret: 0,
            errCode: 0,
            data: {
              resourceId: 'res_l',
              ownerId: 7,
              subjectType: 1,
              status: 2,
              latestVersion: '1.0.0',
              policies: [{ status: 1 }],
            },
          }),
        },
      }),
    ).rejects.toMatchObject({ code: 'RESOURCE_FROZEN' });
    const update = vi.fn(async (body: Record<string, unknown>) => {
      Object.assign(listingRemote, body);
      return { ret: 0, errCode: 0, data: {} };
    });
    await onlineResource({
      cwd,
      homeDir,
      yes: true,
      apis: {
        info: listingInfo,
        update,
      },
    });
    expect(update).toHaveBeenCalledWith({ resourceId: 'res_l', status: 1 });
    await offlineResource({
      cwd,
      homeDir,
      yes: true,
      apis: {
        info: listingInfo,
        update,
      },
    });
    expect(update).toHaveBeenLastCalledWith({ resourceId: 'res_l', status: 4 });
  });
});

import { describe, expect, it, vi } from 'vitest';
import { initProject } from '../../../src/domain/init/scaffold';
import { useDomainWorkspace } from '../../helpers/domain-workspace';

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

describe('主题模板初始化契约', () => {
  let cwd: string;
  useDomainWorkspace((workspace) => {
    cwd = workspace.cwd;
  });

  it('init theme 后可走 S36 字段', async () => {
    const created = await initProject({
      cwd,
      shortcut: 'theme',
      template: 'vite-vue',
      yes: true,
      templateSource: async () => undefined,
    });
    expect(created.typeCode).toBe('RT001');
    expect(created.filePath).toBe('dist');
  });
});

import { afterEach, expect, it, vi } from 'vitest';
import { createInitCommand } from '../../src/commands/project/init';
import { createBindCommand } from '../../src/commands/project/bind';
import { createCreateVersionCommand } from '../../src/commands/version/create-version';
import { createUpdateVersionCommand } from '../../src/commands/version/update-version';
import { createCreateCommand } from '../../src/commands/create/create';
import { initProject } from '../../src/domain/init/scaffold';
import { bindResource } from '../../src/domain/resource/bind';
import { runCreateVersion } from '../../src/domain/resource/version/createVersion';
import { runUpdateVersion } from '../../src/domain/resource/version/updateVersion';
import { createResource } from '../../src/domain/resource/create';
import { terminalPrompts } from '../../src/adapters/terminalInteraction';
import { headlessPrompts } from '../../src/core/headlessInteraction';
vi.mock('../../src/domain/init/scaffold', () => ({ initProject: vi.fn(async () => ({ n: 1 })) }));
vi.mock('../../src/domain/resource/bind', () => ({ bindResource: vi.fn(async () => ({ n: 1 })) }));
vi.mock('../../src/domain/resource/version/createVersion', () => ({
  runCreateVersion: vi.fn(async () => ({
    resourceId: 'resource',
    outcome: 'prepared',
    version: null,
    draftRetained: true,
  })),
}));
vi.mock('../../src/domain/resource/version/updateVersion', () => ({
  runUpdateVersion: vi.fn(async () => ({
    resourceId: 'resource',
    outcome: 'published',
    version: '1.1.0',
    draftRetained: false,
  })),
}));
vi.mock('../../src/domain/resource/create', () => ({
  createResource: vi.fn(async () => ({ resourceId: 'resource' })),
}));
vi.mock('../../src/domain/account/requireAuth', () => ({ requireAuth: vi.fn(() => ({ userId: 7 })) }));
vi.mock('../../src/domain/resourceTypes/service', () => ({ getTypeInfo: vi.fn(async () => ({ code: 'RT006003' })) }));
afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});
const cases = [
  { name: 'init', make: createInitCommand, args: ['native-project', '--type', 'RT006003'], mock: initProject },
  { name: 'bind', make: createBindCommand, args: ['resource'], mock: bindResource },
  { name: 'prepare', make: createCreateVersionCommand, args: ['--prepare'], mock: runCreateVersion },
  { name: 'update', make: createUpdateVersionCommand, args: ['--version', '1.1.0', '--yes'], mock: runUpdateVersion },
  {
    name: 'create',
    make: createCreateCommand,
    args: ['--title', 'Title', '--type', 'RT006003', '--name', 'photo'],
    mock: createResource,
  },
];
for (const c of cases)
  it.each([false, true])(`${c.name} forwards per-invocation prompts (json=%s)`, async (json) => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await c
      .make()
      .parseAsync([...c.args, '--storage-object', 'object-1', ...(json ? ['--json'] : [])], { from: 'user' });
    expect(vi.mocked(c.mock).mock.calls[0]![0]).toHaveProperty('prompts', json ? headlessPrompts : terminalPrompts);
  });

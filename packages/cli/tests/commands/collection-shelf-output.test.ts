import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCollectionShelfCommands } from '../../src/commands/collection/shelf';
import * as shelf from '../../src/domain/collection/shelf';
import * as tty from '../../src/core/tty';

afterEach(() => vi.restoreAllMocks());

describe('PC54真实dev发现：合集范围变更的JSON结果', () => {
  it.each([
    { command: 'online', visibility: 'unlisted', status: 8 as const, changed: true },
    { command: 'online', visibility: 'public', status: 1 as const, changed: true },
    { command: 'online', visibility: 'unlisted', status: 8 as const, changed: false },
    { command: 'offline', visibility: undefined, status: 4 as const, changed: true },
  ])(
    '$command/$visibility/$changed 输出一次精确DTO，不混入中文成功句',
    async ({ command, visibility, status, changed }) => {
      const result = { resourceId: 'owned-collection', status, changed };
      vi.spyOn(tty, 'isInteractive').mockReturnValue(true);
      const online = vi
        .spyOn(shelf, 'onlineCollection')
        .mockResolvedValue(result as Awaited<ReturnType<typeof shelf.onlineCollection>>);
      const offline = vi
        .spyOn(shelf, 'offlineCollection')
        .mockResolvedValue(result as Awaited<ReturnType<typeof shelf.offlineCollection>>);
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      await createCollectionShelfCommands()
        .find((item) => item.name() === command)!
        .parseAsync(['--json', '--yes', '--env', 'dev', ...(visibility ? ['--visibility', visibility] : [])], {
          from: 'user',
        });
      expect(log).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(log.mock.calls[0]![0]))).toEqual(result);
      expect(command === 'online' ? online : offline).toHaveBeenCalledTimes(1);
      expect((command === 'online' ? online : offline).mock.calls[0]![0].prompts?.isInteractive()).toBe(false);
    },
  );
});

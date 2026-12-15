import { afterEach, describe, expect, it, vi } from 'vitest';
import { createExhibitCommand } from '../../src/commands/exhibit';
import * as manage from '../../src/domain/exhibit/manage';

const originalExitCode = process.exitCode;
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = originalExitCode;
});

describe('EC-R2 recover单份JSON和退出码', () => {
  it.each(['partial', 'failed'] as const)('%s即使closed也只输出一份完整结果并以1退出', async (status) => {
    const result = {
      operationId: 'operation',
      confirmed: true,
      closed: true,
      exhibitId: 'collection',
      action: 'add' as const,
      businessResult: {
        status,
        failedIds: ['b'],
        state: { collectionId: 'collection', nodeId: 12, exhibitIds: ['a'] },
      },
    };
    const recover = vi.spyOn(manage, 'recoverExhibit').mockResolvedValue(result);
    const stdout = vi.spyOn(console, 'log').mockImplementation(() => {});
    process.exitCode = 0;
    await createExhibitCommand().parseAsync(['recover', 'operation', '--apply', '--yes', '--json'], { from: 'user' });
    expect(recover).toHaveBeenCalledWith(expect.objectContaining({ operationId: 'operation', apply: true, yes: true }));
    expect(stdout).toHaveBeenCalledExactlyOnceWith(JSON.stringify(result, null, 2));
    expect(process.exitCode).toBe(1);
  });

  it.each([
    {
      confirmed: true,
      closed: true,
      businessResult: {
        status: 'complete' as const,
        failedIds: [],
        state: { collectionId: 'collection', nodeId: 12, exhibitIds: ['a'] },
      },
    },
    {
      confirmed: false,
      closed: false,
      businessResult: {
        status: 'unknown' as const,
        failedIds: null,
        state: { collectionId: 'collection', nodeId: 12, exhibitIds: ['a'] },
      },
    },
    { confirmed: true, closed: true },
  ])('其余恢复结果不改变原退出码：$businessResult.status', async (value) => {
    const result = { operationId: 'operation', exhibitId: 'collection', ...value };
    vi.spyOn(manage, 'recoverExhibit').mockResolvedValue(result);
    const stdout = vi.spyOn(console, 'log').mockImplementation(() => {});
    process.exitCode = 0;
    await createExhibitCommand().parseAsync(['recover', 'operation', '--json'], { from: 'user' });
    expect(stdout).toHaveBeenCalledExactlyOnceWith(JSON.stringify(result, null, 2));
    expect(process.exitCode).toBe(0);
  });
});

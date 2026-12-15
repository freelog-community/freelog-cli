import { format } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCreateVersionCommand } from '../../src/commands/version/create-version';
import { createUpdateVersionCommand } from '../../src/commands/version/update-version';
import { CliError } from '../../src/core/errors';
import { commandExecution } from '../../src/commands/shared/execution';
import * as draftConfirmation from '../../src/commands/version/draftConfirmation';

const useCases = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn() }));
vi.mock('../../src/domain/resource/version/createVersion', () => ({ runCreateVersion: useCases.create }));
vi.mock('../../src/domain/resource/version/updateVersion', () => ({ runUpdateVersion: useCases.update }));

afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

const cancelled = { resourceId: 'resource-output', outcome: 'cancelled', version: null, draftRetained: true };
const prepared = { resourceId: 'resource-output', outcome: 'prepared', version: null, draftRetained: true };
const first = { resourceId: 'resource-output', outcome: 'published', version: '1.0.0', draftRetained: false };
const next = { resourceId: 'resource-output', outcome: 'published', version: '2.4.1', draftRetained: false };
const cases = [
  {
    name: 'create prepared',
    make: createCreateVersionCommand,
    mock: useCases.create,
    args: ['--prepare'],
    receipt: prepared,
    text: '已备稿，未提交',
  },
  {
    name: 'create cancelled',
    make: createCreateVersionCommand,
    mock: useCases.create,
    args: ['--reset', '--yes'],
    receipt: cancelled,
    text: '已取消',
  },
  {
    name: 'create published',
    make: createCreateVersionCommand,
    mock: useCases.create,
    args: ['--yes'],
    receipt: first,
    text: '1.0.0',
  },
  {
    name: 'create retained',
    make: createCreateVersionCommand,
    mock: useCases.create,
    args: ['--yes'],
    receipt: { ...first, draftRetained: true },
    text: '1.0.0 已提交；工作稿已变化并完整保留，请检查后准备下一版，勿重复提交此版本',
  },
  {
    name: 'update cancelled',
    make: createUpdateVersionCommand,
    mock: useCases.update,
    args: ['--version', '2.4.1', '--reset', '--yes'],
    receipt: cancelled,
    text: '已取消',
  },
  {
    name: 'update published',
    make: createUpdateVersionCommand,
    mock: useCases.update,
    args: ['--version', '2.4.1', '--yes'],
    receipt: next,
    text: '2.4.1',
  },
  {
    name: 'update retained',
    make: createUpdateVersionCommand,
    mock: useCases.update,
    args: ['--version', '2.4.1', '--yes'],
    receipt: { ...next, draftRetained: true },
    text: '2.4.1 已提交；工作稿已变化并完整保留，请检查后准备下一版，勿重复提交此版本',
  },
];

describe('版本提交结果的公开输出', () => {
  it.each(cases)('$name JSON只输出一份精确结果，准备或取消不能冒充发行', async ({ make, mock, args, receipt }) => {
    mock.mockResolvedValue(receipt);
    const output: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...values) => output.push(format(...values)));
    await make().parseAsync([...args, '--json'], { from: 'user' });
    expect(output).toHaveLength(1);
    expect(JSON.parse(output.join('\n'))).toEqual(receipt);
    expect(mock).toHaveBeenCalledOnce();
  });

  it.each(cases)('$name 文本保留原备稿、取消和变稿提示', async ({ make, mock, args, receipt, text }) => {
    mock.mockResolvedValue(receipt);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await make().parseAsync(args, { from: 'user' });
    expect(log).toHaveBeenCalledExactlyOnceWith(text);
  });

  it.each([
    { name: 'create', make: createCreateVersionCommand, mock: useCases.create, args: ['--yes'], receipt: first },
    {
      name: 'update',
      make: createUpdateVersionCommand,
      mock: useCases.update,
      args: ['--version', '2.4.1', '--yes'],
      receipt: next,
    },
  ])('$name 等待用例完成才输出，拒绝或未知结果不打印成功', async ({ make, mock, args, receipt }) => {
    let finish!: (value: typeof receipt) => void;
    const pending = new Promise<typeof receipt>((resolve) => {
      finish = resolve;
    });
    mock.mockReturnValueOnce(pending);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const running = make().parseAsync([...args, '--json'], { from: 'user' });
    try {
      await Promise.resolve();
      expect(log).not.toHaveBeenCalled();
    } finally {
      finish(receipt);
      await running;
    }
    expect(log).toHaveBeenCalledExactlyOnceWith(JSON.stringify(receipt));
    for (const code of ['SUBMIT_REJECTED', 'SUBMIT_RESULT_UNKNOWN']) {
      log.mockClear();
      const error = new CliError('提交未完成', code);
      mock.mockRejectedValueOnce(error);
      await expect(make().parseAsync([...args, '--json'], { from: 'user' })).rejects.toBe(error);
      expect(log).not.toHaveBeenCalled();
    }
  });

  it.each([
    { name: 'create', make: createCreateVersionCommand, mock: useCases.create, args: ['--prepare', '--reset'] },
    {
      name: 'update',
      make: createUpdateVersionCommand,
      mock: useCases.update,
      args: ['--version', '2.4.1', '--reset'],
    },
  ])('$name JSON reset没有yes先拒绝，不调用领域或终端确认', async ({ make, mock, args }) => {
    const confirm = vi.spyOn(draftConfirmation, 'confirmDraftDestruction');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await expect(make().parseAsync([...args, '--json'], { from: 'user' })).rejects.toMatchObject({
      code: 'DRAFT_DESTRUCTIVE_NEED_YES',
    });
    expect(mock).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it.each([
    { name: 'create', make: createCreateVersionCommand },
    { name: 'update', make: createUpdateVersionCommand },
  ])('$name JSON资源路由必须显式选择，不进入TTY菜单', ({ make }) => {
    expect(commandExecution(make()).jsonSelection).toBe('explicit');
  });
});

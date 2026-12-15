/** 正式设计的三入口必须存在，读写均归节点主体，不借作者resource选择器。 */
import { afterEach, expect, it, vi } from 'vitest';
import { createProgram } from '../../src/bin/program';
import { commandExecution } from '../../src/commands/shared/execution';

afterEach(() => vi.restoreAllMocks());
it('展品资料及配置命令明确注册已有契约的参数', () => {
  const root = createProgram().commands.find((command) => command.name() === 'exhibit')!;
  const update = root.commands.find((command) => command.name() === 'update');
  expect(update, 'exhibit update must not remain a documentation-only command').toBeDefined();
  expect(update!.registeredArguments.map((argument) => [argument.name(), argument.required])).toEqual([
    ['exhibitId', true],
  ]);
  expect(update!.options.map((option) => option.long)).toEqual(
    expect.arrayContaining(['--title', '--intro', '--tag', '--clear-tags', '--cover']),
  );
  expect(commandExecution(update!)).toMatchObject({ scope: 'account', selector: 'reject', pending: 'block' });
  expect(update!.getOptionValue('tag')).toBeUndefined();
  update!.parseOptions(['--tag', '第一项', '--tag', '第二项']);
  expect(update!.getOptionValue('tag')).toEqual(['第一项', '第二项']);
  const properties = root.commands.find((command) => command.name() === 'properties');
  expect(properties).toBeDefined();
  const show = properties!.commands.find((command) => command.name() === 'show')!;
  const set = properties!.commands.find((command) => command.name() === 'set')!;
  expect(show.registeredArguments.map((argument) => argument.name())).toEqual(['exhibitId']);
  expect(commandExecution(show)).toMatchObject({
    scope: 'account',
    selector: 'reject',
    query: 'always',
    pending: 'allow',
  });
  expect(set.options.find((option) => option.long === '--file')).toMatchObject({ mandatory: true });
  expect(commandExecution(set)).toMatchObject({
    scope: 'account',
    selector: 'reject',
    query: 'never',
    pending: 'block',
  });
});

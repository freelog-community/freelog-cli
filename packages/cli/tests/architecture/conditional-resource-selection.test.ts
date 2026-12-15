import { Command } from 'commander';
import { describe, expect, it } from 'vitest';
import {
  AUTHOR_EXECUTION,
  commandExecution,
  executeCommandContract,
  withCommandExecution,
} from '../../src/commands/shared/execution';

describe('执行声明按显式位置目标决定本地选择（资源信息设计）', () => {
  async function invoke(command: Command, args: string[]) {
    command.processedArgs = args;
    const calls: string[] = [];
    await executeCommandContract(command, () => true, {
      validateSelector: () => calls.push('validate-selector'),
      restoreBeforeSelection: () => calls.push('restore'),
      assertNoPending: () => calls.push('pending'),
      chooseAuthorResource: async () => {
        calls.push('select-local');
      },
    });
    return calls;
  }

  it('纯查询显式目标不触本地选择，同一对象下一次无目标仍选择，不污染声明', async () => {
    const command = withCommandExecution(new Command('show'), {
      ...AUTHOR_EXECUTION,
      query: 'always',
      pending: 'allow',
      selectionWhen: ({ command }) => command.processedArgs[0] === undefined,
    });
    expect(await invoke(command, ['aaaaaaaaaaaaaaaaaaaaaaaa'])).toEqual([]);
    expect(await invoke(command, [])).toEqual(['select-local']);
    expect(await invoke(command, ['alice/picture'])).toEqual([]);
    expect(commandExecution(command).selection).toBe('normal');
  });

  it('没有条件的现有作者命令仍执行本地选择', async () => {
    const command = withCommandExecution(new Command('show'), {
      ...AUTHOR_EXECUTION,
      query: 'always',
      pending: 'allow',
    });
    expect(await invoke(command, [])).toEqual(['select-local']);
  });

  it('错误的选择条件声明必须受控拒绝，不能当作缺省放行', () => {
    const command = withCommandExecution(new Command('show'), {
      ...AUTHOR_EXECUTION,
      selectionWhen: false,
    } as never);
    expect(() => commandExecution(command)).toThrowError(
      expect.objectContaining({ code: 'COMMAND_EXECUTION_INVALID' }),
    );
  });
});

import { Command } from 'commander';
import { describe, expect, it, vi } from 'vitest';
import { addSharedOptions } from '../../src/core/cliArgs';
import { createProgram, runCli } from '../../src/bin/program';

function probe() {
  const command = addSharedOptions(new Command('probe')).exitOverride();
  const action = vi.fn();
  const preAction = vi.fn();
  const err: string[] = [];
  command.configureOutput({ writeErr: (value) => err.push(value), writeOut: () => undefined });
  command.hook('preAction', preAction).action(action);
  return { command, action, preAction, err };
}

describe('共享值选项必须在解析边界有明确值', () => {
  it.each(['--env', '--cwd', '--resource'])('拒绝 %s 后面的选项、终止符或缺值，不进入业务', (flag) => {
    for (const suffix of [[], ['--json'], ['--yes'], ['--unknown'], ['--']]) {
      const { command, action, preAction, err } = probe();
      expect(() => command.parse([flag, ...suffix], { from: 'user' }), `${flag} ${suffix.join(' ')}`).toThrowError(
        expect.objectContaining({ code: 'commander.optionMissingArgument', exitCode: 1 }),
      );
      expect(action).not.toHaveBeenCalled();
      expect(preAction).not.toHaveBeenCalled();
      expect(err.join('')).toContain('argument missing');
    }
  });

  it.each(['--env', '--cwd', '--resource'])('%s 的等号字面值及负数仍交框架解析', (flag) => {
    const key = flag.slice(2);
    const literal = probe().command;
    literal.parse([`${flag}=--json`], { from: 'user' });
    expect(literal.opts()[key]).toBe('--json');
    expect(literal.opts().json).toBeUndefined();
    const negative = probe().command;
    negative.parse([flag, '-12'], { from: 'user' });
    expect(negative.opts()[key]).toBe('-12');
  });

  it('保留空格路径、重复赋值和双短横线后的字面位置参数', () => {
    const { command } = probe();
    command.argument('[value...]').parse(['--cwd', '中文 工程', '--cwd', 'other dir', '--', '--cwd', '--json'], {
      from: 'user',
    });
    expect(command.opts().cwd).toBe('other dir');
    expect(command.args).toEqual(['--cwd', '--json']);
    expect(command.opts().json).toBeUndefined();
  });

  it('变长位置参数可在共享选项前后，终止符后的resource不作为选择器', () => {
    const { command } = probe();
    command.argument('[values...]').parse(['first', '--cwd', 'real dir', 'second', '--', '--resource', 'id:literal'], {
      from: 'user',
    });
    expect(command.args).toEqual(['first', 'second', '--resource', 'id:literal']);
    expect(command.opts().cwd).toBe('real dir');
    expect(command.opts().resource).toBeUndefined();
  });

  it.each(['user', 'node'] as const)('真实命令树在 from:%s 拒绝根、组和叶子的缺值', async (from) => {
    for (const argv of [
      ['--cwd', '--json', 'node', 'list'],
      ['node', '--env', '--json', 'list'],
      ['node', 'list', '--cwd', '--json'],
      ['exhibit', 'add', 'source', '--cwd', '--yes'],
      ['collection', 'dep', 'list', '--resource', '--json'],
      ['storage', 'list', '--cwd', '--json'],
      ['status', '--resource', '--json'],
      ['type', 'info', 'RT005001', '--json', '--env', 'dev', '--cwd'],
      ['type', 'info', 'RT005001', '--cwd', '--json', '--env', 'dev'],
    ]) {
      const root = createProgram().exitOverride();
      const preAction = vi.fn();
      root.configureOutput({ writeOut: () => undefined, writeErr: () => undefined });
      root.hook('preAction', preAction);
      await expect(
        root.parseAsync(from === 'node' ? ['node', 'cli.js', ...argv] : argv, { from }),
      ).rejects.toMatchObject({
        code: 'commander.optionMissingArgument',
        exitCode: 1,
      });
      expect(preAction).not.toHaveBeenCalled();
    }
  });

  it('JSON缺值的两种顺序和误传选择器均返回精确的输入错误，stderr无重复诊断', async () => {
    for (const argv of [
      ['node', 'list', '--json', '--cwd'],
      ['node', 'list', '--cwd', '--json'],
      ['type', 'info', 'RT005001', '--json', '--env', 'dev', '--cwd'],
      ['type', 'info', 'RT005001', '--cwd', '--json', '--env', 'dev'],
    ]) {
      const stdout: string[] = [],
        stderr: string[] = [];
      expect(await runCli(argv, { writeOut: (v) => stdout.push(v), writeErr: (v) => stderr.push(v) })).toBe(2);
      expect(stdout).toHaveLength(1);
      expect(JSON.parse(stdout.join(''))).toEqual({
        code: 'CLI_OPTION_VALUE_MISSING',
        message: '选项缺少必填值，请使用 --help 查看参数说明',
        category: 'input',
        outcome: 'error',
      });
      expect(stderr).toEqual([]);
    }
    for (const argv of [
      ['node', 'list', '--resource', 'id:probe'],
      ['node', '--resource', 'id:probe', 'list'],
      ['--resource', 'id:probe', 'node', 'list'],
    ]) {
      const stdout: string[] = [],
        stderr: string[] = [];
      expect(
        await runCli([...argv, '--json', '--env', 'dev'], {
          writeOut: (v) => stdout.push(v),
          writeErr: (v) => stderr.push(v),
        }),
      ).toBe(2);
      expect(JSON.parse(stdout.join(''))).toMatchObject({
        code: 'NODE_RESOURCE_SELECTOR_UNSUPPORTED',
        category: 'input',
        outcome: 'error',
      });
      expect(stderr).toEqual([]);
    }
  });
  it.each(['--title', '--description'])('其它命令的%s不能吞掉node list真正的JSON旗标', async (foreignOption) => {
    const stdout: string[] = [],
      stderr: string[] = [];
    expect(
      await runCli(['node', 'list', foreignOption, '--json', '--env', 'dev'], {
        writeOut: (value) => stdout.push(value),
        writeErr: (value) => stderr.push(value),
      }),
    ).toBe(2);
    expect(stdout).toHaveLength(1);
    expect(JSON.parse(stdout[0]!)).toEqual({
      code: 'CLI_UNKNOWN_OPTION',
      message: '存在不支持的选项，请使用 --help 查看当前命令支持的参数',
      category: 'input',
      outcome: 'error',
    });
    expect(stderr).toEqual([]);
  });
});

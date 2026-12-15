/** FLCLI-54：真实命令树验证公开范围参数，不运行授权业务或平台写入。 */
import { describe, expect, it } from 'vitest';
import { createProgram } from '../../src/bin/program';
import type { Command } from 'commander';

function commandAt(names: string[]): Command {
  return names.reduce((parent, name) => parent.commands.find((child) => child.name() === name)!, createProgram());
}

describe('作者资源公开范围命令参数', () => {
  it.each([['online'], ['collection', 'online']])('%j默认公开，可显式选择非公开', (...names) => {
    const command = commandAt(names);
    command.parseOptions([]);
    expect(command.opts().visibility).toBe('public');
    command.parseOptions(['--visibility', 'unlisted']);
    expect(command.opts().visibility).toBe('unlisted');
    expect(command.helpInformation()).toContain('--visibility');
  });

  it.each([['online'], ['collection', 'online']])('%j拒绝无效范围', (...names) => {
    const command = commandAt(names)
      .exitOverride()
      .configureOutput({ writeErr: () => {} });
    expect(() => command.parseOptions(['--visibility', 'private'])).toThrow(
      expect.objectContaining({ code: 'commander.invalidArgument' }),
    );
  });

  it.each([['offline'], ['collection', 'offline']])('%j不提供公开范围参数', (...names) => {
    expect(commandAt(names).options.some((option) => option.long === '--visibility')).toBe(false);
  });
});

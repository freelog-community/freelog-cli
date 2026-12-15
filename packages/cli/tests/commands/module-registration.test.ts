import { Command } from 'commander';
import { describe, expect, it } from 'vitest';
import { createModuleRegistrar } from '../../src/commands/shared/moduleRegistration';
import { commandExecution } from '../../src/commands/shared/execution';

describe('内置模块命令装配边界', () => {
  it('模块自主挂载叶子，共享参数与账号执行声明由宿主加入', () => {
    const root = new Command('freelog-cli');
    const group = root.command('exhibit');
    const leaf = new Command('add');
    createModuleRegistrar(root)(['exhibit'], leaf);
    expect(group.commands).toContain(leaf);
    expect(leaf.options.map((option) => option.long)).toEqual(
      expect.arrayContaining(['--env', '--cwd', '--yes', '--json', '--resource']),
    );
    expect(commandExecution(leaf)).toMatchObject({
      scope: 'account',
      selector: 'reject',
      selection: 'none',
      earlyExit: true,
    });
  });
  it.each(['list', 'ls'])('拒绝与已有名称或别名%s冲突，不覆盖已注册命令', (name) => {
    const root = new Command('freelog-cli');
    const group = root.command('exhibit');
    const original = group.command('list').alias('ls');
    expect(() => createModuleRegistrar(root)(['exhibit'], new Command(name))).toThrowError(
      expect.objectContaining({ code: 'MODULE_COMMAND_CONFLICT' }),
    );
    expect(group.commands).toEqual([original]);
  });
  it('父节点不存在或新子树内有冲突时，整次挂载失败', () => {
    const root = new Command('freelog-cli');
    expect(() => createModuleRegistrar(root)(['missing'], new Command('add'))).toThrowError(
      expect.objectContaining({ code: 'MODULE_COMMAND_PARENT_INVALID' }),
    );
    const group = new Command('auth');
    group.command('show').alias('list');
    // Commander允许注册后改名，宿主仍需检查整棵待挂载子树。
    group.command('other').name('list');
    expect(() => createModuleRegistrar(root)([], group)).toThrowError(
      expect.objectContaining({ code: 'MODULE_COMMAND_CONFLICT' }),
    );
    expect(root.commands).toEqual([]);
  });
  it('包不能重定义共享环境旗标', () => {
    const root = new Command('freelog-cli');
    expect(() => createModuleRegistrar(root)([], new Command('auth').option('--env <environment>'))).toThrowError(
      expect.objectContaining({ code: 'MODULE_SHARED_OPTION_CONFLICT' }),
    );
    expect(root.commands).toEqual([]);
  });
});

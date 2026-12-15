import { describe, expect, it } from 'vitest';
import { createProgram, runCli } from '../../src/bin/program';
import type { Command } from 'commander';
import { commandExecution } from '../../src/commands/shared/execution';

describe('当前中文帮助：不引入语言切换或改变命令名', () => {
  it('所有明确拒绝选择器的命令隐藏本地和继承resource帮助，但保留注册和其他共享旗标', () => {
    const root = createProgram();
    const visit = (command: Command) => {
      if (command !== root && commandExecution(command).selector === 'reject') {
        command.configureHelp({ ...command.configureHelp(), showGlobalOptions: true });
        const help = command.helpInformation();
        expect(help, command.name()).not.toMatch(/^\s+--resource(?:\s|$)/m);
        expect(help, command.name()).not.toMatch(/^\s+--env(?:\s|$)/m);
        for (const flag of ['--cwd', '--yes', '--json']) expect(help).toContain(flag);
        expect(command.options.some((option) => option.long === '--resource')).toBe(true);
        expect(command.options.some((option) => option.long === '--env')).toBe(true);
      }
      command.commands.forEach(visit);
    };
    visit(root);
  });

  it('根和适用的作者/合集命令仍展示resource，不因节点帮助变化丢失入口', () => {
    const root = createProgram();
    for (const path of [[], ['status'], ['collection', 'item', 'list'], ['version', 'attr', 'list']]) {
      const command = path.reduce((node, name) => node.commands.find((child) => child.name() === name)!, root);
      expect(command.helpInformation()).toContain('--resource');
    }
  });
  it('根帮助标题和默认帮助说明使用中文', () => {
    const output = createProgram().helpInformation();
    expect(output).toContain('用法： freelog-cli');
    expect(output).toContain('选项：');
    expect(output).toContain('命令：');
    expect(output).toContain('显示帮助');
    expect(output).not.toContain('display help for command');
    expect(output).not.toMatch(/^(?:Usage|Options|Commands):/m);
  });

  it('嵌套命令也沿用中文帮助，参数仍稳定', () => {
    const program = createProgram();
    const version = program.commands.find((item) => item.name() === 'version')!;
    const attr = version.commands.find((item) => item.name() === 'attr')!;
    const add = attr.commands.find((item) => item.name() === 'add')!;
    expect(add.helpInformation()).toContain('用法： freelog-cli version attr add');
    expect(add.helpInformation()).toContain('参数：');
    expect(add.helpInformation()).toContain('--json');
  });

  it('主 CLI 的市场与展品合集帮助使用各自的业务名称', () => {
    const program = createProgram();
    const market = program.commands.find((command) => command.name() === 'market')!;
    const exhibit = program.commands.find((command) => command.name() === 'exhibit')!;
    const collection = exhibit.commands.find((command) => command.name() === 'collection')!;
    expect(market.helpInformation()).toContain('普通资源或资源合集');
    expect(collection.helpInformation()).toContain('可单独授权的节点自建展品合集');
    expect(collection.helpInformation()).toContain('签约展品合集不可使用此入口');
  });

  it('FLCLI-87 子命令帮助直接定位静态站的退出码章节', async () => {
    let output = '';
    const status = await runCli(['update', '--help'], { from: 'user', writeOut: (text) => (output += text) });
    const link = /^输出与退出码说明：(https:\/\/\S+)$/mu.exec(output)?.[1];
    expect(status).toBe(0);
    expect(link).toBeDefined();
    const url = new URL(link!);
    expect(url.origin).toBe('https://widget-docs.freelog.cn');
    expect(decodeURIComponent(url.pathname)).toBe('/cli/命令参考/index.html');
    expect(decodeURIComponent(url.hash)).toBe('#退出码');
  });
});

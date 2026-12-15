import { describe, expect, it } from 'vitest';
import type { Command } from 'commander';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createProgram } from '../../src/bin/program';
import { commandExecution } from '../../src/commands/shared/execution';

/** 只读注册树，不 parse，不执行 preAction、认证、状态恢复或平台调用。 */
function commandSurface(command: Command, parents: string[] = []): unknown[] {
  const parts = [...parents, command.name()];
  return [
    {
      command: parts.slice(1).join(' ') || '<root>',
      aliases: command.aliases(),
      args: command.registeredArguments.map((arg) => ({
        name: arg.name(),
        required: arg.required,
        variadic: arg.variadic,
      })),
      options: command.options.map((option) => ({
        flags: option.flags,
        mandatory: option.mandatory,
        choices: option.argChoices,
      })),
    },
    ...command.commands.flatMap((child) => commandSurface(child, parts)),
  ];
}

describe('批准命令表面契约', () => {
  it('当前完整命令参考逐条覆盖可执行入口、位置参数及有效专用选项', () => {
    const referenceDir = new URL('../../../../docs/命令参考/', import.meta.url);
    const doc = readdirSync(referenceDir)
      .filter((name) => name.endsWith('.md') && name !== 'README.md')
      .map((name) => readFileSync(new URL(name, referenceDir), 'utf8'))
      .join('\n');
    const index = readFileSync(new URL('README.md', referenceDir), 'utf8');
    const commands = new Map<string, Command>();
    const visit = (command: Command, parents: string[] = []) => {
      const parts = [...parents, command.name()];
      if (parents.length) commands.set(parts.slice(1).join(' '), command);
      command.commands.forEach((child) => visit(child, parts));
    };
    visit(createProgram());
    const paths = [...commands.keys()].sort((a, b) => b.length - a.length);
    const documented = new Map<string, string>();
    for (const [, raw] of doc.matchAll(/^```text\r?\nfreelog-cli ([^\r\n]+)\r?\n```/gm)) {
      const signature = raw.replaceAll('\\|', '|');
      const command = paths.find((path) => signature === path || signature.startsWith(`${path} `));
      expect(command, `未注册的参考命令：${signature}`).toBeDefined();
      expect(documented.has(command!), `重复命令行：${command}`).toBe(false);
      documented.set(command!, signature);
    }
    const shared = new Set(['env', 'cwd', 'yes', 'json', 'resource']);
    for (const [path, command] of commands) {
      // These parents execute their own use case as well as offering children; groups alone are navigation.
      const executableParent = ['init', 'collection publish', 'version attr review'].includes(path);
      if (command.commands.length && !executableParent) continue;
      const signature = documented.get(path);
      expect(index, '索引遗漏命令：' + path).toContain('| `' + path + '` |');
      expect(signature, `手册遗漏命令：${path}`).toBeDefined();
      const args = command.registeredArguments.map((arg) => {
        const value = `${arg.name()}${arg.variadic ? '...' : ''}`;
        return arg.required ? `<${value}>` : `[${value}]`;
      });
      expect(signature!.startsWith([path, ...args].join(' ')), `位置参数不符：${path}`).toBe(true);
      for (const option of command.options) {
        // Deprecated parser compatibility is not a current recommended user interface.
        if (shared.has(option.attributeName()) || option.description.startsWith('已弃用')) continue;
        expect(signature, `${path}遗漏选项${option.flags}`).toContain(option.flags);
      }
      // Shared options can be declared on an ancestor. A registered selector may still be rejected by the leaf.
      const allowed = new Set<string | undefined>();
      for (let owner: Command | null = command; owner; owner = owner.parent)
        for (const option of owner.options) if (!option.hidden) allowed.add(option.long);
      if (commandExecution(command).selector === 'reject') allowed.delete('--resource');
      for (const [flag] of signature!.matchAll(/--[a-z][a-z-]*/g))
        expect.soft(allowed.has(flag), `${path}写入不支持的选项${flag}`).toBe(true);
    }
    expect(doc).not.toMatch(/旧\s*npm|0\.[5-9]\.\d|本轮新增|本页是单资源命令索引|旧安装包/);
  });

  it('新增/删除/改名命令、位置参数或旗标必须显式更新设计和批准快照', () => {
    expect(existsSync(fileURLToPath(new URL('./__snapshots__/command-contracts.test.ts.snap', import.meta.url)))).toBe(
      true,
    );
    expect(commandSurface(createProgram())).toMatchSnapshot();
  });

  it('固定叶子选择器 type pick 在正式命令参考中有入口', () => {
    const doc = readFileSync(fileURLToPath(new URL('../../engineering/产品设计/COMMANDS.md', import.meta.url)), 'utf8');
    expect(doc).toContain('`type pick');
  });

  it('展品签入帮助区分普通资源和资源合集，说明版本及签约展品合集', () => {
    const exhibit = createProgram().commands.find((command) => command.name() === 'exhibit');
    const add = exhibit?.commands.find((command) => command.name() === 'add');
    const help = add?.helpInformation() ?? '';
    expect(help).toContain('普通资源或资源合集');
    expect(help).toContain('签约展品合集');
    expect(help).toMatch(/资源合集固定\s+1\.0\.0/u);
    expect(help).toMatch(/生产节点首次签入请使用\s+Freelog\s+Console/u);
    expect(help).not.toMatch(/作者合集|单资源/);
  });

  it('公开帮助隐藏环境选择参数，根命令和子命令继续注册它供内部测试', () => {
    const visit = (command: Command) => {
      expect(command.helpInformation(), command.name()).not.toMatch(/--env\b|\bFREELOG_ENV\b/u);
      command.commands.forEach(visit);
    };
    const program = createProgram();
    visit(program);
    expect(program.options.find((option) => option.long === '--env')?.hidden).toBe(true);
  });

  it('recover真实帮助区分已完成marker与后来新稿，不把远端成功说成无条件删稿', () => {
    const resource = createProgram().commands.find((command) => command.name() === 'resource')!;
    const recover = resource.commands.find((command) => command.name() === 'recover')!;
    expect(recover.helpInformation()).toContain('仅摘要未变才删稿，旧记录或变稿保留');
    expect(recover.helpInformation()).toContain('原工作目录');
    expect(recover.helpInformation()).toContain('--cwd');
    expect(recover.helpInformation()).toContain('须与 --yes 合用');
  });

  it('合集resume默认只读，apply帮助明确yes及变稿保护', () => {
    const collection = createProgram().commands.find((command) => command.name() === 'collection')!;
    const publish = collection.commands.find((command) => command.name() === 'publish')!;
    const resume = publish.commands.find((command) => command.name() === 'resume')!;
    expect(resume.helpInformation()).toContain('只读核验');
    expect(resume.helpInformation()).toContain('--apply');
    expect(resume.helpInformation()).toContain('必须与 --yes 合用，后来变稿保留');
  });

  it('管理候选验收的真实argv必须能被批准的注册树解析，不能让fixture和预期共同使用假旗标', async () => {
    const { managementCommands, managementSetupCommands } = await import(
      new URL('../../../../test/acceptance/resource-management-evidence.mjs', import.meta.url).href
    );
    for (const kind of ['theme', 'image']) {
      const specs = [...managementSetupCommands(kind, 'a'.repeat(24)), ...managementCommands(kind, 'a'.repeat(24))];
      for (const { label, argv } of specs) {
        let command = createProgram();
        let index = 0;
        while (index < argv.length && !argv[index].startsWith('-')) {
          const child = command.commands.find((item: Command) => item.name() === argv[index]);
          if (!child) break;
          command = child;
          index += 1;
        }
        expect(index, label).toBeGreaterThan(0);
        // parseOptions only parses tokens: no action/preAction, credential or platform work.
        const parsed = command.parseOptions(argv.slice(index));
        expect(parsed.unknown, `${kind}/${label}`).toEqual([]);
      }
    }
  });
});

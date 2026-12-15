/** 内置模块的通用挂载器：只管命令树和执行约束，不知道授权场景、DTO或平台URL。 */
import type { Command } from 'commander';
import { addSharedOptions } from '../../core/cliArgs';
import { CliError } from '../../core/errors';
import { withCommandExecution } from './execution';

const names = (command: Command) => [command.name(), ...command.aliases()];
function checkSiblings(commands: readonly Command[]): void {
  const used = new Set<string>();
  for (const command of commands) {
    for (const name of names(command)) {
      if (!name || used.has(name)) throw new CliError('模块命令名称或别名冲突', 'MODULE_COMMAND_CONFLICT');
      used.add(name);
    }
    checkSiblings(command.commands);
  }
}

/** 先检查完整候选子树再挂载，拒绝用已有父路径或别名悄悄替换其他模块。 */
export function createModuleRegistrar(root: Command) {
  return (parent: readonly string[], command: Command, options: { query?: boolean } = {}): void => {
    let target = root;
    for (const name of parent) {
      const child = target.commands.find((candidate) => candidate.name() === name);
      if (!child) throw new CliError('模块命令父节点不存在', 'MODULE_COMMAND_PARENT_INVALID');
      target = child;
    }
    if (command.parent) throw new CliError('模块命令已经挂载', 'MODULE_COMMAND_CONFLICT');
    checkSiblings([...target.commands, command]);
    const checkOptions = (node: Command): void => {
      if (node.options.some((option) => ['env', 'yes', 'cwd', 'json', 'resource'].includes(option.attributeName())))
        throw new CliError('模块不能重复声明宿主共享参数', 'MODULE_SHARED_OPTION_CONFLICT');
      for (const child of node.commands) checkOptions(child);
    };
    checkOptions(command);
    const attach = (node: Command) => {
      addSharedOptions(node);
      withCommandExecution(node, {
        scope: 'account',
        selector: 'reject',
        query: options.query ? 'always' : 'never',
        pending: options.query ? 'allow' : 'block',
        selection: 'none',
        earlyExit: true,
        resourceRejection: { code: 'NODE_RESOURCE_SELECTOR_UNSUPPORTED', message: '线上授权命令不接受 --resource' },
      });
      for (const child of node.commands) attach(child);
    };
    attach(command);
    target.addCommand(command);
  };
}

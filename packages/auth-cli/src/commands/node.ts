/** exhibit add 的参数与输出边界，完整流程由 resource-to-node/run 拥有。 */
import type { Command } from 'commander';
import type { AuthCommandHost } from '../module/contract.js';
import { AuthCommandError } from '../module/error.js';
import { runResourceToNode } from '../domain/resource-to-node/run.js';

export type NodeSigningOptions = {
  node?: string;
  name?: string;
  title?: string;
  version?: string;
  signPolicy?: string[];
};

/** JSON 必要参数先于运行上下文校验，省略的版本按来源类型选择。 */
export async function executeNodeSigningCommand(
  host: AuthCommandHost,
  command: Command,
  source: string,
  options: NodeSigningOptions,
): Promise<void> {
  const flags = host.options(command);
  if (flags.json && options.node === undefined)
    throw new AuthCommandError('请明确提供 --node <id>', 'NODE_REQUIRED', { category: 'input' });
  if (flags.json && options.name === undefined)
    throw new AuthCommandError('请明确提供 --name <授权标识>', 'EXHIBIT_NAME_REQUIRED', { category: 'input' });
  host.output(
    await runResourceToNode({
      runtime: host.runtime(command),
      source,
      node: options.node,
      name: options.name,
      title: options.title,
      version: options.version,
      signPolicies: options.signPolicy,
      yes: flags.yes,
    }),
  );
}

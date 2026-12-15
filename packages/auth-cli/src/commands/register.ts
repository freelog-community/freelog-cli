/** 命令树装配：只定义参数及绑定处理函数，不取得运行上下文。 */
import { Command } from 'commander';
import type { AuthCommandHost } from '../module/contract.js';
import { executeNodeSigningCommand, type NodeSigningOptions } from './node.js';

/** 注册已实现的节点签入叶子；业务在 action 执行时才开始。 */
export function registerNodeSigningCommand(host: AuthCommandHost): void {
  const command = new Command('add')
    .description(
      '将普通资源或资源合集签入本人节点，资源合集签入后成为签约展品合集。生产节点首次签入请使用 Freelog Console。',
    )
    .argument('<source>', '普通资源或资源合集的 ID 或完整授权标识')
    .option('--node <id>')
    .option('--name <name>')
    .option('--title <title>')
    .option('--version <version>', '普通资源默认最新已发行版本，资源合集固定 1.0.0')
    .option(
      '--sign-policy <resourceId=policyId>',
      '来源自身策略，可重复；必要上抛暂请去浏览器办理',
      (value: string, previous: string[] = []) => [...previous, value],
      [],
    )
    .action(async function (this: Command, source: string, options: NodeSigningOptions) {
      await executeNodeSigningCommand(host, this, source, options);
    });
  host.register(['exhibit'], command);
}

/** collection bind 命令装配。 */

import { terminalPrompts, terminalReporter } from '../../adapters/terminalInteraction';
import { Command } from 'commander';
import { readSharedOptions } from '../../core/cliArgs';
import { resolveCwd } from '../../local/context';
import { bindCollection } from '../../domain/collection/bind';
import { withCommandExecution } from '../shared/execution';
import { addCollectionOptions } from './options';

/** 装配将线上合集接入本地身份的命令。 */
export function createCollectionBindCommand(): Command {
  return withCommandExecution(
    addCollectionOptions(new Command('bind'))
      .description('将线上本人合集接入本地身份，不关联文件')
      .argument('<target>', '合集 id 或 username/name')
      .action(async function (this: Command, target: string) {
        const shared = readSharedOptions(this);
        const identity = await bindCollection({
          prompts: terminalPrompts,
          reporter: terminalReporter,
          cwd: resolveCwd(shared.cwd),
          target,
        });
        console.log(`${identity.n}.json`);
      }),
    {
      scope: 'collection',
      selector: 'reject',
      resourceRejection: {
        code: 'COLLECTION_RESOURCE_NOT_SUPPORTED',
        message: 'collection bind 不接受 --resource；请新建合集或使用 bind 的位置参数指定线上合集',
      },
    },
    {},
  );
}

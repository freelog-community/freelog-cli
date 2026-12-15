import { withCommandExecution, AUTHOR_EXECUTION } from '../shared/execution';
import { terminalPrompts } from '../../adapters/terminalInteraction';
/** `online` 只选择公开范围，资格与状态写入由领域完成。 */

import { Command, Option } from 'commander';
import { addSharedOptions, readSharedOptions } from '../../core/cliArgs';
import { resolveCwd } from '../../local/context';
import { onlineResource } from '../../domain/resource/online';
import { resourceVisibilityLabel, type ResourceVisibility } from '../../domain/resource/visibility';

/** 省略公开范围默认public；非公开不能用下架替代。 */
export function createOnlineCommand(): Command {
  const command = addSharedOptions(new Command('online'));
  command
    .description(
      // i18n: cli.command.online.description
      '上架',
    )
    .addOption(
      new Option('--visibility <scope>', '公开范围：public 公开、unlisted 非公开')
        .choices(['public', 'unlisted'])
        .default('public'),
    )
    .action(async function (this: Command) {
      const shared = readSharedOptions(this);
      const result = await onlineResource({
        cwd: resolveCwd(shared.cwd),
        file: shared.file,
        yes: shared.yes,
        prompts: terminalPrompts,
        json: shared.json,
        visibility: this.opts<{ visibility: ResourceVisibility }>().visibility,
      });
      const label = resourceVisibilityLabel(result.status as 1 | 8);
      console.log(
        shared.json ? JSON.stringify(result) : result.changed ? `${label}成功（状态已核验）` : `已是${label}`,
      );
    });
  return withCommandExecution(command, AUTHOR_EXECUTION, {});
}

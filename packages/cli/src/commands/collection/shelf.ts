/** 合集独立上下架命令。 */

import { terminalPrompts, terminalReporter } from '../../adapters/terminalInteraction';
import { Command, Option } from 'commander';
import { readSharedOptions } from '../../core/cliArgs';
import { resolveCwd } from '../../local/context';
import { offlineCollection, onlineCollection } from '../../domain/collection/shelf';
import { addCollectionOptions } from './options';
import { resourceVisibilityLabel, type ResourceVisibility } from '../../domain/resource/visibility';
import { headlessPrompts } from '../../core/headlessInteraction';

/** 装配合集独立上架、下架命令。 */
export function createCollectionShelfCommands(): Command[] {
  const online = addCollectionOptions(new Command('online'))
    .description('上架已发布且已有启用合集策略的合集')
    .addOption(
      new Option('--visibility <scope>', '公开范围：public 公开、unlisted 非公开')
        .choices(['public', 'unlisted'])
        .default('public'),
    )
    .action(async function (this: Command) {
      const shared = readSharedOptions(this);
      const result = await onlineCollection({
        prompts: shared.json ? headlessPrompts : terminalPrompts,
        reporter: terminalReporter,
        cwd: resolveCwd(shared.cwd),
        selector: shared.file,
        yes: shared.yes,
        visibility: this.opts<{ visibility: ResourceVisibility }>().visibility,
      });
      const label = resourceVisibilityLabel(result.status);
      console.log(
        shared.json ? JSON.stringify(result) : result.changed ? `合集已${label}。` : `合集已处于${label}状态。`,
      );
    });
  const offline = addCollectionOptions(new Command('offline'))
    .description('下架合集；不删除目录、策略、表单或合同')
    .action(async function (this: Command) {
      const shared = readSharedOptions(this);
      const result = await offlineCollection({
        prompts: shared.json ? headlessPrompts : terminalPrompts,
        reporter: terminalReporter,
        cwd: resolveCwd(shared.cwd),
        selector: shared.file,
        yes: shared.yes,
      });
      console.log(shared.json ? JSON.stringify(result) : result.changed ? '合集已下架。' : '合集已处于下架状态。');
    });
  return [online, offline];
}

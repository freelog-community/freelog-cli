import { withCommandExecution, WORKSPACE_EXECUTION } from '../shared/execution';
import { terminalPrompts } from '../../adapters/terminalInteraction';
import { headlessPrompts } from '../../core/headlessInteraction';
/** `bind` 命令：接入已有线上资源为本地身份（不拉版本表单）。 */

import { Command } from 'commander';
import { addSharedOptions, readSharedOptions } from '../../core/cliArgs';
import { resolveCwd } from '../../local/context';
import { bindResource } from '../../domain/resource/bind';

/** bind 命令装配。 */
export function createBindCommand(): Command {
  const command = addSharedOptions(new Command('bind'));
  command
    .description(
      // i18n: cli.command.bind.description
      '把线上身份接到本地',
    )
    .argument(
      '<target>',
      // i18n: cli.command.bind.target
      '资源 id 或 username/name',
    )
    .option(
      '--force',
      // i18n: cli.command.bind.force
      '换绑',
    )
    .option('--storage-object <id>', '选择本人存储对象作为固定文件来源')
    .option('--artifact <path>', '记录工程内文件或构建目录，可用绝对或相对路径，缓存为相对路径，不上传')
    .action(async function (
      this: Command,
      target: string,
      options: {
        force?: boolean;
        artifact?: string;
        storageObject?: string;
        yes?: boolean;
        cwd?: string;
      },
    ) {
      const shared = readSharedOptions(this);
      await bindResource({
        cwd: resolveCwd(shared.cwd),
        target,
        file: options.artifact,
        storageObject: options.storageObject,
        selector: shared.file,
        force: options.force,
        yes: shared.yes,
        prompts: shared.json ? headlessPrompts : terminalPrompts,
      });
      // i18n: cli.bind.success
      console.log('bind 成功，可用 status 查看');
    });
  return withCommandExecution(command, { ...WORKSPACE_EXECUTION, selector: 'validate' }, {});
}

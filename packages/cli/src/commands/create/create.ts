import { withCommandExecution, WORKSPACE_EXECUTION } from '../shared/execution';
import { chooseLeafType } from '../shared/resourceTypePicker';
import { terminalPrompts, terminalReporter } from '../../adapters/terminalInteraction';
/** `create` 命令：建壳入口，交互收齐 title/type/name 后调 domain/create。 */

import { Command } from 'commander';
import { addSharedOptions, readSharedOptions } from '../../core/cliArgs';
import { resolveCwd } from '../../local/context';
import { createResource } from '../../domain/resource/create';
import { headlessPrompts } from '../../core/headlessInteraction';

/** create 命令装配（建资源壳）。 */
export function createCreateCommand(): Command {
  const command = addSharedOptions(new Command('create'));
  command
    .description(
      // i18n: cli.command.create.description
      '只建新壳',
    )
    .option(
      '--title <title>',
      // i18n: cli.command.create.title
      '标题',
    )
    .option(
      '--type <type>',
      // i18n: cli.command.create.type
      '资源类型',
    )
    .option(
      '--name <name>',
      // i18n: cli.command.create.name
      '授权标识',
    )
    .option('--storage-object <id>', '选择本人存储对象作为固定文件来源')
    .option('--artifact <path>', '记录工程内文件或构建目录，可用绝对或相对路径，缓存为相对路径，不上传')
    .action(async function (
      this: Command,
      options: {
        title?: string;
        type?: string;
        name?: string;
        artifact?: string;
        storageObject?: string;
        yes?: boolean;
        cwd?: string;
      },
    ) {
      const shared = readSharedOptions(this);
      const record = await createResource({
        chooseType: async () => (await chooseLeafType()).code,
        cwd: resolveCwd(shared.cwd),
        title: options.title,
        type: options.type,
        name: options.name,
        file: options.artifact,
        storageObject: options.storageObject,
        selector: shared.file,
        yes: shared.yes,
        prompts: shared.json ? headlessPrompts : terminalPrompts,
        reporter: terminalReporter,
      });
      console.log(
        shared.json
          ? JSON.stringify({ resourceId: record.resourceId, name: record.name, typeCode: record.typeCode })
          : (record.resourceId ?? ''),
      );
    });
  return withCommandExecution(command, { ...WORKSPACE_EXECUTION, selector: 'validate' }, {});
}

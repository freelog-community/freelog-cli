/** `version set` 命令：只改 N.json.filePath 记录，不打 zip、不上传。 */

import { Command } from 'commander';
import { addSharedOptions, readSharedOptions } from '../../core/cliArgs';
import { resolveCwd } from '../../local/context';
import { setIdentityFilePath, setIdentityStorageSource } from '../../domain/resource/version/setPath';
import { CliError } from '../../core/errors';
import { terminalPrompts } from '../../adapters/terminalInteraction';
import { headlessPrompts } from '../../core/headlessInteraction';

/** version set 命令装配（只改 filePath 记录）。 */
export function createVersionSetCommand(): Command {
  const command = addSharedOptions(new Command('set'));
  command
    .description(
      // i18n: cli.command.version.set.description
      '只改记录的本地路径',
    )
    .option(
      '--artifact <path>',
      // i18n: cli.command.version.artifact
      '要记录的新工程内文件或目录，可用绝对或相对路径，缓存为相对路径',
    )
    .option('--storage-object <id>', '选择本人存储对象，固定本次文件内容')
    .action(async function (this: Command, options: { artifact?: string; storageObject?: string }) {
      const shared = readSharedOptions(this);
      if (options.artifact && options.storageObject)
        throw new CliError('--artifact 与 --storage-object 互斥', 'ARTIFACT_SOURCE_CONFLICT');
      if (options.storageObject) {
        const updated = await setIdentityStorageSource(resolveCwd(shared.cwd), {
          file: shared.file,
          storageObject: options.storageObject,
          yes: shared.yes,
          prompts: shared.json ? headlessPrompts : terminalPrompts,
        });
        console.log(JSON.stringify(updated));
        return;
      }
      const updated = setIdentityFilePath(resolveCwd(shared.cwd), {
        file: shared.file,
        artifact: options.artifact,
      });
      console.log(updated.filePath ?? '');
    });
  return command;
}

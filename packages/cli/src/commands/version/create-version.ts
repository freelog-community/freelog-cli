import { terminalPrompts } from '../../adapters/terminalInteraction';
import { headlessPrompts } from '../../core/headlessInteraction';
import { AUTHOR_EXECUTION, withCommandExecution } from '../shared/execution';
/** `create-version` 命令：首版备稿（--prepare）/ 提交（--yes）。 */

import { Command } from 'commander';
import { addSharedOptions, readSharedOptions } from '../../core/cliArgs';
import { CliError } from '../../core/errors';
import { runCreateVersion } from '../../domain/resource/version/createVersion';
import { resolveCwd } from '../../local/context';
import { confirmDraftDestruction } from './draftConfirmation';
import { formatVersionReleaseResult } from './releaseOutput';

/** create-version 命令装配（--prepare 备稿 / --yes 提交）。 */
export function createCreateVersionCommand(): Command {
  const command = addSharedOptions(new Command('create-version'));
  command
    .description(
      // i18n: cli.command.create_version.description
      '提交首版',
    )
    .option(
      '--prepare',
      // i18n: cli.command.create_version.prepare
      '只备稿，不提交',
    )
    .option(
      '--reset',
      // i18n: cli.command.create_version.reset
      '丢掉工作稿重来',
    )
    .option(
      '--artifact <path>',
      // i18n: cli.command.version.artifact
      '本次上传的工程内文件或目录，可用绝对或相对路径，缓存为相对路径',
    )
    .option('--storage-object <id>', '本次选择的固定存储文件，不下载或上传')
    .action(async function (
      this: Command,
      options: {
        prepare?: boolean;
        reset?: boolean;
        artifact?: string;
        storageObject?: string;
        yes?: boolean;
        file?: string;
        cwd?: string;
      },
    ) {
      const shared = readSharedOptions(this);
      if (shared.json && options.reset && !shared.yes)
        throw new CliError('JSON重置工作稿须加 --yes 确认', 'DRAFT_DESTRUCTIVE_NEED_YES');
      const cwd = resolveCwd(shared.cwd);
      const result = await runCreateVersion({
        cwd,
        file: shared.file,
        artifact: options.artifact,
        storageObject: options.storageObject,
        prepare: options.prepare,
        reset: options.reset,
        confirmReset: options.reset
          ? (summary) => confirmDraftDestruction({ summary, yes: shared.yes, action: '丢弃工作稿并重置首版' })
          : undefined,
        yes: shared.yes,
        prompts: shared.json ? headlessPrompts : terminalPrompts,
      });
      console.log(shared.json ? JSON.stringify(result) : formatVersionReleaseResult(result));
    });
  return withCommandExecution(command, {
    ...AUTHOR_EXECUTION,
    jsonSelection: 'explicit',
    preflight: ({ json, option }) => {
      if (json && option('reset') === true && option('yes') !== true)
        throw new CliError('JSON重置工作稿须加 --yes 确认', 'DRAFT_DESTRUCTIVE_NEED_YES');
    },
  });
}

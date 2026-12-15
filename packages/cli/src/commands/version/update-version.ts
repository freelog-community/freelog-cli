import { terminalPrompts } from '../../adapters/terminalInteraction';
import { headlessPrompts } from '../../core/headlessInteraction';
import { AUTHOR_EXECUTION, withCommandExecution } from '../shared/execution';
/** `update-version` 命令：发新号（--version 或 --bump 定号）。 */

import { Command } from 'commander';
import { addSharedOptions, readSharedOptions } from '../../core/cliArgs';
import { CliError } from '../../core/errors';
import { runUpdateVersion } from '../../domain/resource/version/updateVersion';
import { resolveCwd } from '../../local/context';
import { confirmDraftDestruction } from './draftConfirmation';
import { formatVersionReleaseResult } from './releaseOutput';

/** update-version 命令装配（--version|--bump，须 > latest）。 */
export function createUpdateVersionCommand(): Command {
  const command = addSharedOptions(new Command('update-version'));
  command
    .description(
      // i18n: cli.command.update_version.description
      '定新号并提交',
    )
    .option(
      '--reuse-version <ver>',
      // i18n: cli.command.update_version.reuse_version
      '这次提交认的底',
    )
    .option(
      '--version <ver>',
      // i18n: cli.command.update_version.version
      '新号',
    )
    .option(
      '--bump <level>',
      // i18n: cli.command.update_version.bump
      '按 patch / minor / major 递增',
    )
    .option(
      '--reset',
      // i18n: cli.command.update_version.reset
      '丢掉再按回显源拉',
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
        reuseVersion?: string;
        version?: string;
        bump?: string;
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
      const result = await runUpdateVersion({
        cwd,
        file: shared.file,
        artifact: options.artifact,
        storageObject: options.storageObject,
        version: options.version,
        bump: options.bump,
        reuseVersion: options.reuseVersion,
        reset: options.reset,
        confirmReset: options.reset
          ? (summary) => confirmDraftDestruction({ summary, yes: shared.yes, action: '丢弃工作稿并重置更新版本' })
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

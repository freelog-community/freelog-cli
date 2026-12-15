/** `version draft pull/discard` 命令：拉底 / 丢稿。 */

import { Command } from 'commander';
import { terminalPrompts } from '../../adapters/terminalInteraction';
import { addSharedOptions, readSharedOptions } from '../../core/cliArgs';
import { draftDiscard } from '../../domain/resource/version/draftDiscard';
import { draftPull } from '../../domain/resource/version/draftPull';
import { importStorageMetadata } from '../../domain/resource/version/storageMetadata';
import { resolveCwd } from '../../local/context';
import { confirmDraftDestruction } from './draftConfirmation';

/** version draft pull/discard 命令装配。 */
export function createVersionDraftCommand(): Command {
  const draft = addSharedOptions(new Command('draft'));
  draft.description(
    // i18n: cli.command.version.draft.description
    '管本地工作稿',
  );

  addSharedOptions(draft.command('pull'))
    .description(
      // i18n: cli.command.version.draft.pull.description
      '拉已发号写入工作稿',
    )
    .option(
      '--version <ver>',
      // i18n: cli.command.version.draft.pull.version
      '已发号',
    )
    .action(async function (
      this: Command,
      options: {
        version?: string;
        yes?: boolean;
        file?: string;
        cwd?: string;
      },
    ) {
      const shared = readSharedOptions(this);
      const cwd = resolveCwd(shared.cwd);
      const text = await draftPull({
        cwd,
        file: shared.file,
        version: options.version,
        yes: shared.yes,
        confirmOverwrite: (summary, version) =>
          confirmDraftDestruction({
            summary,
            yes: shared.yes,
            action: `用线上版本 ${version} 覆盖本地工作稿`,
          }),
      });
      console.log(text);
    });

  addSharedOptions(draft.command('discard'))
    .description(
      // i18n: cli.command.version.draft.discard.description
      '丢掉工作稿',
    )
    .action(async function (this: Command) {
      const shared = readSharedOptions(this);
      const cwd = resolveCwd(shared.cwd);
      console.log(
        await draftDiscard(cwd, shared.file, shared.yes, (summary) =>
          confirmDraftDestruction({
            summary,
            yes: shared.yes,
            action: '丢弃工作稿',
          }),
        ),
      );
    });

  addSharedOptions(draft.command('import-storage'))
    // i18n: cli.command.version.draft.import_storage.description
    .description('导入存储元数据：选定属性或配置适配后替换，保留已有依赖和文件来源')
    // i18n: cli.command.version.draft.import_storage.object_id
    .argument('<objectId>', '存储对象ID')
    // i18n: cli.command.version.draft.import_storage.groups
    .requiredOption('--groups <groups>', 'attributes/options逗号组合')
    .action(async function (this: Command, objectId: string, options: { groups: string }) {
      const shared = readSharedOptions(this);
      const result = await importStorageMetadata({
        cwd: resolveCwd(shared.cwd),
        file: shared.file,
        objectId,
        groups: options.groups,
        yes: shared.yes,
        prompts: {
          ...terminalPrompts,
          isInteractive: () => !shared.json && terminalPrompts.isInteractive(),
          confirmQuestion: (message, defaultYes) => terminalPrompts.confirmQuestion(message, defaultYes, 'stderr'),
        },
        reporter: {
          log: (message) => console.error(message),
          warn: (message) => console.error(message),
          error: (message) => console.error(message),
        },
      });
      console.log(shared.json ? JSON.stringify(result) : result.imported ? '已导入选定元数据组' : '已取消');
    });
  return draft;
}

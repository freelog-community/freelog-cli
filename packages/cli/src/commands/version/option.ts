import { withCommandExecution, AUTHOR_EXECUTION, type CommandPreflightContext } from '../shared/execution';
import { terminalPrompts } from '../../adapters/terminalInteraction';
/** `version option add/set/rm/list` 命令：可选配置编辑入口。 */

import { Command } from 'commander';
import { addSharedOptions, readSharedOptions, type SharedCommandOptions } from '../../core/cliArgs';
import { CliError } from '../../core/errors';
import { headlessPrompts } from '../../core/headlessInteraction';
import { resolveCwd } from '../../local/context';
import {
  getOptionList,
  optionAdd,
  optionList,
  optionRm,
  optionSet,
  type OptionWriteReceipt,
} from '../../domain/resource/version/form/option';

function writePrompts(shared: SharedCommandOptions) {
  if (shared.json && !shared.yes) {
    throw new CliError('JSON可选配置写操作必须同时提供 --yes；未修改工作稿', 'FORM_NEED_YES');
  }
  return shared.json ? headlessPrompts : terminalPrompts;
}

function printWriteReceipt(receipt: OptionWriteReceipt, json?: boolean): void {
  const { preview, ...result } = receipt;
  console.log(
    json
      ? JSON.stringify(result)
      : [
          preview,
          ...(receipt.draftCreated ? ['已创建首版工作稿。'] : []),
          `已保存至本地工作稿，尚未发行：${receipt.draftFile}`,
        ].join('\n'),
  );
}

/** version option add/set/rm/list 命令装配。 */
export function createVersionOptionCommand(): Command {
  const option = addSharedOptions(new Command('option'));
  option.description('改稿上的可选配置');

  addSharedOptions(option.command('add'))
    .description('加可选配置')
    .argument('[line]', '一行式')
    .action(async function (this: Command, line: string | undefined) {
      const shared = readSharedOptions(this);
      const prompts = writePrompts(shared);
      printWriteReceipt(
        await optionAdd(resolveCwd(shared.cwd), {
          line,
          file: shared.file,
          yes: shared.yes,
          prompts,
        }),
        shared.json,
      );
    });

  addSharedOptions(option.command('set'))
    .description('改可选配置')
    .argument('[line]', '一行式')
    .action(async function (this: Command, line: string | undefined) {
      const shared = readSharedOptions(this);
      const prompts = writePrompts(shared);
      printWriteReceipt(
        await optionSet(resolveCwd(shared.cwd), {
          line,
          file: shared.file,
          yes: shared.yes,
          prompts,
        }),
        shared.json,
      );
    });

  addSharedOptions(option.command('rm'))
    .description('删可选配置')
    .argument('<key>', '键')
    .action(async function (this: Command, key: string) {
      const shared = readSharedOptions(this);
      const prompts = writePrompts(shared);
      printWriteReceipt(
        await optionRm(resolveCwd(shared.cwd), key, { file: shared.file, yes: shared.yes, prompts }),
        shared.json,
      );
    });

  addSharedOptions(option.command('list'))
    .description('列可选配置')
    .action(function (this: Command) {
      const shared = readSharedOptions(this);
      console.log(
        shared.json
          ? JSON.stringify(getOptionList(resolveCwd(shared.cwd), shared.file))
          : optionList(resolveCwd(shared.cwd), shared.file),
      );
    });

  return withCommandExecution(
    option,
    { ...AUTHOR_EXECUTION, jsonSelection: 'explicit' },
    {
      list: { query: 'always', pending: 'allow' },
      add: { preflight: optionWritePreflight },
      set: { preflight: optionWritePreflight },
      rm: { preflight: optionWritePreflight },
    },
  );
}

/** JSON写入必须在恢复/目标选择前拒绝缺yes，action复用同一规则保护独立装配调用。 */
function optionWritePreflight({ json, option }: CommandPreflightContext): void {
  writePrompts({ json, yes: option('yes') === true });
}

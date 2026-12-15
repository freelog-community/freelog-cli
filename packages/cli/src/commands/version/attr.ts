import { withCommandExecution, AUTHOR_EXECUTION, type CommandPreflightContext } from '../shared/execution';
import { terminalPrompts } from '../../adapters/terminalInteraction';
/** `version attr add/set/rm/list` 命令：属性编辑入口。 */

import { Command } from 'commander';
import { addSharedOptions, readSharedOptions, type SharedCommandOptions } from '../../core/cliArgs';
import { CliError } from '../../core/errors';
import { headlessPrompts } from '../../core/headlessInteraction';
import { resolveCwd } from '../../local/context';
import {
  attrAdd,
  attrList,
  attrReview,
  attrReviewDiscard,
  attrRm,
  attrSet,
  getAttributeList,
  type AttributeWriteReceipt,
} from '../../domain/resource/version/form/attr';

function writePrompts(shared: SharedCommandOptions) {
  if (shared.json && !shared.yes) {
    throw new CliError('JSON属性写操作必须同时提供 --yes；未修改工作稿', 'FORM_NEED_YES');
  }
  return shared.json ? headlessPrompts : terminalPrompts;
}

function printWriteReceipt(receipt: AttributeWriteReceipt, json?: boolean): void {
  const { preview, ...result } = receipt;
  if (json) {
    console.log(JSON.stringify(result));
    return;
  }
  if (receipt.cancelled) {
    console.log('已取消');
    return;
  }
  console.log(
    [
      preview,
      ...(receipt.draftCreated ? ['已创建首版工作稿。'] : []),
      `已保存至本地工作稿，尚未发行：${receipt.draftFile}`,
    ].join('\n'),
  );
}

/** version attr add/set/rm/list 命令装配。 */
export function createVersionAttrCommand(): Command {
  const attr = addSharedOptions(new Command('attr'));
  attr.description('改稿上的属性');

  addSharedOptions(attr.command('add'))
    .description('加自定义属性')
    .argument('[line]', '一行式')
    .action(async function (this: Command, line: string | undefined) {
      const shared = readSharedOptions(this);
      const prompts = writePrompts(shared);
      printWriteReceipt(
        await attrAdd(resolveCwd(shared.cwd), { line, file: shared.file, yes: shared.yes, prompts }),
        shared.json,
      );
    });

  addSharedOptions(attr.command('set'))
    .description('改属性')
    .argument('[line]', '一行式')
    .action(async function (this: Command, line: string | undefined) {
      const shared = readSharedOptions(this);
      const prompts = writePrompts(shared);
      printWriteReceipt(
        await attrSet(resolveCwd(shared.cwd), { line, file: shared.file, yes: shared.yes, prompts }),
        shared.json,
      );
    });

  addSharedOptions(attr.command('rm'))
    .description('删自定义属性')
    .argument('<key>', '键')
    .action(async function (this: Command, key: string) {
      const shared = readSharedOptions(this);
      const prompts = writePrompts(shared);
      printWriteReceipt(
        await attrRm(resolveCwd(shared.cwd), key, { file: shared.file, yes: shared.yes, prompts }),
        shared.json,
      );
    });

  addSharedOptions(attr.command('list'))
    .description('列稿上的属性')
    .action(async function (this: Command) {
      const shared = readSharedOptions(this);
      console.log(
        shared.json
          ? JSON.stringify(await getAttributeList(resolveCwd(shared.cwd), shared.file))
          : await attrList(resolveCwd(shared.cwd), shared.file),
      );
    });

  const review = addSharedOptions(attr.command('review')).description('查看或处理文件分析变化后的附加属性');
  review.action(function (this: Command) {
    const shared = readSharedOptions(this);
    console.log(attrReview(resolveCwd(shared.cwd), shared.file));
  });
  addSharedOptions(review.command('discard'))
    .description('确认丢弃一项待复核附加属性')
    .argument('<key>', '附加属性键')
    .action(async function (this: Command, key: string) {
      const shared = readSharedOptions(this);
      const prompts = writePrompts(shared);
      printWriteReceipt(
        await attrReviewDiscard(resolveCwd(shared.cwd), {
          key,
          file: shared.file,
          yes: shared.yes,
          prompts,
        }),
        shared.json,
      );
    });

  return withCommandExecution(attr, AUTHOR_EXECUTION, {
    list: { query: 'always', pending: 'allow', jsonSelection: 'explicit' },
    review: { query: 'always', children: { discard: { query: 'never', preflight: attributeWritePreflight } } },
    add: { preflight: attributeWritePreflight },
    set: { preflight: attributeWritePreflight },
    rm: { preflight: attributeWritePreflight },
  });
}

/** JSON属性写入的早期检查与action共享同一规则，必须先于任何项目恢复。 */
function attributeWritePreflight({ json, option }: CommandPreflightContext): void {
  writePrompts({ json, yes: option('yes') === true });
}

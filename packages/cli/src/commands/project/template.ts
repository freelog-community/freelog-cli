import { withCommandExecution, WORKSPACE_EXECUTION } from '../shared/execution';
/** `template list` 命令：runtime/package 脚手架模板列表。 */

import { Command } from 'commander';
import { addSharedOptions, readSharedOptions } from '../../core/cliArgs';
import { formatTemplateList, listTemplates } from '../../domain/init/templates';

/** template 命令装配。 */
export function createTemplateCommand(): Command {
  const template = addSharedOptions(new Command('template'));
  template.description(
    // i18n: cli.command.template.description
    '脚手架模板',
  );

  const list = addSharedOptions(template.command('list'));
  list
    .description(
      // i18n: cli.command.template.list.description
      '列出可用模板',
    )
    .action(function (this: Command) {
      const items = listTemplates();
      if (readSharedOptions(this).json) {
        console.log(JSON.stringify(items));
        return;
      }
      const text = formatTemplateList(items);
      if (text) {
        console.log(text);
      }
    });

  return withCommandExecution(template, WORKSPACE_EXECUTION, { list: { query: 'always', pending: 'allow' } });
}

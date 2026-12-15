import { withCommandExecution } from '../shared/execution';
/** 合集本地表单命令。 */
import { terminalPrompts, terminalReporter } from '../../adapters/terminalInteraction';
import { Command } from 'commander';
import { readSharedOptions } from '../../core/cliArgs';
import { headlessPrompts } from '../../core/headlessInteraction';
import { resolveCwd } from '../../local/context';
import { editCollectionForm, pullCollectionForm, showCollectionForm } from '../../domain/collection/form/service';
import { writeCollectionFormExport } from '../../domain/collection/form/store';
import { readCollectionFormSchema } from '../../domain/collection/formSchema';
import { addCollectionOptions } from './options';

/** 装配合集本地表单操作稿命令。 */
export function createCollectionFormCommand(): Command {
  const form = addCollectionOptions(new Command('form')).description(
    '查询字段规则、维护合集本地表单操作稿；不读取浏览器草稿、不发布',
  );
  addCollectionOptions(form.command('schema'))
    .description('只读当前合集类型的系统字段和填写规则，无需本地表单稿')
    .action(async function (this: Command) {
      const shared = readSharedOptions(this);
      const result = await readCollectionFormSchema({
        prompts: shared.json ? headlessPrompts : terminalPrompts,
        reporter: terminalReporter,
        cwd: resolveCwd(shared.cwd),
        selector: shared.file,
      });
      console.log(JSON.stringify(result, null, 2));
    });
  addCollectionOptions(form.command('pull'))
    .requiredOption('--out <path>', '写出完整 collection form JSON')
    .action(async function (this: Command, options: { out: string }) {
      const shared = readSharedOptions(this);
      const cwd = resolveCwd(shared.cwd);
      const result = await pullCollectionForm({
        prompts: terminalPrompts,
        reporter: terminalReporter,
        cwd,
        selector: shared.file,
        yes: shared.yes,
      });
      writeCollectionFormExport(cwd, options.out, result);
      console.log(`已写出 ${options.out}，并刷新本地合集表单操作稿`);
    });
  addCollectionOptions(form.command('edit'))
    .requiredOption('--from <path>', '完整 collection form JSON')
    .action(async function (this: Command, options: { from: string }) {
      const shared = readSharedOptions(this);
      const result = await editCollectionForm({
        prompts: terminalPrompts,
        reporter: terminalReporter,
        cwd: resolveCwd(shared.cwd),
        selector: shared.file,
        from: options.from,
      });
      console.log(JSON.stringify(result, null, 2));
    });
  addCollectionOptions(form.command('show')).action(async function (this: Command) {
    const shared = readSharedOptions(this);
    console.log(
      JSON.stringify(
        await showCollectionForm({
          prompts: terminalPrompts,
          reporter: terminalReporter,
          cwd: resolveCwd(shared.cwd),
          selector: shared.file,
        }),
        null,
        2,
      ),
    );
  });
  return withCommandExecution(
    form,
    { scope: 'collection' },
    { schema: { query: 'always', pending: 'allow' }, show: { pending: 'allow' } },
  );
}

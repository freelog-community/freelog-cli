import { withCommandExecution } from '../shared/execution';
/** Storage management is independent of resource authoring selectors and local version drafts. */
import { Command } from 'commander';
import { addSharedOptions, readSharedOptions } from '../../core/cliArgs';
import { CliError } from '../../core/errors';
import { resolveCwd } from '../../local/context';
import { headlessPrompts } from '../../core/headlessInteraction';
import { terminalPrompts } from '../../adapters/terminalInteraction';
import {
  listStorageBuckets,
  showStorageBucket,
  storageUsage,
  listStorageObjects,
  showStorageObject,
} from '../../domain/storage/read';
import {
  createStorageBucket,
  removeStorageBucket,
  removeStorageObject,
  recoverStorage,
} from '../../domain/storage/write';
import { uploadStorageObject } from '../../domain/storage/upload';
function options(c: Command) {
  return addSharedOptions(c).hook('preAction', (_p, a) => {
    if (readSharedOptions(a).file !== undefined)
      throw new CliError('存储命令不接受作者 --resource', 'STORAGE_RESOURCE_UNSUPPORTED');
  });
}
function context(c: Command) {
  const s = readSharedOptions(c);
  return {
    cwd: resolveCwd(s.cwd),
    yes: s.yes,
    prompts: s.json ? headlessPrompts : terminalPrompts,
    reporter: {
      log: (m: string) => console.error(m),
      warn: (m: string) => console.error(m),
      error: (m: string) => console.error(m),
    },
  };
}
const output = (r: unknown) => console.log(JSON.stringify(r, null, 2));
/** Expose fixed-page reads and explicit writes without automatically selecting or creating spaces. */
export function createStorageCommand(): Command {
  const root = options(new Command('storage')).description('管理存储空间和文件，与资源发行分开');
  options(root.command('usage')).action(async function (this: Command) {
    output(await storageUsage(context(this)));
  });
  const bucket = options(root.command('bucket')).description('空间名称创建后不可修改');
  options(bucket.command('list')).action(async function (this: Command) {
    output(await listStorageBuckets(context(this)));
  });
  options(bucket.command('show <name>')).action(async function (this: Command, name: string) {
    output(await showStorageBucket(context(this), name));
  });
  options(bucket.command('create <name>')).action(async function (this: Command, name: string) {
    output(await createStorageBucket({ ...context(this), name }));
  });
  options(bucket.command('remove <name>')).action(async function (this: Command, name: string) {
    output(await removeStorageBucket({ ...context(this), name }));
  });
  options(root.command('list'))
    .requiredOption('--bucket <name>', '空间名称')
    .option('--page <n>', '页码，每页50', '1')
    .option('--search <text>', '搜索文件')
    .action(async function (this: Command, o: { bucket: string; page: string; search?: string }) {
      if (!/^[1-9]\d*$/u.test(o.page)) throw new CliError('页码须为正整数', 'STORAGE_PAGE_INVALID');
      let page = Number(o.page);
      for (;;) {
        const data = await listStorageObjects({ ...context(this), bucket: o.bucket, page, search: o.search });
        output(data);
        const prompts = context(this).prompts;
        if (!prompts.isInteractive()) return;
        const choice = await prompts.selectQuestion(
          '文件列表',
          [
            ...(data.hasPrevious ? [{ name: '上一页', value: 'previous' }] : []),
            ...(data.hasNext ? [{ name: '下一页', value: 'next' }] : []),
            { name: '结束', value: 'end' },
          ],
          'stderr',
        );
        if (choice === 'previous' && data.hasPrevious) page--;
        else if (choice === 'next' && data.hasNext) page++;
        else return;
      }
    });
  options(root.command('show <objectId>')).action(async function (this: Command, objectId: string) {
    output(await showStorageObject(context(this), objectId));
  });
  options(root.command('upload <path>'))
    .requiredOption('--bucket <name>', '空间名称')
    .option('--name <name>', '存储对象文件名，默认本地文件名')
    .option('--replace', '显式允许同名替换，仍需确认')
    .action(async function (this: Command, path: string, o: { bucket: string; name?: string; replace?: boolean }) {
      output(await uploadStorageObject({ ...context(this), path, ...o }));
    });
  options(root.command('remove <objectId>')).action(async function (this: Command, objectId: string) {
    output(await removeStorageObject({ ...context(this), objectId }));
  });
  options(root.command('recover [operationId]'))
    .option('--apply', '收尾已确认操作，需要 --yes；不重发请求')
    .action(async function (this: Command, operationId: string | undefined, o: { apply?: boolean }) {
      output(await recoverStorage({ ...context(this), operationId, apply: o.apply }));
    });
  return withCommandExecution(
    root,
    {
      scope: 'account',
      selector: 'reject',
      query: 'never',
      pending: 'block',
      selection: 'none',
      earlyExit: true,
      resourceRejection: { code: 'STORAGE_RESOURCE_UNSUPPORTED', message: '存储命令不接受作者 --resource' },
    },
    {
      list: { pending: 'allow' },
      show: { pending: 'allow' },
      recover: { pending: 'allow' },
      bucket: { children: { list: { pending: 'allow' }, show: { pending: 'allow' } } },
    },
  );
}

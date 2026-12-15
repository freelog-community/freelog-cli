import { withCommandExecution } from '../shared/execution';
import { Command, Option } from 'commander';
import { addSharedOptions, readSharedOptions } from '../../core/cliArgs';
import { CliError } from '../../core/errors';
import { resolveCwd } from '../../local/context';
import { terminalPrompts } from '../../adapters/terminalInteraction';
import { headlessPrompts } from '../../core/headlessInteraction';
import { listOwnedNodes, nodeId } from '../../domain/node/service';
import { PAGE_OPTION_DESCRIPTION, pageNumber } from '../../core/pagination';
import { createNode } from '../../domain/node/create';
import { readNodeInfo } from '../../domain/node/details';
import { updateNode } from '../../domain/node/update';
import { recoverNode } from '../../domain/node/recover';
import { setNodeAccess } from '../../domain/node/access';
import { deleteOwnedNode, previewNodeDeletion } from '../../domain/node/delete';
import { currentNodeTheme, listNodeThemes, useNodeTheme } from '../../domain/exhibit/theme';
/** Attach shared flags while rejecting author-resource selectors before node business runs. */
export function nodeOptions(command: Command): Command {
  return addSharedOptions(command).hook('preAction', (_parent, action) => {
    if (readSharedOptions(action).file !== undefined)
      throw new CliError('节点与展品命令不接受 --resource', 'NODE_RESOURCE_SELECTOR_UNSUPPORTED');
  });
}
/** Keep machine-mode decisions headless and send every progress message to stderr. */
export function nodeContext(command: Command) {
  const shared = readSharedOptions(command);
  return {
    cwd: resolveCwd(shared.cwd),
    yes: shared.yes,
    prompts: shared.json ? headlessPrompts : terminalPrompts,
    reporter: {
      log: (message: string) => console.error(message),
      warn: (message: string) => console.error(message),
      error: (message: string) => console.error(message),
    },
  };
}
export const output = (value: unknown) => console.log(JSON.stringify(value, null, 2));
/** Resolve an explicit node or page through owned nodes; JSON never opens a selector. */
export async function chooseNode(command: Command, value?: string): Promise<number> {
  if (value !== undefined) return nodeId(value);
  if (readSharedOptions(command).json || !terminalPrompts.isInteractive())
    throw new CliError('请明确提供 --node <id>', 'NODE_REQUIRED');
  let page = 1;
  for (;;) {
    const rows = await listOwnedNodes({ ...nodeContext(command), page });
    const selection = await terminalPrompts.selectQuestion(
      '选择本人节点',
      [
        ...rows.data.map((n) => ({ name: `${n.nodeTitle} (${n.nodeId})`, value: String(n.nodeId) })),
        ...(rows.hasPrevious ? [{ name: '上一页', value: 'previous' }] : []),
        ...(rows.hasNext ? [{ name: '下一页', value: 'next' }] : []),
        { name: '取消', value: 'cancel' },
      ],
      'stderr',
    );
    if (selection === 'cancel') throw new CliError('已取消选择节点', 'CANCELLED');
    if (selection === 'previous' && rows.hasPrevious) {
      page--;
      continue;
    }
    if (selection === 'next' && rows.hasNext) {
      page++;
      continue;
    }
    if (rows.data.some((n) => String(n.nodeId) === selection)) return nodeId(selection);
    throw new CliError('选择节点无效', 'NODE_REQUIRED');
  }
}
/** Expose owned-node discovery without touching author-project identity or draft state. */
export function createNodeCommand(): Command {
  const root = nodeOptions(new Command('node')).description(
    '创建、设置本人节点及主题；删除须专用确认，独立于作者资源发行',
  );
  nodeOptions(root.command('create'))
    .description('创建节点（每人最多3个，必须专门确认，--yes不能替代）')
    .option('--title <title>', '节点标题，不超过100字符')
    .option('--name <name>', '节点标识，2至24位中文、字母或数字')
    .option('--domain <prefix>', '节点域名前缀，4至24位小写字母、数字或短横线')
    .option('--confirm-create <name>', '专门确认创建此标识的节点并占用名额')
    .action(async function (
      this: Command,
      options: { title?: string; name?: string; domain?: string; confirmCreate?: string },
    ) {
      output(await createNode({ ...nodeContext(this), ...options }));
    });
  nodeOptions(root.command('recover [operationId]'))
    .description('只读核验节点创建、资料、访问或删除；--apply --yes仅收尾，不重发')
    .option('--apply', '收尾已核验操作，需要 --yes')
    .action(async function (this: Command, operationId: string | undefined, options: { apply?: boolean }) {
      output(await recoverNode({ ...nodeContext(this), operationId, apply: options.apply }));
    });
  nodeOptions(root.command('show <nodeId>'))
    .description('查询本人节点资料及真实当前主题ID')
    .action(async function (this: Command, id: string) {
      output(await readNodeInfo({ ...nodeContext(this), node: nodeId(id) }));
    });
  nodeOptions(root.command('update <nodeId>'))
    .description('仅修改明确提供的节点资料；图片不裁剪')
    .option('--title <text>', '节点标题，非空且最多100字符')
    .option('--intro <text>', '节点简介，最多1000字符，空串清空')
    .option('--logo <path>', '本地JPG或PNG，最多5MiB')
    .option('--cover <path>', '本地横幅JPG或PNG，最多5MiB')
    .option(
      '--filter-tag <text>',
      '展品筛选标签；重复传入构成完整新列表，每项最多20字符',
      (value: string, previous?: string[]) => [...(previous ?? []), value],
    )
    .option('--clear-filter-tags', '明确清空展品筛选标签，与 --filter-tag 互斥')
    .action(async function (
      this: Command,
      id: string,
      options: {
        title?: string;
        intro?: string;
        logo?: string;
        cover?: string;
        filterTag?: string[];
        clearFilterTags?: boolean;
      },
    ) {
      const { filterTag, ...fields } = options;
      output(await updateNode({ ...nodeContext(this), node: nodeId(id), ...fields, filterTags: filterTag }));
    });
  const access = nodeOptions(root.command('access')).description('独立设置节点公开、私密或暂停运营及暂停公告');
  nodeOptions(access.command('set <nodeId>'))
    .addOption(
      new Option('--mode <mode>', '访问状态：public公开、private仅本人、paused暂停')
        .choices(['public', 'private', 'paused'])
        .makeOptionMandatory(),
    )
    .option('--message <text>', '明确修改暂停公告，最多100字符；空串清空，省略保留')
    .action(async function (
      this: Command,
      id: string,
      options: { mode: 'public' | 'private' | 'paused'; message?: string },
    ) {
      output(await setNodeAccess({ ...nodeContext(this), node: nodeId(id), ...options }));
    });
  nodeOptions(root.command('delete <nodeId>'))
    .description('不可恢复地删除已暂停且资金安全检查通过的本人节点；--yes不能代替专用确认')
    .option('--dry-run', '只读检查当前条件和影响，不暂停、不删除、不建记录')
    .option('--confirm-delete <nodeName>', '专用确认：完整节点标识，必须精确匹配；非交互还需 --yes')
    .action(async function (this: Command, id: string, options: { dryRun?: boolean; confirmDelete?: string }) {
      if (options.dryRun && options.confirmDelete !== undefined)
        throw new CliError('--dry-run不能与--confirm-delete合用，未执行删除', 'NODE_DELETE_MODE_CONFLICT');
      const context = { ...nodeContext(this), node: nodeId(id) };
      output(
        options.dryRun
          ? await previewNodeDeletion(context)
          : await deleteOwnedNode({ ...context, confirmDelete: options.confirmDelete }),
      );
    });
  const theme = nodeOptions(root.command('theme')).description('查询或切换节点主题，不通过普通下架停用主题');
  nodeOptions(theme.command('list'))
    .option('--node <id>', '本人节点ID；交互时可选择')
    .option('--page <n>', PAGE_OPTION_DESCRIPTION, '1')
    .action(async function (this: Command, options: { node?: string; page: string }) {
      let page = pageNumber(options.page);
      const node = await chooseNode(this, options.node);
      for (;;) {
        const data = await listNodeThemes({ ...nodeContext(this), node, page });
        output(data);
        if (readSharedOptions(this).json || !terminalPrompts.isInteractive()) return;
        const choice = await terminalPrompts.selectQuestion(
          '主题列表',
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
  nodeOptions(theme.command('current'))
    .option('--node <id>', '本人节点ID；交互时可选择')
    .action(async function (this: Command, options: { node?: string }) {
      output(await currentNodeTheme({ ...nodeContext(this), node: await chooseNode(this, options.node) }));
    });
  nodeOptions(theme.command('use <exhibitId>'))
    .description('确认节点授权和消费策略后激活已有主题展品')
    .action(async function (this: Command, exhibitId: string) {
      output(await useNodeTheme({ ...nodeContext(this), exhibitId }));
    });
  nodeOptions(root.command('list'))
    .option('--page <n>', PAGE_OPTION_DESCRIPTION, '1')
    .action(async function (this: Command, options: { page: string }) {
      let page = pageNumber(options.page);
      for (;;) {
        const data = await listOwnedNodes({ ...nodeContext(this), page });
        output(data);
        if (readSharedOptions(this).json || !terminalPrompts.isInteractive()) return;
        const choice = await terminalPrompts.selectQuestion(
          '节点列表',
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
  return withCommandExecution(
    root,
    {
      scope: 'account',
      selector: 'reject',
      query: 'never',
      pending: 'block',
      selection: 'none',
      earlyExit: true,
      resourceRejection: { code: 'NODE_RESOURCE_SELECTOR_UNSUPPORTED', message: '节点与展品命令不接受 --resource' },
    },
    {
      show: { pending: 'allow' },
      list: { pending: 'allow' },
      recover: { pending: 'allow' },
      theme: { children: { list: { pending: 'allow' } } },
    },
  );
}

import { withCommandExecution, WORKSPACE_EXECUTION } from '../shared/execution';
/** `type list/search/info/pick` 命令：平台资源类型树，找叶子 typeCode。 */

import { Command } from 'commander';
import { addSharedOptions, readSharedOptions } from '../../core/cliArgs';
import { CliError } from '../../core/errors';
import {
  formatTypeInfo,
  formatTypeListPage,
  getTypeInfo,
  getTypeHierarchy,
  listLeafTypes,
  searchLeafTypes,
  supportsOptionalConfig,
  typeListPage,
  TYPE_LIST_PAGE_SIZE,
  type TypeNode,
} from '../../domain/resourceTypes/service';
import { requireAuth } from '../../domain/account/requireAuth';
import { resolveCwd } from '../../local/context';
import { isInteractive, selectQuestion } from '../../core/tty';
import { chooseLeafType } from '../shared/resourceTypePicker';

function requireTypeAuth(command: Command): void {
  const shared = readSharedOptions(command);
  requireAuth({ cwd: resolveCwd(shared.cwd) });
}

/** 已加载的类型结果固定 50 条分页，翻页不重复请求平台。 */
async function showTypePages(items: readonly TypeNode[], commandText: string, json?: boolean): Promise<void> {
  if (json) {
    console.log(JSON.stringify(items.map(({ code, name, nameChain }) => ({ code, name, nameChain }))));
    return;
  }
  let page = 1;
  while (true) {
    const current = typeListPage(items, page);
    console.log(formatTypeListPage(current));
    if (!current.hasPrevious && !current.hasNext) return;
    if (!isInteractive()) {
      if (current.hasNext) {
        console.log(
          `还有 ${current.total - current.page * TYPE_LIST_PAGE_SIZE} 个资源类型；请在交互终端运行 ${commandText} 查看后续页`,
        );
      }
      return;
    }
    const action = await selectQuestion('资源类型列表', [
      ...(current.hasPrevious ? [{ name: '上一页', value: '__previous__' }] : []),
      ...(current.hasNext ? [{ name: '下一页', value: '__next__' }] : []),
      { name: '退出', value: '__exit__' },
    ]);
    if (action === '__exit__') return;
    page += action === '__next__' ? 1 : -1;
  }
}

/** 详情与显式pick共用投影；祖先来自同一棵类型树，能力来自现有归一化详情。 */
async function showTypeInfo(info: TypeNode, json?: boolean): Promise<void> {
  const hierarchy = await getTypeHierarchy(info.code);
  console.log(
    json
      ? JSON.stringify({
          code: info.code,
          name: info.name,
          nameChain: hierarchy.join(' / '),
          isTerminate: info.isTerminate,
          status: info.status,
          supportsOptionalConfig: supportsOptionalConfig(info),
        })
      : formatTypeInfo(info, hierarchy),
  );
}

/** type 命令装配（list/search/info/pick）。 */
export function createTypeCommand(): Command {
  const type = addSharedOptions(new Command('type'));
  type.description(
    // i18n: cli.command.type.description
    '查询可选最终叶子类型',
  );

  addSharedOptions(type.command('list'))
    .description(
      // i18n: cli.command.type.list.description
      '列出最终叶子类型的完整层级路径',
    )
    .action(async function (this: Command) {
      requireTypeAuth(this);
      const items = await listLeafTypes();
      await showTypePages(items, 'type list', readSharedOptions(this).json);
    });

  addSharedOptions(type.command('search'))
    .description(
      // i18n: cli.command.type.search.description
      '搜索叶子类型',
    )
    .argument(
      '[keyword]',
      // i18n: cli.command.type.search.keyword
      '关键词',
    )
    .action(async function (this: Command, keyword: string | undefined) {
      requireTypeAuth(this);
      const items = await searchLeafTypes(keyword ?? '');
      await showTypePages(items, `type search ${keyword ?? ''}`.trim(), readSharedOptions(this).json);
    });

  addSharedOptions(type.command('pick'))
    .description(
      // i18n: cli.command.type.pick.description
      '挑选叶子类型',
    )
    .option(
      '--type <code>',
      // i18n: cli.command.type.pick.type
      '类型编号',
    )
    .action(async function (this: Command, options: { type?: string }) {
      requireTypeAuth(this);
      if (!options.type) {
        if (readSharedOptions(this).json || !isInteractive()) {
          // i18n: cli.type.code_required
          throw new CliError('非交互 type pick 请提供 --type', 'TYPE_CODE_REQUIRED');
        }
        const selected = await chooseLeafType();
        console.log(formatTypeInfo(selected, await getTypeHierarchy(selected.code)));
        return;
      }
      const info = await getTypeInfo(options.type);
      await showTypeInfo(info, readSharedOptions(this).json);
    });

  addSharedOptions(type.command('info'))
    .description(
      // i18n: cli.command.type.info.description
      '查看类型详情',
    )
    .argument(
      '[type]',
      // i18n: cli.command.type.info.type
      '类型编号',
    )
    .action(async function (this: Command, code: string | undefined) {
      requireTypeAuth(this);
      if (!code) {
        // i18n: cli.type.code_required
        throw new CliError('请提供类型编号', 'TYPE_CODE_REQUIRED');
      }
      const info = await getTypeInfo(code);
      await showTypeInfo(info, readSharedOptions(this).json);
    });

  return withCommandExecution(type, WORKSPACE_EXECUTION, {
    list: { query: 'always', pending: 'allow' },
    search: { query: 'always' },
    pick: { query: 'always' },
    info: { query: 'always' },
  });
}

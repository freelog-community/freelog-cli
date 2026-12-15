/** 节点自建展品合集的参数/展示入口；成员关系由展品域处理，签约授权不在这里编排。 */
import { Command, Option } from 'commander';
import { CliError } from '../../core/errors';
import { failureMetadata } from '../../core/errorOutcome';
import { PAGE_OPTION_DESCRIPTION, pageNumber } from '../../core/pagination';
import { withCommandExecution } from '../shared/execution';
import { chooseNode, nodeContext, nodeOptions, output } from '../node';
import { createExhibitCollection } from '../../domain/exhibit/collection/create';
import { listExhibitCollectionTypes } from '../../domain/exhibit/collection/types';
import { listExhibitCollections, readCollectionDetails } from '../../domain/exhibit/collection/access';
import { listCollectionItems, addCollectionItems, removeCollectionItems } from '../../domain/exhibit/collection/items';
import {
  moveCollectionItems,
  quickSortCollectionItems,
  setCollectionDirection,
} from '../../domain/exhibit/collection/sort';
import {
  readAutoCollectRule,
  setAutoCollectRule,
  toggleAutoCollectRule,
} from '../../domain/exhibit/collection/autoCollect';

const collect = (value: string, values: string[] = []) => [...values, value];

function position(raw: string): number {
  if (!/^[1-9]\d*$/u.test(raw) || !Number.isSafeInteger(Number(raw)))
    throw new CliError('目标位置须为正整数', 'EXHIBIT_COLLECTION_POSITION_INVALID');
  return Number(raw);
}

/** 仅装配节点合集命令；根collection仍属于作者资源发行，不共享选择器或工作稿。 */
export function createExhibitCollectionCommand(): Command {
  const root = nodeOptions(new Command('collection')).description(
    '创建和管理可单独授权的节点自建展品合集，收录本节点普通展品',
  );
  const type = nodeOptions(root.command('type')).description('发现展品合集可选类型，不查询作者普通资源类型');
  nodeOptions(type.command('list'))
    .description('查询主体5的完整类型树及路径/code，创建时仍需选择最终叶子')
    .action(async function (this: Command) {
      output(await listExhibitCollectionTypes(nodeContext(this)));
    });
  nodeOptions(root.command('create'))
    .description('在本人节点创建展品合集，不签资源、不发行版本')
    .option('--node <id>', '本人节点ID')
    .option('--title <text>', '合集标题，1至100字符')
    .option('--name <text>', '节点内唯一授权标识，规范化后1至60字符')
    .option('--type <code>', '启用的展品合集最终叶子类型编号')
    .option('--cover <path>', '明确的本地JPEG/PNG/GIF封面，最多5MiB；不裁剪')
    .option('--intro <text>', '合集简介，最多200字符')
    .option('--tag <text>', '合集标签，可重复传入，最多20项，每项最多20字符', collect)
    .action(async function (
      this: Command,
      options: {
        node?: string;
        title?: string;
        name?: string;
        type?: string;
        cover?: string;
        intro?: string;
        tag?: string[];
      },
    ) {
      const { node, tag, ...fields } = options;
      const result = await createExhibitCollection({
        ...nodeContext(this),
        ...fields,
        tags: tag,
        node: await chooseNode(this, node),
      });
      output(result);
      if ('details' in result && result.details?.status === 'failed')
        process.exitCode = failureMetadata(result.details.code, result.details.category).exitCode;
    });
  nodeOptions(root.command('list'))
    .description('查询本人节点自建的展品合集，每页50条')
    .option('--node <id>', '本人节点ID')
    .option('--page <n>', PAGE_OPTION_DESCRIPTION)
    .action(async function (this: Command, options: { node?: string; page?: string }) {
      const page = pageNumber(options.page);
      output(
        await listExhibitCollections({
          ...nodeContext(this),
          node: await chooseNode(this, options.node),
          page,
        }),
      );
    });
  nodeOptions(root.command('show <collectionId>'))
    .description('查询自建展品合集；签约展品合集不可使用此入口')
    .action(async function (this: Command, collectionId: string) {
      output(await readCollectionDetails(nodeContext(this), collectionId));
    });

  const item = nodeOptions(root.command('item')).description('成员是本节点普通展品；移除只解除收录关系');
  nodeOptions(item.command('list <collectionId>'))
    .description('分页查询成员及节点侧授权观察，不显示合同或策略详情')
    .option('--page <n>', PAGE_OPTION_DESCRIPTION)
    .option('--keywords <text>', '按标题或授权标识搜索')
    .action(async function (this: Command, collectionId: string, options: { page?: string; keywords?: string }) {
      output(
        await listCollectionItems({
          ...nodeContext(this),
          collectionId,
          page: pageNumber(options.page),
          keywords: options.keywords,
        }),
      );
    });
  nodeOptions(item.command('add <collectionId>'))
    .description('收录1至100个本节点普通展品；市场资源先由auth-cli签入节点')
    .requiredOption('--exhibit <id>', '要收录的展品ID，可重复传入', collect)
    .action(async function (this: Command, collectionId: string, options: { exhibit: string[] }) {
      const result = await addCollectionItems({ ...nodeContext(this), collectionId, exhibitIds: options.exhibit });
      output(result);
      // 部分成功仍保留唯一结构化结果，但退出非零，避免AI只看进程成功就漏掉失败成员。
      if (result.failedIds.length > 0) process.exitCode = 1;
    });
  nodeOptions(item.command('remove <collectionId>'))
    .description('仅按itemId移除成员关系，不删除展品、资源或合同')
    .requiredOption('--item <id>', '本合集itemId，可重复传入', collect)
    .action(async function (this: Command, collectionId: string, options: { item: string[] }) {
      output(await removeCollectionItems({ ...nodeContext(this), collectionId, itemIds: options.item }));
    });

  const sort = nodeOptions(root.command('sort')).description('成员排序与列表展示方向分别设置');
  nodeOptions(sort.command('move <collectionId>'))
    .description('将所选成员作为一块移动到指定位置，块内保留原目录顺序')
    .requiredOption('--item <id>', '本合集itemId，可重复传入', collect)
    .requiredOption('--position <n>', '目标位置，1至当前成员总数')
    .action(async function (this: Command, collectionId: string, options: { item: string[]; position: string }) {
      output(
        await moveCollectionItems({
          ...nodeContext(this),
          collectionId,
          itemIds: options.item,
          position: position(options.position),
        }),
      );
    });
  nodeOptions(sort.command('quick <collectionId>'))
    .description('由平台按添加时间、标题或资源首发时间快捷排序')
    .addOption(new Option('--by <field>', '排序字段').choices(['added', 'title', 'released']).makeOptionMandatory())
    .option('--descending', '倒序；省略时标题升序，时间降序')
    .action(async function (
      this: Command,
      collectionId: string,
      options: { by: 'added' | 'title' | 'released'; descending?: boolean },
    ) {
      output(await quickSortCollectionItems({ ...nodeContext(this), collectionId, ...options }));
    });
  nodeOptions(sort.command('direction <collectionId>'))
    .description('只改变目录正/倒序展示，不改成员的实际排序')
    .addOption(new Option('--ascending', '按正序展示').conflicts('descending'))
    .addOption(new Option('--descending', '按倒序展示').conflicts('ascending'))
    .action(async function (
      this: Command,
      collectionId: string,
      options: { ascending?: boolean; descending?: boolean },
    ) {
      if (options.ascending === options.descending)
        throw new CliError('请选择且只选择 --ascending 或 --descending', 'EXHIBIT_COLLECTION_DIRECTION_REQUIRED');
      output(
        await setCollectionDirection({
          ...nodeContext(this),
          collectionId,
          direction: options.descending ? 'descending' : 'ascending',
        }),
      );
    });

  const auto = nodeOptions(root.command('auto')).description('按规则收录未来新签入节点的普通展品，不回扫或移除旧成员');
  nodeOptions(auto.command('show <collectionId>'))
    .description('查询当前自动收录规则，未配置时明确返回')
    .action(async function (this: Command, collectionId: string) {
      output(await readAutoCollectRule({ ...nodeContext(this), collectionId }));
    });
  nodeOptions(auto.command('set <collectionId>'))
    .description('从JSON文件保存并开启完整规则')
    .requiredOption('--file <path>', 'UTF-8规则JSON：conditionType、filterConditions')
    .action(async function (this: Command, collectionId: string, options: { file: string }) {
      output(await setAutoCollectRule({ ...nodeContext(this), collectionId, file: options.file }));
    });
  for (const enabled of [true, false]) {
    nodeOptions(auto.command(`${enabled ? 'on' : 'off'} <collectionId>`))
      .description(`${enabled ? '开启' : '关闭'}已配置规则，保留条件和已有成员`)
      .action(async function (this: Command, collectionId: string) {
        output(await toggleAutoCollectRule({ ...nodeContext(this), collectionId, enabled }));
      });
  }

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
      list: { query: 'always', pending: 'allow' },
      type: { children: { list: { query: 'always', pending: 'allow' } } },
      show: { query: 'always', pending: 'allow' },
      item: { children: { list: { query: 'always', pending: 'allow' } } },
      auto: { children: { show: { query: 'always', pending: 'allow' } } },
    },
  );
}

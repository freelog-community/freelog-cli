import { withCommandExecution } from '../shared/execution';
import { Command } from 'commander';
import { terminalPrompts } from '../../adapters/terminalInteraction';
import { readSharedOptions } from '../../core/cliArgs';
import { authorizationConsoleUrl } from '../../domain/authorization/browser';
import { getEnv } from '../../domain/env';
import { searchMarket, showMarketResource, marketVersions } from '../../domain/market/service';
import { PAGE_OPTION_DESCRIPTION, pageNumber } from '../../core/pagination';
import { nodeOptions, output } from '../node';
/** 市场发现保持只读；用户或Agent独立调用授权模块注册的命令。 */
export function createMarketCommand(): Command {
  const root = nodeOptions(new Command('market')).description('搜索平台上架的普通资源或资源合集');
  nodeOptions(root.command('search'))
    .argument('[keywords]', '关键词', '')
    .option('--subject <subject>', 'all/resource/collection', 'all')
    .option('--page <n>', PAGE_OPTION_DESCRIPTION, '1')
    .action(async function (
      this: Command,
      keywords: string,
      options: { subject: 'all' | 'resource' | 'collection'; page: string },
    ) {
      let page = pageNumber(options.page);
      for (;;) {
        const data = await searchMarket({ keywords, subject: options.subject, page });
        output(data);
        if (readSharedOptions(this).json || !terminalPrompts.isInteractive()) return;
        const selection = await terminalPrompts.selectQuestion(
          '选择资源查看',
          [
            ...data.data.map((row) => ({ name: `${row.resourceTitle} (${row.resourceId})`, value: row.resourceId })),
            ...(data.hasPrevious ? [{ name: '上一页', value: 'previous' }] : []),
            ...(data.hasNext ? [{ name: '下一页', value: 'next' }] : []),
            { name: '结束', value: 'end' },
          ],
          'stderr',
        );
        if (selection === 'previous' && data.hasPrevious) {
          page--;
          continue;
        }
        if (selection === 'next' && data.hasNext) {
          page++;
          continue;
        }
        const source = data.data.find((row) => row.resourceId === selection);
        if (!source) return;
        output(source);
        const env = getEnv();
        console.error(
          env === 'prod'
            ? `请在 Freelog Console 的资源市场搜索 ${source.resourceName}，打开资源详情并签约到节点：${authorizationConsoleUrl(env)}`
            : `签约到节点请另行执行：freelog-cli exhibit add ${source.resourceId} --node <节点ID> --name <展品标识> --version <精确版本> --sign-policy ${source.resourceId}=<策略ID> --yes`,
        );
        return;
      }
    });
  nodeOptions(root.command('show'))
    .argument('<source>')
    .action(async function (this: Command, source: string) {
      const resource = await showMarketResource({ source });
      output({
        ...resource,
        versions: await marketVersions({ resource }),
        policies: resource.policies.filter((p) => p && typeof p === 'object' && 'status' in p && p.status === 1),
      });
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
    { show: { pending: 'allow' } },
  );
}

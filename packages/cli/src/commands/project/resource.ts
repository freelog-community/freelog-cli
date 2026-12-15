import { withCommandExecution, WORKSPACE_EXECUTION, AUTHOR_EXECUTION } from '../shared/execution';
/** `resource show`只读线上资料；sync/recover负责各自明确的本地状态维护。 */

import { Command } from 'commander';
import { addSharedOptions, readSharedOptions } from '../../core/cliArgs';
import { resolveCwd } from '../../local/context';
import { syncResourceTitles, type ResourceSyncBatch } from '../../domain/resource/sync';
import { CliError } from '../../core/errors';
import { recoverPendingOperation } from '../../domain/resource/recover';
import { recoverShelf, type ShelfRecoveryResult } from '../../domain/resource/shelfRecovery';
import { diagnoseLocalState } from '../../local/diagnostics';
import { readResourceDetails, type ResourceDetails } from '../../domain/resource/details';

function formatShelfRecovery(result: ShelfRecoveryResult): string {
  if ('clearedCount' in result) {
    return [
      `已清理 ${result.clearedCount} 条本机上下架待办`,
      ...result.retained.map(
        ({ resourceId, reason }) =>
          `${resourceId} 未清理：${reason === 'busy' ? '操作正在执行' : '无法安全处理本机记录'}`,
      ),
    ].join('\n');
  }
  const targets = { 1: '公开上架', 4: '下架', 8: '非公开上架' } as const;
  const stages = { prepared: '尚未发送', sending: '待核验', rejected: '平台已拒绝' } as const;
  const outcomes = {
    prepared: '尚未发送',
    rejected: '平台已拒绝',
    confirmed: '当前状态已达到目标',
    unconfirmed: '未确认',
  } as const;
  if (!('resourceId' in result)) {
    return result.operations.length
      ? [
          '资源 ID · 目标 · 阶段 · 记录时间',
          ...result.operations.map(
            (entry) =>
              `${entry.resourceId} · ${targets[entry.targetStatus]} · ${stages[entry.stage]} · ${entry.createdAt}`,
          ),
          '核验指定资源：freelog-cli resource recover --shelf <资源ID>',
          '清空待办：freelog-cli resource recover --shelf --clear --yes',
        ].join('\n')
      : '没有上下架待办';
  }
  const { resourceId, operations, actualStatus } = result;
  const actual = { 0: '未发行', 1: '公开上架', 2: '冻结', 4: '下架', 8: '非公开上架' } as const;
  return [
    `资源 ID：${resourceId}${actualStatus === undefined ? '' : ` · 当前状态：${actual[actualStatus]}`}`,
    ...operations.map(
      ({ createdAt, targetStatus, status, cleared }) =>
        `${createdAt} · 目标：${targets[targetStatus]} · ${outcomes[status]} · ${cleared ? '已清理' : '待办已保留'}`,
    ),
  ].join('\n');
}

/** 人类展示只使用领域白名单；JSON模式由调用方输出同一资料对象。 */
function formatResourceDetails(details: ResourceDetails): string {
  const statuses = { 0: '未发行', 1: '公开上架', 2: '冻结', 4: '下架', 8: '非公开上架' } as const;
  return [
    `资源ID：${details.resourceId}`,
    `授权标识：${details.resourceName}`,
    `标题：${details.resourceTitle}`,
    `资源类型：${details.resourceTypeCode}`,
    `作者ID：${details.userId}`,
    `状态：${statuses[details.status]}（${details.status}）`,
    `最新版本：${details.latestVersion || '尚未发行版本'}`,
    `简介：${details.intro || '（无简介）'}`,
    `标签：${details.tags.length ? details.tags.join('、') : '（无标签）'}`,
    `封面：${details.coverImages.length ? details.coverImages.join('、') : '（无封面）'}`,
  ].join('\n');
}

function syncSummary(batch: ResourceSyncBatch): string {
  const failed = batch.results.filter((result) => result.status === 'failed');
  // i18n: cli.resource.sync.summary
  if (failed.length === 0) return `已同步 ${batch.summary.succeeded} 份资源标题`;
  return `标题已同步 ${batch.summary.succeeded} 份；失败：${failed.map((result) => `${result.stateFile}（${result.error.message}）`).join('、')}`;
}

/** 仅 resource sync 的已完成失败批次；普通错误仍只序列化 code/message。 */
export class ResourceSyncBatchFailure extends CliError {
  constructor(readonly batch: ResourceSyncBatch) {
    super(syncSummary(batch), 'RESOURCE_SYNC_PARTIAL');
  }
}

/** 显式白名单投影，绝不展开完整身份/响应或调用 DTO、异常的 toJSON。 */
export function resourceSyncBatchJson(batch: ResourceSyncBatch): string {
  return JSON.stringify({
    schemaVersion: 1,
    env: batch.env,
    summary: {
      total: batch.summary.total,
      succeeded: batch.summary.succeeded,
      failed: batch.summary.failed,
    },
    results: batch.results.map((result) => {
      const target = { stateFile: result.stateFile, resourceId: result.resourceId };
      return result.status === 'synced'
        ? { ...target, status: 'synced', title: result.title }
        : { ...target, status: 'failed', error: { code: result.error.code, message: result.error.message } };
    }),
  });
}

/** 创建资源状态维护命令组。 */
export function createResourceCommand(): Command {
  const resource = addSharedOptions(new Command('resource')).description('资源资料查询与本地状态维护');
  resource
    .command('show')
    .argument('[resourceIdOrName]', '本人资源的精确ID或完整授权标识；省略时选择本地身份')
    .description('只读查询本人线上普通资源资料，不要求上架或已有发行版本')
    .action(async function (this: Command, source?: string) {
      const shared = readSharedOptions(this);
      const result = await readResourceDetails({ cwd: resolveCwd(shared.cwd), source, file: shared.file });
      console.log(shared.json ? JSON.stringify(result, null, 2) : formatResourceDetails(result));
    });
  resource
    .command('list')
    .description('只读诊断本地资源状态（损坏时也可运行）')
    .action(function (this: Command) {
      const shared = readSharedOptions(this);
      console.log(diagnoseLocalState(resolveCwd(shared.cwd)));
    });
  resource
    .command('sync')
    .description('从平台同步本地资源标题')
    .action(async function (this: Command) {
      const shared = readSharedOptions(this);
      const batch = await syncResourceTitles({ cwd: resolveCwd(shared.cwd), selector: shared.file });
      if (batch.summary.failed > 0) throw new ResourceSyncBatchFailure(batch);
      console.log(shared.json ? resourceSyncBatchJson(batch) : syncSummary(batch));
    });
  resource
    .command('recover')
    .description('从原工作目录核验版本提交（可用 --cwd 指定），或用 --shelf 查本机上下架待办')
    .option('--shelf [resourceId]', '仅开关时列上下架待办，指定资源 ID 时核对该资源')
    .option('--apply', '须与 --yes 合用。版本提交仅摘要未变才删稿，旧记录或变稿保留。上下架收尾须指定资源 ID')
    .option('--clear', '仅与 --shelf --yes 合用。清空本机上下架待办，无需指定资源 ID 或查询线上')
    .action(async function (this: Command) {
      const shared = readSharedOptions(this);
      const options = this.opts<{ apply?: boolean; clear?: boolean; shelf?: string | true }>();
      if (options.clear && options.shelf === undefined)
        throw new CliError('请用 --shelf --clear --yes 清空上下架待办', 'CLI_ARGUMENT_INVALID');
      if (options.shelf !== undefined) {
        if (shared.file !== undefined) throw new CliError('上下架待办请用 --shelf 指定资源 ID', 'CLI_ARGUMENT_INVALID');
        const result = await recoverShelf({
          cwd: resolveCwd(shared.cwd),
          resourceId: options.shelf === true ? undefined : options.shelf,
          apply: options.apply,
          clear: options.clear,
          yes: shared.yes,
        });
        console.log(shared.json ? JSON.stringify(result) : formatShelfRecovery(result));
        return;
      }
      console.log(
        await recoverPendingOperation({
          cwd: resolveCwd(shared.cwd),
          apply: options.apply === true,
          yes: shared.yes,
        }),
      );
    });
  return withCommandExecution(resource, WORKSPACE_EXECUTION, {
    show: {
      ...AUTHOR_EXECUTION,
      query: 'always',
      pending: 'allow',
      jsonSelection: 'explicit',
      selectionWhen: ({ command }) => command.processedArgs[0] === undefined,
      preflight: ({ command, option }) => {
        if (command.processedArgs[0] !== undefined && option('resource') !== undefined)
          throw new CliError('位置目标与 --resource 不能同时提供', 'RESOURCE_INFO_TARGET_CONFLICT');
      },
    },
    list: { pending: 'allow' },
    sync: { selector: 'validate' },
    recover: { pending: 'allow' },
  });
}

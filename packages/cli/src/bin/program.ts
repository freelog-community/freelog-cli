import {
  commandExecution,
  executeCommandContract,
  executionOption as findOptionValue,
} from '../commands/shared/execution';
/**
 * commander 装配：程序元信息、全局旗标、子命令注册、preAction 钩子、错误出口。
 * preAction 解析本次环境，并按 --cwd 切换凭据搜索根。
 * 命令名单真源：engineering/产品设计/COMMANDS.md——这里只注册，不写业务规则。
 * 选择器/查询/恢复属性来自命令装配处的执行声明；中央按共同次序执行，不按命令路径猜业务。
 * 新命令需声明目标归属，不能仅因挂了共享参数就假定它接受作者资源选择器。
 */

import { registerAuthCommands } from '@freelog-cli/auth-cli';
import { Command, CommanderError, Help } from 'commander';
import { createAuthCommandHost } from '../adapters/authModuleHost';
import { withAuthModuleRequests } from '../adapters/authModuleRequests';
import { addSharedOptions, createSubCommands } from '../commands/index';
import { createModuleRegistrar } from '../commands/shared/moduleRegistration';
import { hasJsonFlag } from '../core/errorOutcome';
import { CliError, reportCliError } from '../core/errors';
import { isInternalCliVersion, packageVersion } from '../core/packageVersion';
import { isInteractive, selectQuestion } from '../core/tty';
import { outputDocsUrl, usageDocsUrl } from '../core/usageDocs';
import { applyCliEnv } from '../domain/env';
import { setAuthSearchCwd } from '../local/auth';
import { resolveCwd } from '../local/context';
import { readDraft } from '../local/draft';
import { withProjectLock } from '../local/lock';
import { assertNoPendingOperation } from '../local/pendingOperation';
import { assertResourceSelectorValue, validateLocalState, validateRecoveryIdentities } from '../local/resolve';
import type { IdentityRecord } from '../local/types';
import { batchFailure } from './batchFailure';
import { configureParserOutput, isJsonInvocation, parserCliError } from './output';

/** 组装根程序：挂元信息与全局旗标、preAction 钩子、子命令树；命令名单真源是 COMMANDS.md。 */
export function createProgram(options: { onCommand?: (command: Command) => void; installed?: boolean } = {}): Command {
  const program = new Command();
  const version = packageVersion();
  const productionOnly = options.installed === true && !isInternalCliVersion(version);

  program
    .name('freelog-cli')
    .description(
      // i18n: cli.program.description
      'Freelog 命令行',
    )
    .version(
      version,
      '-V, --cli-version',
      // i18n: cli.flag.cli_version
      '打印 CLI 版本',
    )
    .addHelpText('after', `\n使用文档：${usageDocsUrl()}\n`);

  addSharedOptions(program);

  program.hook('preAction', async (thisCommand, actionCommand) => {
    const command = actionCommand ?? thisCommand;
    options.onCommand?.(command);
    const envFlag = findOptionValue(command, 'env');
    applyCliEnv({ flag: typeof envFlag === 'string' ? envFlag : undefined, productionOnly });
    const cwdFlag = findOptionValue(command, 'cwd');
    const cwd = resolveCwd(typeof cwdFlag === 'string' ? cwdFlag : undefined);
    setAuthSearchCwd(cwd);
    await executeCommandContract(command, isInteractive, {
      validateSelector: assertResourceSelectorValue,
      restoreBeforeSelection: () => {
        withProjectLock(cwd, () => undefined, 'preselect-resource');
      },
      assertNoPending: () => {
        withProjectLock(cwd, () => assertNoPendingOperation(cwd), 'pending-operation-gate');
      },
      chooseAuthorResource: (recovery) => chooseResourceWhenNeeded(command, cwd, recovery),
    });
  });

  for (const command of Object.values(createSubCommands())) {
    program.addCommand(command);
  }
  registerAuthCommands(createAuthCommandHost(createModuleRegistrar(program)));

  configureChineseHelp(program);
  return program;
}

/** 只调整框架已知帮助文字；命令和参数保持原样，不引入语言选择。 */
function configureChineseHelp(command: Command): void {
  // 根只展示公共入口；其他命令按已有执行契约决定是否使用作者资源选择器，不改实际注册/拒绝。
  const rejectsResource = command.parent !== null && commandExecution(command).selector === 'reject';
  if (rejectsResource) command.options.find((option) => option.attributeName() === 'resource')?.hideHelp();
  const titles: Record<string, string> = {
    'Usage:': '用法：',
    'Arguments:': '参数：',
    'Options:': '选项：',
    'Global Options:': '全局选项：',
    'Commands:': '命令：',
  };
  command.helpOption('-h, --help', '显示帮助');
  command.configureHelp({
    visibleGlobalOptions(current) {
      const options = Help.prototype.visibleGlobalOptions.call(this, current);
      return rejectsResource ? options.filter((option) => option.attributeName() !== 'resource') : options;
    },
    styleTitle: (title) => titles[title] ?? title,
    subcommandDescription: (child) =>
      child.description() === 'display help for command' ? '显示指定命令的帮助' : child.description(),
  });
  command.addHelpText('after', machineOutputHelp(command));
  for (const child of command.commands) configureChineseHelp(child);
}

/** 只披露现有机器输出与限制，不把文档目标契约当作已实现行为。 */
function machineOutputHelp(command: Command): string {
  const names: string[] = [];
  for (let current: Command | null = command; current?.parent; current = current.parent) names.unshift(current.name());
  const path = names.join(' ');
  const details: Record<string, string> = {
    login: '密码登录成功时输出文本，可用 --json 读取结构化错误。验证码登录须使用交互终端并省略 --json。',
    create: '成功 JSON：resourceId/name/typeCode；name 为短名称。创建不等于发行。',
    'create-version': '成功 JSON：resourceId/outcome/version/draftRetained；published 才表示已发行。',
    'update-version': '成功 JSON：resourceId/outcome/version/draftRetained；published 才表示已发行。',
    'resource show': '成功 JSON：资源资料，含 resourceId/resourceName/latestVersion；仍须核对精确目标。',
    'resource recover': '版本提交核验成功时输出文本。--shelf 支持 JSON 列表、资源核验和清空结果。',
    'version show': '成功 JSON：线上版本详情或完整本地工作稿；线上建议明确 --version，TTY 仍可能询问。',
    'version set': '成功输出：artifact 分支为路径文本，storage-object 分支为身份 JSON。',
  };
  const textSuccess = new Set([
    'logout',
    'init',
    'bind',
    'status',
    'resource list',
    'version draft pull',
    'collection create',
    'collection bind',
    'collection publish',
  ]);
  const behavior =
    details[path] ??
    (textSuccess.has(path)
      ? '当前成功结果仍为文本，--json 不会将其转换为 JSON；不要据此猜测操作状态。'
      : '成功结果与字段依命令而异，详见命令参考；--json 不保证关闭所有交互。');
  return [
    '\n机器输出（--json）：',
    behavior,
    '普通 JSON 错误写 stdout：code/message/category/outcome；其他输出流与批次格式见命令参考。',
    '帮助与 CLI 版本查询仍为文本。统一结果信封尚未实现；未知或处理中先查询，不直接重发。',
    '输出与退出码说明：' + outputDocsUrl(),
    '在线未同步时读取匹配源码的 docs/命令参考/README.md 及对应命令页。',
    '',
  ].join('\n');
}

/** 多身份时在动作前完成 TTY 选择，把结果回填为稳定的 file:N.json 选择器。 */
async function chooseResourceWhenNeeded(command: Command, cwd: string, recovery = false): Promise<void> {
  if (isResourceFreeCommand(command)) return;
  const selector = findOptionValue(command, 'resource');
  if (typeof selector === 'string') return;
  const identities = recovery ? validateRecoveryIdentities(cwd) : validateLocalState(cwd);
  if (identities.length <= 1) return;
  const yes = findOptionValue(command, 'yes') === true;
  const explicitJson =
    commandExecution(command).jsonSelection === 'explicit' && findOptionValue(command, 'json') === true;
  if (yes || explicitJson || !isInteractive()) {
    throw new CliError(
      `当前工程有多份资源状态；非交互调用请使用 --resource 指定资源。例如：${resourceSelectorExamples(identities)}`,
      'IDENTITY_RESOURCE_REQUIRED',
    );
  }
  const selected = await selectQuestion(
    '请选择资源',
    [
      ...identities.map((identity) => ({
        name: resourceChoiceLabel(cwd, identity, recovery),
        value: `file:${identity.n}.json`,
      })),
      { name: '退出', value: '__cancel__' },
    ],
    findOptionValue(command, 'json') === true ? process.stderr : undefined,
  );
  if (selected === '__cancel__') {
    throw new CliError('已取消', 'RESOURCE_SELECTION_CANCELLED');
  }
  command.setOptionValue('resource', selected);
}

/** 交互菜单完整展示可用于区分本地状态的信息，工作稿只读不写。 */
function resourceChoiceLabel(cwd: string, identity: IdentityRecord, recovery = false): string {
  const draft = recovery ? '恢复模式不解析工作稿' : readDraft(cwd, identity.n) ? '有工作稿' : '无工作稿';
  return [
    `${identity.n}.json`,
    `标题=${identity.title ?? '（未同步标题）'}`,
    `标识=${identity.resourceName ?? identity.name ?? '未绑定'}`,
    `ID=${identity.resourceId ?? '未绑定'}`,
    `类型=${identity.typeCode}`,
    `产物=${identity.filePath ?? `storage:${identity.storageSource?.objectId}`}`,
    draft,
  ].join('  ');
}

/** 非交互拒绝同时给出人的资源字段与 AI/脚本稳定状态文件选择器。 */
function resourceSelectorExamples(identities: readonly IdentityRecord[]): string {
  return identities
    .map((identity) => {
      const selectors = [
        ...(identity.resourceId ? [`id:${identity.resourceId}`] : []),
        ...(identity.resourceName ? [`name:${identity.resourceName}`] : []),
        `artifact:${identity.filePath}`,
        `file:${identity.n}.json`,
      ];
      return selectors.join(' | ');
    })
    .join('；');
}

/** 子命令继承装配处的目标归属，不按名称猜测是否使用作者工程身份。 */
export function isResourceFreeCommand(command: Command): boolean {
  return commandExecution(command).scope !== 'author';
}

/** 解析并执行命令；框架诊断先暂存，失败按安全协议报告，正常帮助/版本保留原文。 */
export async function runCli(
  argv: string[],
  options: {
    from?: 'node' | 'user';
    installed?: boolean;
    writeOut?: (text: string) => void;
    writeErr?: (text: string) => void;
  } = {},
): Promise<number> {
  const writeOut =
    options.writeOut ??
    ((text) => {
      process.stdout.write(text);
    });
  const writeErr =
    options.writeErr ??
    ((text) => {
      process.stderr.write(text);
    });
  let json = hasJsonFlag(options.from === 'node' ? argv.slice(2) : argv);
  const frameworkOut: string[] = [],
    frameworkErr: string[] = [];
  const flushFramework = () => {
    frameworkOut.forEach(writeOut);
    frameworkErr.forEach(writeErr);
  };
  try {
    const observe = (command: Command) => {
      json = isJsonInvocation(command, argv, options.from ?? 'user');
    };
    const program = createProgram({ onCommand: observe, installed: options.installed });
    json = isJsonInvocation(program, argv, options.from ?? 'user');
    configureParserOutput(
      program,
      { writeOut: (v) => frameworkOut.push(v), writeErr: (v) => frameworkErr.push(v) },
      observe,
    );
    await withAuthModuleRequests(() => program.parseAsync(argv, { from: options.from ?? 'user' }));
    flushFramework();
    // 已输出的批量结果可设置非零退出；入口会消费本返回值，不能再覆盖成成功。
    return Number(process.exitCode ?? 0);
  } catch (error) {
    if (error instanceof CommanderError) {
      if (error.exitCode === 0) {
        flushFramework();
        return 0;
      }
      return reportCliError(parserCliError(error.code), argv, { writeOut, writeErr, json });
    }
    const batch = batchFailure(error);
    if (batch && json) {
      writeOut(`${batch.json}\n`);
      return batch.metadata.exitCode;
    }
    return reportCliError(error, argv, { writeOut, writeErr, json, metadata: batch?.metadata });
  }
}

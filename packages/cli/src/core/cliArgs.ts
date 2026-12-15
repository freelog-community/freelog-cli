/** 全局旗标定义：--env / --yes / --cwd / --json。产物路径只由相关命令的 --artifact 表示。 */

import { Command, Option } from 'commander';
import { notImplemented } from './notImplemented';

export type SharedCommandOptions = {
  env?: string;
  yes?: boolean;
  cwd?: string;
  json?: boolean;
  /** 领域层历史命名，实际承载 `--resource` 身份选择器。 */
  file?: string;
};

/**
 * 共享值必须存在。复用Commander的可选值分支识别下一选项，再以公开事件恢复必填约束。
 * flags仍保留<值>；不复制token解析，等号字面值、负数和--终止符继续由框架处理。
 */
function addRequiredSharedValue(command: Command, option: Option): Command {
  option.required = false;
  option.optional = true;
  command.addOption(option);
  command.on(`option:${option.name()}`, (value: string | null) => {
    if (value === null)
      command.error(`error: option '${option.flags}' argument missing`, { code: 'commander.optionMissingArgument' });
  });
  return command;
}

/** 给任意 Command 挂全局旗标；命令层不许自己再声明这五个。 */
export function addSharedOptions(command: Command): Command {
  addRequiredSharedValue(command, new Option('--env <env>', '内部测试环境').hideHelp());
  command.option(
    '--yes',
    // i18n: cli.flag.yes
    '跳过确认',
  );
  // i18n: cli.flag.cwd
  addRequiredSharedValue(command, new Option('--cwd <dir>', '工作目录'));
  command.option(
    '--json',
    // i18n: cli.flag.json
    '按命令约定输出 JSON（部分成功结果仍为文本，见帮助末尾）',
  );
  return addRequiredSharedValue(
    command,
    new Option('--resource <selector>', '选择本地资源（id:、name:、artifact: 或 file:N.json）'),
  );
}

/**
 * 统一读取当前命令及其父命令的共享旗标。命令实现只读这个值，禁止再把
 * `optsWithGlobals()` 的结果复制回局部 options（那会掩盖漏传和类型错误）。
 */
export function readSharedOptions(command: Command): SharedCommandOptions {
  const raw = command.optsWithGlobals() as Record<string, unknown>;
  return {
    ...(typeof raw.env === 'string' ? { env: raw.env } : {}),
    ...(typeof raw.yes === 'boolean' ? { yes: raw.yes } : {}),
    ...(typeof raw.cwd === 'string' ? { cwd: raw.cwd } : {}),
    ...(typeof raw.json === 'boolean' ? { json: raw.json } : {}),
    ...(typeof raw.resource === 'string' ? { file: raw.resource } : {}),
  };
}

/** 造一个只带全局旗标、动作暂为 notImplemented 的独立命令（未实现命令的占位入口）。 */
export function createLeafCommand(name: string, description: string): Command {
  const command = addSharedOptions(new Command(name));
  command.description(description);
  command.action(notImplemented);
  return command;
}

/** 给父命令挂子命令并预置全局旗标，动作暂为 notImplemented。 */
export function addLeafSubcommand(parent: Command, name: string, description: string): Command {
  const command = addSharedOptions(parent.command(name));
  command.description(description);
  command.action(notImplemented);
  return command;
}

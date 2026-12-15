/** Framework output adapter: no domain decisions, original argv values, or error.message projection. */
import type { Command } from 'commander';
import { CliError } from '../core/errors';

/** Use the actual registered option metadata, including special shared optional-value guards. */
export function isJsonInvocation(program: Command, argv: readonly string[], from: 'node' | 'user'): boolean {
  // Ancestors may already have consumed the shared flag before the leaf parses its required values.
  if (program.optsWithGlobals().json === true) return true;
  const options = new Map(
    program.options.flatMap((option) =>
      [option.long, option.short].filter((flag): flag is string => !!flag).map((flag) => [flag, option] as const),
    ),
  );
  // Only the selected path participates. A sibling's --title must not consume this command's --json.
  for (let command: Command | null = program; command; command = command.parent) {
    for (const option of command.options)
      for (const flag of [option.long, option.short]) if (flag) options.set(flag, option);
  }
  const args = from === 'node' ? argv.slice(2) : argv;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--') break;
    if (arg === '--json') return true;
    const option = options.get(arg);
    if (!option) continue;
    if (option.required && i + 1 < args.length) i++;
    else if (option.optional && args[i + 1] !== undefined && !args[i + 1]!.startsWith('-')) i++;
    if (option.variadic) while (args[i + 1] !== undefined && !args[i + 1]!.startsWith('-')) i++;
  }
  return false;
}

// CLI框架解析提示，不对应Console业务词表key；禁止把原始参数值带入文案。
const parserErrors: Record<string, readonly [string, string]> = {
  'commander.missingArgument': ['CLI_ARGUMENT_MISSING', '缺少必填位置参数，请使用 --help 查看命令用法'],
  'commander.optionMissingArgument': ['CLI_OPTION_VALUE_MISSING', '选项缺少必填值，请使用 --help 查看参数说明'],
  'commander.missingMandatoryOptionValue': ['CLI_OPTION_REQUIRED', '缺少必填选项，请使用 --help 查看参数说明'],
  'commander.unknownOption': ['CLI_UNKNOWN_OPTION', '存在不支持的选项，请使用 --help 查看当前命令支持的参数'],
  'commander.unknownCommand': ['CLI_UNKNOWN_COMMAND', '命令不存在，请使用 --help 查看可用命令'],
  'commander.invalidArgument': ['CLI_ARGUMENT_INVALID', '参数值无效，请使用 --help 查看允许的值'],
  'commander.excessArguments': ['CLI_ARGUMENTS_EXCESS', '位置参数过多，请使用 --help 查看命令用法'],
  'commander.conflictingOption': ['CLI_OPTION_CONFLICT', '参数不能同时使用，请使用 --help 查看参数说明'],
};

/** 将框架分类映射为公开码和安全文案，不借助可能含秘密的原始message。 */
export function parserCliError(code: string): CliError {
  const [publicCode, message] = parserErrors[code] ?? ['CLI_PARSE_ERROR', '参数解析失败，请使用 --help 查看命令用法'];
  return new CliError(message, publicCode);
}

/** Children are constructed before root output configuration; bind all so leaf errors/help share the exit. */
export function configureParserOutput(
  program: Command,
  writers: { writeOut: (text: string) => void; writeErr: (text: string) => void },
  observe: (command: Command) => void,
): void {
  program.exitOverride();
  program.configureOutput({
    writeOut: (text) => {
      observe(program);
      writers.writeOut(text);
    },
    writeErr: (text) => {
      observe(program);
      writers.writeErr(text);
    },
    outputError: () => {
      observe(program);
    },
  });
  program.commands.forEach((command) => configureParserOutput(command, writers, observe));
}

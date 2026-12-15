/** TTY 交互（inquirer 封装）：确认 / 提问。--yes 时跳过确认，但不跳过校验。 */

import {
  checkbox as inquirerCheckbox,
  confirm as inquirerConfirm,
  input as inquirerInput,
  select as inquirerSelect,
} from '@inquirer/prompts';
import { CliError } from './errors';
import { withTerminalInput } from '../platform/os/interactive-terminal.mjs';

type PromptContext = NonNullable<Parameters<typeof inquirerConfirm>[1]>;
type PromptOutput = PromptContext['output'];

function promptContext(input: PromptContext['input'], output: PromptOutput): PromptContext | undefined {
  return input || output ? { ...(input ? { input } : {}), ...(output ? { output } : {}) } : undefined;
}

/** 是否在交互终端；非 TTY 时所有问句都走各自的降级/报错路径。 */
export function isInteractive(): boolean {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY);
}

/** 是/否确认；非 TTY 直接返回默认值（不报错，供 --yes 之外的默认放行）。 */
export async function confirmQuestion(message: string, defaultYes = true, output?: PromptOutput): Promise<boolean> {
  if (!isInteractive()) {
    return defaultYes;
  }
  return withTerminalInput((input) => inquirerConfirm({ message, default: defaultYes }, promptContext(input, output)));
}

/** 文本提问；非 TTY 没法问，直接报错让人走参数。 */
export async function askInput(message: string, output?: PromptOutput): Promise<string> {
  if (!isInteractive()) {
    // i18n: cli.tty.required
    throw new CliError('非交互模式请显式提供必需参数', 'TTY_REQUIRED');
  }
  return withTerminalInput((input) => inquirerInput({ message }, promptContext(input, output)));
}

/** 从明确列出的选项中选择；非 TTY 必须由调用方提供等价参数。 */
export async function selectQuestion(
  message: string,
  choices: { name: string; value: string }[],
  output?: PromptOutput,
): Promise<string> {
  if (!isInteractive()) {
    throw new CliError('非交互模式请显式提供选择项', 'TTY_REQUIRED');
  }
  return withTerminalInput((input) => inquirerSelect({ message, choices }, promptContext(input, output)));
}

/** Select multiple choices with space, then submit with Enter. */
export async function selectMany(
  message: string,
  choices: { name: string; value: string }[],
  output?: PromptOutput,
): Promise<string[]> {
  if (!isInteractive()) throw new CliError('非交互模式需显式提供选项参数', 'TTY_REQUIRED');
  return withTerminalInput((input) => inquirerCheckbox({ message, choices }, promptContext(input, output)));
}

/** Confirm before a write; --yes bypasses the terminal prompt. */
export async function confirmWrite(preview: string, yes?: boolean, output?: PromptOutput): Promise<string> {
  if (yes) {
    return preview;
  }
  if (!isInteractive()) {
    // i18n: cli.form.need_yes
    throw new CliError('请加 --yes 确认预览', 'FORM_NEED_YES');
  }
  const ok = await confirmQuestion(`${preview}\n确认写入？`, true, output);
  if (!ok) {
    // i18n: cli.form.cancelled
    throw new CliError('已取消', 'FORM_CANCELLED');
  }
  return preview;
}

/** 有损本地状态确认：TTY 默认否；非 TTY 必须用 --yes 明确放行。 */
export async function confirmDestructive(
  preview: string,
  action: string,
  yes?: boolean,
  interactive = isInteractive(),
  ask: (message: string, defaultYes?: boolean) => Promise<boolean> = confirmQuestion,
): Promise<boolean> {
  if (yes) {
    return true;
  }
  if (!interactive) {
    throw new CliError(`有未提交工作稿；请加 --yes 确认${action}`, 'DRAFT_DESTRUCTIVE_NEED_YES');
  }
  const question = `确认${action}？`;
  return ask(preview ? `${preview}\n${question}` : question, false);
}

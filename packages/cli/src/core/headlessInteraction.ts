import { CliError } from './errors';
import type { MessageReporter, PromptPort } from '../ports/interaction';

/** Pure script defaults: writes require explicit yes; ordinary questions retain the caller's default. */
export const headlessPrompts: PromptPort = Object.freeze<PromptPort>({
  isInteractive: () => false,
  askInput: async () => {
    throw new CliError('非交互模式请显式提供必需参数', 'TTY_REQUIRED');
  },
  selectQuestion: async () => {
    throw new CliError('非交互模式请显式提供选择项', 'TTY_REQUIRED');
  },
  confirmQuestion: async (_message: string, defaultYes = true) => defaultYes,
  selectMany: async () => {
    throw new CliError('非交互模式需显式提供选项参数', 'TTY_REQUIRED');
  },
  confirmWrite: async (preview: string, yes?: boolean) => {
    if (!yes) throw new CliError('请加 --yes 确认预览', 'FORM_NEED_YES');
    return preview;
  },
  confirmDestructive: async (
    _preview: string,
    action: string,
    yes?: boolean,
    interactive = false,
    ask?: (message: string, defaultYes?: boolean) => Promise<boolean>,
  ) => {
    if (yes) return true;
    if (!interactive) throw new CliError(`有未提交工作稿；请加 --yes 确认${action}`, 'DRAFT_DESTRUCTIVE_NEED_YES');
    if (!ask) throw new CliError('非交互模式请显式提供选择项', 'TTY_REQUIRED');
    return ask(`${_preview}\n确认${action}？`, false);
  },
});

/** No invocation-level reporter means no implicit stdout/stderr side effects. */
export const silentReporter: MessageReporter = Object.freeze<MessageReporter>({
  log: () => {},
  warn: () => {},
  error: () => {},
});

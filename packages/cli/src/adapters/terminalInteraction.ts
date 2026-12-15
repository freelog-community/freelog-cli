import {
  askInput,
  selectQuestion,
  selectMany,
  confirmQuestion,
  confirmWrite,
  confirmDestructive,
  isInteractive,
} from '../core/tty';
import type { MessageReporter, PromptPort } from '../ports/interaction';
import { CliError } from '../core/errors';
import { withTerminalInput } from '../platform/os/interactive-terminal.mjs';

/** 仅终端提问边界把 Inquirer 的中断转换为取消；请求异常不经此处。 */
export async function terminalQuestion<T>(question: () => Promise<T>): Promise<T> {
  try {
    return await question();
  } catch (error) {
    if (error instanceof Error && ['ExitPromptError', 'AbortPromptError'].includes(error.name))
      throw new CliError('已取消操作', 'CANCELLED');
    throw error;
  }
}

/** Keep validated login prompts on the same terminal input lifecycle as other questions. */
export function terminalInputQuestion<Config, Answer>(
  prompt: (config: Config, context?: { input: NodeJS.ReadableStream }) => Promise<Answer>,
  config: Config,
): Promise<Answer> {
  return terminalQuestion(() => withTerminalInput((input) => (input ? prompt(config, { input }) : prompt(config))));
}

/** Evaluate terminal availability at each call; never capture TTY state while importing modules. */
export const terminalPrompts: PromptPort = Object.freeze<PromptPort>({
  isInteractive: () => isInteractive(),
  askInput: (message, channel) =>
    terminalQuestion(() =>
      channel ? askInput(message, channel === 'stderr' ? process.stderr : process.stdout) : askInput(message),
    ),
  selectQuestion: (message, choices, channel) =>
    terminalQuestion(() =>
      channel
        ? selectQuestion(message, [...choices], channel === 'stderr' ? process.stderr : process.stdout)
        : selectQuestion(message, [...choices]),
    ),
  selectMany: (message, choices, channel) =>
    terminalQuestion(() =>
      channel
        ? selectMany(message, [...choices], channel === 'stderr' ? process.stderr : process.stdout)
        : selectMany(message, [...choices]),
    ),
  confirmQuestion: (message, defaultYes, channel) =>
    terminalQuestion(() =>
      channel
        ? confirmQuestion(message, defaultYes, channel === 'stderr' ? process.stderr : process.stdout)
        : confirmQuestion(message, defaultYes),
    ),
  confirmWrite: (preview, yes, channel) =>
    terminalQuestion(() =>
      channel
        ? confirmWrite(preview, yes, channel === 'stderr' ? process.stderr : process.stdout)
        : confirmWrite(preview, yes),
    ),
  confirmDestructive: (...args) => terminalQuestion(() => confirmDestructive(...args)),
});

/** Preserve existing text output channels; JSON return values remain the caller's responsibility. */
export const terminalReporter: MessageReporter = Object.freeze<MessageReporter>({
  log: (message) => console.log(message),
  warn: (message) => console.warn(message),
  error: (message) => console.error(message),
});

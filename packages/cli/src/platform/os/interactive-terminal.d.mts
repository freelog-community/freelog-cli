/** Restore readline editing only for an interactive Windows TERM=dumb process. */
export function prepareInteractiveTerminal(options?: {
  platform?: NodeJS.Platform;
  input?: { isTTY?: boolean };
  output?: { isTTY?: boolean };
  env?: NodeJS.ProcessEnv;
}): void;

/** Scope an owned prompt input bridge to interactive Windows consoles. */
export function withTerminalInput<T>(
  question: (input: NodeJS.ReadableStream | undefined) => T | Promise<T>,
  options?: { platform?: NodeJS.Platform; input?: NodeJS.ReadStream },
): Promise<T>;

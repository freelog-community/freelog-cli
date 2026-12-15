/** Explicit user decisions for CLI use cases; implementations own terminal access and channels. */
export type PromptChannel = 'stdout' | 'stderr';
export type PromptChoice = Readonly<{ name: string; value: string }>;
export type ConfirmDecision = (message: string, defaultYes?: boolean) => Promise<boolean>;

/** A fixed set of existing decisions, injected per invocation; never a global current UI. */
export interface PromptPort {
  isInteractive(): boolean;
  askInput(message: string, channel?: PromptChannel): Promise<string>;
  selectQuestion(message: string, choices: readonly PromptChoice[], channel?: PromptChannel): Promise<string>;
  selectMany(message: string, choices: readonly PromptChoice[], channel?: PromptChannel): Promise<string[]>;
  confirmQuestion(message: string, defaultYes?: boolean, channel?: PromptChannel): Promise<boolean>;
  confirmWrite(preview: string, yes?: boolean, channel?: PromptChannel): Promise<string>;
  confirmDestructive(
    preview: string,
    action: string,
    yes?: boolean,
    interactive?: boolean,
    ask?: ConfirmDecision,
  ): Promise<boolean>;
}

/** Progress is separate from returned machine data; command adapters choose output streams. */
export interface MessageReporter {
  log(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

/** Use cases can use Pick<PromptPort, ...> when they need only a narrower decision capability. */
export type InteractionOptions = { prompts?: PromptPort; reporter?: MessageReporter };

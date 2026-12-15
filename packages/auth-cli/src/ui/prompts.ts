import { checkbox, confirm, input } from '@inquirer/prompts';

export interface PromptChoice {
  name: string;
  value: string;
}

export interface AuthPrompts {
  inputText(message: string, defaultValue?: string): Promise<string>;
  selectMany(message: string, choices: PromptChoice[]): Promise<string[]>;
  confirmAction(message: string, defaultValue?: boolean): Promise<boolean>;
}

export const defaultPrompts: AuthPrompts = {
  async inputText(message, defaultValue) {
    return input({
      message,
      default: defaultValue,
    });
  },
  async selectMany(message, choices) {
    return checkbox({
      message,
      choices: choices.map((c) => ({ name: c.name, value: c.value })),
      required: true,
    });
  },
  async confirmAction(message, defaultValue = false) {
    return confirm({ message, default: defaultValue });
  },
};

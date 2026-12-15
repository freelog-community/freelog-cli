import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCollectionItemCommand } from '../../src/commands/collection/item';
import { terminalPrompts } from '../../src/adapters/terminalInteraction';
import * as items from '../../src/domain/collection/items';
import * as authorization from '../../src/domain/collection/itemAuthorization';
import { CliError } from '../../src/core/errors';
vi.mock('../../src/adapters/terminalInteraction', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/adapters/terminalInteraction')>();
  return { ...actual, terminalPrompts: { ...actual.terminalPrompts } };
});
afterEach(() => vi.restoreAllMocks());
describe('JSON signing routes stay headless even in a real TTY', () => {
  it.each(['add', 'resolve'] as const)(
    '%s --json --yes cannot choose an omitted policy interactively',
    async (action) => {
      vi.spyOn(terminalPrompts, 'isInteractive').mockReturnValue(true);
      const select = vi.spyOn(terminalPrompts, 'selectQuestion').mockRejectedValue(new Error('MUST_NOT_PROMPT'));
      const check = async (input: { prompts?: typeof terminalPrompts }) => {
        if (input.prompts?.isInteractive()) await input.prompts.selectQuestion('policy', []);
        throw new CliError('explicit policy required', 'COLLECTION_ITEM_SIGN_POLICY_REQUIRED');
      };
      if (action === 'add') vi.spyOn(items, 'addCollectionDraftItems').mockImplementation(check);
      else vi.spyOn(authorization, 'resolveCollectionItemAuthorization').mockImplementation(check);
      const args =
        action === 'add'
          ? ['add', 'source', '--json', '--yes', '--resource', 'id:collection']
          : ['auth', 'resolve', 'item', '--json', '--yes', '--resource', 'id:collection'];
      await expect(createCollectionItemCommand().parseAsync(args, { from: 'user' })).rejects.toMatchObject({
        code: 'COLLECTION_ITEM_SIGN_POLICY_REQUIRED',
      });
      expect(select).not.toHaveBeenCalled();
    },
  );
});

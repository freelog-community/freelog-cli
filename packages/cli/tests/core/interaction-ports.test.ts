import { beforeEach, describe, expect, it, vi } from 'vitest';

const tty = vi.hoisted(() => ({
  isInteractive: vi.fn(),
  askInput: vi.fn(),
  selectQuestion: vi.fn(),
  selectMany: vi.fn(),
  confirmQuestion: vi.fn(),
  confirmWrite: vi.fn(),
  confirmDestructive: vi.fn(),
}));
vi.mock('../../src/core/tty', () => tty);

import { headlessPrompts, silentReporter } from '../../src/core/headlessInteraction';
import { terminalPrompts, terminalReporter } from '../../src/adapters/terminalInteraction';

beforeEach(() => vi.clearAllMocks());

describe('explicit interaction adapters', () => {
  it('headless defaults never call terminal functions and require explicit confirmation', async () => {
    expect(headlessPrompts.isInteractive()).toBe(false);
    await expect(headlessPrompts.askInput('name')).rejects.toMatchObject({ code: 'TTY_REQUIRED' });
    await expect(headlessPrompts.selectQuestion('target', [])).rejects.toMatchObject({ code: 'TTY_REQUIRED' });
    await expect(headlessPrompts.selectMany('target', [])).rejects.toMatchObject({ code: 'TTY_REQUIRED' });
    await expect(headlessPrompts.confirmWrite('preview')).rejects.toMatchObject({ code: 'FORM_NEED_YES' });
    await expect(headlessPrompts.confirmWrite('preview', true)).resolves.toBe('preview');
    await expect(headlessPrompts.confirmDestructive('preview', '丢弃')).rejects.toMatchObject({
      code: 'DRAFT_DESTRUCTIVE_NEED_YES',
    });
    await expect(headlessPrompts.confirmDestructive('preview', '丢弃', true)).resolves.toBe(true);
    expect(Object.values(tty).every((mock) => mock.mock.calls.length === 0)).toBe(true);
  });

  it('terminal availability is read for each invocation rather than captured during module import', () => {
    tty.isInteractive.mockReturnValueOnce(false).mockReturnValueOnce(true);
    expect(terminalPrompts.isInteractive()).toBe(false);
    expect(terminalPrompts.isInteractive()).toBe(true);
  });

  it('stderr menus preserve the original output channel and callback result', async () => {
    tty.selectQuestion.mockResolvedValueOnce('selected-id');
    const candidates = Object.freeze([Object.freeze({ name: 'Display', value: 'selected-id' })]);
    await expect(terminalPrompts.selectQuestion('target', candidates, 'stderr')).resolves.toBe('selected-id');
    expect(tty.selectQuestion).toHaveBeenCalledWith('target', candidates, process.stderr);
    tty.selectMany.mockResolvedValueOnce(['selected-id']);
    await expect(terminalPrompts.selectMany('policies', candidates, 'stderr')).resolves.toEqual(['selected-id']);
    expect(tty.selectMany).toHaveBeenCalledWith('policies', candidates, process.stderr);
    tty.confirmWrite.mockRejectedValueOnce(Object.assign(new Error('cancelled'), { code: 'FORM_CANCELLED' }));
    await expect(terminalPrompts.confirmWrite('complete preview', false, 'stderr')).rejects.toMatchObject({
      code: 'FORM_CANCELLED',
    });
    expect(tty.confirmWrite).toHaveBeenCalledWith('complete preview', false, process.stderr);
  });

  it('notification reporters retain their stream responsibility independently of machine return data', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      silentReporter.log('hidden');
      silentReporter.warn('hidden');
      silentReporter.error('hidden');
      expect(log).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
      terminalReporter.log('progress');
      terminalReporter.warn('warning');
      terminalReporter.error('preview');
      expect(log).toHaveBeenCalledWith('progress');
      expect(warn).toHaveBeenCalledWith('warning');
      expect(error).toHaveBeenCalledWith('preview');
    } finally {
      log.mockRestore();
      warn.mockRestore();
      error.mockRestore();
    }
  });
});

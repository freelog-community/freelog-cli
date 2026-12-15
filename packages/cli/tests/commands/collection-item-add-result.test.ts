import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCollectionItemCommand } from '../../src/commands/collection/item';
import { runCli } from '../../src/bin/program';
import * as items from '../../src/domain/collection/items';
import { CliError } from '../../src/core/errors';
import type { CollectionItemAddResult } from '../../src/domain/collection/itemAddResult';

describe('C03.R05 添加结果的实际命令出口', () => {
  let cwd: string;
  beforeEach(() => {
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-item-add-command-'));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(cwd, { recursive: true, force: true });
  });
  const result = {
    added: ['a'],
    unchanged: ['b'],
    failed: [{ resourceId: 'c', reason: '不符合\n\u001b[31m\u202e规则' }],
  };
  const argv = [
    'collection',
    'item',
    'add',
    'id:a',
    'id:b',
    'id:c',
    '--resource',
    'id:collection_1',
    '--env',
    'dev',
    '--yes',
  ];
  it('完整成功保留旧摘要格式', async () => {
    vi.spyOn(items, 'addCollectionDraftItems').mockResolvedValue({
      added: ['a'],
      unchanged: ['b'],
      failed: [],
    } as Awaited<ReturnType<typeof items.addCollectionDraftItems>>);
    const out = vi.spyOn(console, 'log').mockImplementation(() => {});
    await createCollectionItemCommand().parseAsync(argv.slice(2), { from: 'user' });
    expect(out).toHaveBeenCalledExactlyOnceWith('已添加：a；未变更：b');
  });
  it('部分失败不打印正常成功行，通过受控错误保留各组', async () => {
    vi.spyOn(items, 'addCollectionDraftItems').mockResolvedValue(
      result as Awaited<ReturnType<typeof items.addCollectionDraftItems>>,
    );
    const out = vi.spyOn(console, 'log').mockImplementation(() => {});
    await expect(createCollectionItemCommand().parseAsync(argv.slice(2), { from: 'user' })).rejects.toMatchObject({
      code: 'COLLECTION_ITEM_ADD_PARTIAL',
      message: '已添加：a；未变更：b；失败：c "不符合\\n\\u001b[31m\\u202e规则"',
    });
    expect(out).not.toHaveBeenCalled();
  });
  it('根入口--json返回明确拒绝5且一个对象保留可信三组，不混入正常摘要', async () => {
    vi.spyOn(items, 'addCollectionDraftItems').mockResolvedValue(
      result as Awaited<ReturnType<typeof items.addCollectionDraftItems>>,
    );
    const out = vi.fn(),
      err = vi.fn(),
      log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await runCli([...argv, '--cwd', cwd, '--json'], { writeOut: out, writeErr: err })).toBe(5);
    expect(out).toHaveBeenCalledTimes(1);
    expect(err).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    const text = out.mock.calls[0][0] as string;
    expect(text.split('\n')).toHaveLength(2);
    expect(text).not.toContain('\u001b');
    expect(text).not.toMatch(/[\u202e\u2028\u2029]/u);
    expect(JSON.parse(text)).toEqual({
      schemaVersion: 1,
      outcome: 'partial',
      ...result,
      code: 'COLLECTION_ITEM_ADD_PARTIAL',
      message: '已添加：a；未变更：b；失败：c "不符合\\n\\u001b[31m\\u202e规则"',
      error: {
        code: 'COLLECTION_ITEM_ADD_PARTIAL',
        message: '已添加：a；未变更：b；失败：c "不符合\\n\\u001b[31m\\u202e规则"',
        category: 'rejected',
        outcome: 'error',
      },
    });
  });

  it.each([
    { label: '新增及已有', value: { added: ['a'], unchanged: ['b', 'c'], failed: [] }, outcome: 'completed', exit: 0 },
    { label: '全部忽略', value: { added: [], unchanged: ['a', 'b', 'c'], failed: [] }, outcome: 'completed', exit: 0 },
    {
      label: '全部失败',
      value: { added: [], unchanged: [], failed: [{ resourceId: 'a', reason: '' }] },
      outcome: 'failed',
      exit: 5,
    },
    {
      label: '忽略与失败',
      value: { added: [], unchanged: ['b'], failed: [{ resourceId: 'a', reason: '不符合规则' }] },
      outcome: 'partial',
      exit: 5,
    },
    {
      label: '复用合同仍保留',
      value: { added: ['a'], unchanged: [], failed: [], retainedContractIds: ['contract-upstream'] },
      outcome: 'completed',
      exit: 0,
    },
    {
      label: '部分失败仍保留复用合同和原始原因',
      value: {
        added: ['a'],
        unchanged: [],
        failed: [{ resourceId: 'b', reason: '平台拒绝\u{e0001}\u2028详情' }],
        retainedContractIds: ['contract-upstream'],
      },
      outcome: 'partial',
      exit: 5,
    },
  ])('$label JSON 完整stdout只有单行分组，退出语义准确且不污染全局退出码', async ({ value, outcome, exit }) => {
    vi.spyOn(items, 'addCollectionDraftItems').mockResolvedValue(value as CollectionItemAddResult);
    const stdout: string[] = [],
      stderr: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => stdout.push(`${parts.join(' ')}\n`));
    vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => stderr.push(`${parts.join(' ')}\n`));
    const priorExitCode = process.exitCode;
    expect(
      await runCli([...argv, '--cwd', cwd, '--json'], {
        writeOut: (text) => stdout.push(text),
        writeErr: (text) => stderr.push(text),
      }),
    ).toBe(exit);
    expect(process.exitCode).toBe(priorExitCode);
    const text = stdout.join('');
    expect(text.trim().split('\n')).toHaveLength(1);
    expect(text).not.toMatch(/[\p{Cf}\u2028\u2029]/u);
    const parsed = JSON.parse(text) as Record<string, unknown>;
    expect(parsed).toEqual({
      schemaVersion: 1,
      outcome,
      ...value,
      ...(exit
        ? {
            code: 'COLLECTION_ITEM_ADD_PARTIAL',
            message: expect.any(String),
            error: {
              code: 'COLLECTION_ITEM_ADD_PARTIAL',
              message: expect.any(String),
              category: 'rejected',
              outcome: 'error',
            },
          }
        : {}),
    });
    expect(stderr).toEqual([]);
  });

  it.each([
    ['FORM_CANCELLED', 8, 'cancelled', 'cancelled'],
    ['FORM_NEED_YES', 2, 'input', 'error'],
    ['COLLECTION_ITEM_RESULT_UNKNOWN', 6, 'result_unknown', 'unknown'],
  ] as const)('%s 没有可信分组时返回分类错误，不伪造批量结果', async (code, exit, category, outcome) => {
    vi.spyOn(items, 'addCollectionDraftItems').mockRejectedValue(new CliError('安全说明', code));
    const stdout: string[] = [],
      stderr: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => stdout.push(`${parts.join(' ')}\n`));
    vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => stderr.push(`${parts.join(' ')}\n`));
    expect(
      await runCli([...argv, '--cwd', cwd, '--json'], {
        writeOut: (text) => stdout.push(text),
        writeErr: (text) => stderr.push(text),
      }),
    ).toBe(exit);
    expect(stdout.join('')).toBe(`${JSON.stringify({ code, message: '安全说明', category, outcome })}\n`);
    expect(stderr).toEqual([]);
  });

  it('原始未知异常不泄露原因，也不伪造批量分组', async () => {
    vi.spyOn(items, 'addCollectionDraftItems').mockRejectedValue(new Error('synthetic-secret-in-transport'));
    const stdout: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => stdout.push(`${parts.join(' ')}\n`));
    const err = vi.fn();
    expect(
      await runCli([...argv, '--cwd', cwd, '--json'], {
        writeOut: (text) => stdout.push(text),
        writeErr: err,
      }),
    ).toBe(1);
    expect(stdout.join('')).toBe(
      `${JSON.stringify({
        code: 'CLI_UNEXPECTED_ERROR',
        message: '命令执行失败；如涉及写入，请先核对实际结果，勿重复执行。',
        category: 'other',
        outcome: 'error',
      })}\n`,
    );
    expect(err).not.toHaveBeenCalled();
  });
  it.each(['\u007f', '\u0085', '\u009b'])('JSON失败原因中的DEL/C1作为数据转义且解析保真：%j', async (control) => {
    const reason = `平台${control}拒绝`;
    vi.spyOn(items, 'addCollectionDraftItems').mockResolvedValue({
      added: [],
      unchanged: [],
      failed: [{ resourceId: 'a', reason }],
    });
    const out = vi.fn(),
      err = vi.fn(),
      log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await runCli([...argv, '--cwd', cwd, '--json'], { writeOut: out, writeErr: err })).toBe(5);
    expect(out).toHaveBeenCalledOnce();
    expect(log).not.toHaveBeenCalled();
    expect(err).not.toHaveBeenCalled();
    const raw = out.mock.calls[0]![0] as string;
    expect(raw.trimEnd()).not.toMatch(/[\p{Cc}\p{Cf}\u2028\u2029]/u);
    expect(JSON.parse(raw).failed).toEqual([{ resourceId: 'a', reason }]);
  });
});

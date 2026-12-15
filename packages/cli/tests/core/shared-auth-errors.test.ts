import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUTH_MODULE_PROTOCOL, AuthCommandError } from '@freelog-cli/auth-cli';
import { runCli } from '../../src/bin/program';
import { terminalQuestion } from '../../src/adapters/terminalInteraction';
import {
  formatCliError,
  machineCliError,
  normalizeCliError,
  reportCliError,
  serializeCliError,
} from '../../src/core/errors';

afterEach(() => vi.restoreAllMocks());

function report(error: unknown, json = true) {
  const out: string[] = [],
    err: string[] = [];
  const exit = reportCliError(error, json ? ['--json'] : [], {
    writeOut: (value) => out.push(value),
    writeErr: (value) => err.push(value),
  });
  return { exit, out, err };
}

describe('授权模块的显式类别与安全出口', () => {
  // 独立公开协议预期：新业务码无需加入宿主登记表，且归一化不能丢失类别。
  it.each([
    ['other', 1, 'error'],
    ['input', 2, 'error'],
    ['auth', 3, 'error'],
    ['not_found', 4, 'error'],
    ['rejected', 5, 'error'],
    ['result_unknown', 6, 'unknown'],
    ['processing', 7, 'pending'],
    ['cancelled', 8, 'cancelled'],
  ] as const)('新码使用%s类别，归一化/机器/报告/文本保持退出%d', (category, exit, outcome) => {
    const error = Object.assign(new AuthCommandError('安全恢复说明', `AUTH_FUTURE_${category}`, { category }), {
      cause: new Error('FAKE_PRIVATE_CAUSE'),
      details: 'FAKE_PRIVATE_DETAILS',
      exitCode: 0,
      toJSON: () => ({ secret: 'FAKE_PRIVATE_JSON' }),
    });
    const normalized = normalizeCliError(error);
    const expected = { code: error.code, message: error.message, category, outcome };
    expect(machineCliError(normalized)).toEqual(expected);
    expect(formatCliError(normalized, ['--json'])).toBe(JSON.stringify(expected));
    expect(serializeCliError(normalized)).toEqual({ code: error.code, message: error.message });
    expect(report(normalizeCliError(normalized))).toEqual({ exit, out: [`${JSON.stringify(expected)}\n`], err: [] });
    expect(report(error, false)).toEqual({ exit, out: [], err: ['安全恢复说明\n'] });
    expect(JSON.stringify(expected)).not.toContain('FAKE_PRIVATE');
  });

  it.each([
    ['SUBMIT_RESULT_UNKNOWN', 'input', 6, 'result_unknown', 'unknown'],
    ['REMOTE_OPERATION_LOCAL_SYNC_PENDING', 'rejected', 7, 'processing', 'pending'],
    ['CANCELLED', 'other', 8, 'cancelled', 'cancelled'],
    ['AUTH_REQUIRED', 'input', 3, 'auth', 'error'],
  ] as const)('已登记%s不能被模块声明%s降级', (code, declared, exit, category, outcome) => {
    const result = report(new AuthCommandError('既有恢复语义', code, { category: declared }));
    expect(result.exit).toBe(exit);
    expect(JSON.parse(result.out.join(''))).toEqual({ code, message: '既有恢复语义', category, outcome });
  });

  it.each(['__proto__', 'constructor', 'toString', '', 'INVALID', undefined, null, {}, 6])(
    '非法模块类别安全兜底，已登记语义仍优先：%j',
    (category) => {
      // 模拟未遵守TypeScript契约的第三方JS消费者，验证宿主运行时边界。
      const error = new AuthCommandError('安全消息', 'AUTH_FUTURE_INVALID', { category: 'input' });
      Object.defineProperty(error, 'category', { value: category });
      expect(report(error).exit).toBe(1);
      expect(JSON.parse(report(error).out.join(''))).toEqual({
        code: error.code,
        message: error.message,
        category: 'other',
        outcome: 'error',
      });
      Object.defineProperty(error, 'code', { value: 'SUBMIT_RESULT_UNKNOWN' });
      expect(report(error).exit).toBe(6);
    },
  );

  it('普通Error伪造字段不升级为可信协议，也不泄露其message', () => {
    const error = Object.assign(new Error('FAKE_PRIVATE_MESSAGE'), {
      code: 'SUBMIT_RESULT_UNKNOWN',
      category: 'result_unknown',
      exitCode: 0,
    });
    expect(report(error).exit).toBe(1);
    expect(JSON.parse(report(error).out.join(''))).toEqual({
      code: 'CLI_UNEXPECTED_ERROR',
      message: '命令执行失败；如涉及写入，请先核对实际结果，勿重复执行。',
      category: 'other',
      outcome: 'error',
    });
  });

  it.each([
    ['source', '--json'],
    ['source', '--node', '12', '--json'],
  ])('真实注册exhibit add缺参退出2，不能启动登录或平台：%j', async (...args) => {
    const out: string[] = [],
      err: string[] = [];
    expect(
      await runCli(['exhibit', 'add', ...args, '--env', 'dev'], {
        writeOut: (value) => out.push(value),
        writeErr: (value) => err.push(value),
      }),
    ).toBe(2);
    expect(err).toEqual([]);
    expect(JSON.parse(out.join(''))).toMatchObject({ category: 'input', outcome: 'error' });
  });

  it('遵守授权包公开的v5协议', () => expect(AUTH_MODULE_PROTOCOL).toBe(5));

  it.each(['ExitPromptError', 'AbortPromptError'])('终端%s按取消输出，不泄露原文', async (name) => {
    const error = new Error('PRIVATE_PROMPT');
    error.name = name;
    let caught: unknown;
    try {
      await terminalQuestion(async () => {
        throw error;
      });
    } catch (value) {
      caught = value;
    }
    expect(report(caught)).toEqual({
      exit: 8,
      out: ['{"code":"CANCELLED","message":"已取消操作","category":"cancelled","outcome":"cancelled"}\n'],
      err: [],
    });
  });
});

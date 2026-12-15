import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../../src/bin/program';
import { CliError } from '../../src/core/errors';
import * as templates from '../../src/domain/init/templates';
import * as account from '../../src/domain/account/requireAuth';
import * as types from '../../src/domain/resourceTypes/service';
import { Command } from 'commander';
import { isJsonInvocation } from '../../src/bin/output';
import { aggregateFailureMetadata } from '../../src/core/errorOutcome';

function output() {
  const stdout: string[] = [],
    stderr: string[] = [];
  return {
    stdout,
    stderr,
    options: {
      writeOut: (v: string) => {
        stdout.push(v);
      },
      writeErr: (v: string) => {
        stderr.push(v);
      },
    },
  };
}

afterEach(() => vi.restoreAllMocks());

describe('PC49：解析错误也是机器错误，拒绝后不进入业务', () => {
  it.each([
    ['type', 'info', 'RT005001', '--json', '--env', 'dev', '--cwd'],
    ['type', 'info', 'RT005001', '--cwd', '--json', '--env', 'dev'],
    ['node', 'list', '--not-real', '--json', '--env', 'dev'],
    ['update', '--title', '--json', '--env', 'dev'],
    ['bind', '--json', '--env', 'dev'],
    ['type', 'info', 'RT005001', 'extra', '--json', '--env', 'dev'],
  ])('只输出一份JSON：%j', async (...argv) => {
    const authentication = vi.spyOn(account, 'requireAuth');
    const f = output();
    expect(await runCli(argv, f.options)).toBe(2);
    expect(f.stderr).toEqual([]);
    expect(f.stdout).toHaveLength(1);
    expect(JSON.parse(f.stdout.join(''))).toMatchObject({ category: 'input', outcome: 'error' });
    expect(authentication).not.toHaveBeenCalled();
  });

  it('help和版本保持文本成功；不会因--json产生错误信封', async () => {
    for (const argv of [
      ['node', 'list', '--help', '--json'],
      ['--cli-version', '--json'],
    ]) {
      const f = output();
      expect(await runCli(argv, f.options)).toBe(0);
      expect(f.stderr).toEqual([]);
      expect(f.stdout.join('')).not.toContain('"category"');
      expect(f.stdout.join('')).not.toBe('');
    }
  });

  it.each([
    ['--cwd=--json', '--not-real'],
    ['type', 'info', 'RT005001', '--', '--json'],
  ])('字面--json不能开机器模式：%j', async (...argv) => {
    const f = output();
    expect(await runCli(argv, f.options)).toBe(2);
    expect(f.stdout).toEqual([]);
    expect(f.stderr.join('')).not.toBe('');
  });

  it.each([['--description', '--json'], ['--description=--json'], ['--description', 'text', '--json']])(
    'JSON模式与Commander实际必填值消费一致：%j',
    (...argv) => {
      const command = new Command().option('--description <text>').option('--json');
      command.parse(argv, { from: 'user' });
      expect(isJsonInvocation(command, argv, 'user')).toBe(command.opts().json === true);
    },
  );

  it('未知选项可能携带秘密，框架原文不能进JSON或文本出口', async () => {
    for (const json of [false, true]) {
      const f = output();
      expect(await runCli(['--FAKE_PASSWORD_SECRET', ...(json ? ['--json'] : [])], f.options)).toBe(2);
      expect([...f.stdout, ...f.stderr].join('')).not.toContain('FAKE_PASSWORD_SECRET');
      if (json) expect(JSON.parse(f.stdout.join('')).code).toBe('CLI_UNKNOWN_OPTION');
    }
  });
});

describe('FLCLI-88：缺少类型编号按输入错误退出', () => {
  beforeEach(() => {
    vi.spyOn(account, 'requireAuth').mockReturnValue({
      env: 'dev',
      userId: 7,
      loginName: 'alice',
      token: 'synthetic',
    });
  });

  it.each([
    ['info', '请提供类型编号'],
    ['pick', '非交互 type pick 请提供 --type'],
  ])('type %s --json 报原错误并停止查询', async (command, message) => {
    const lookup = vi.spyOn(types, 'getTypeInfo');
    const tree = vi.spyOn(types, 'getTypeHierarchy');
    const f = output();

    expect(await runCli(['type', command, '--json'], f.options)).toBe(2);
    expect(f.stdout).toEqual([
      `${JSON.stringify({ code: 'TYPE_CODE_REQUIRED', message, category: 'input', outcome: 'error' })}\n`,
    ]);
    expect(f.stderr).toEqual([]);
    expect(lookup).not.toHaveBeenCalled();
    expect(tree).not.toHaveBeenCalled();
  });

  it('type info 文本模式将原提示写到 stderr', async () => {
    const f = output();

    expect(await runCli(['type', 'info'], f.options)).toBe(2);
    expect(f.stdout).toEqual([]);
    expect(f.stderr).toEqual(['请提供类型编号\n']);
  });
});

describe('PC51：按已知语义分类，不从中文或UNKNOWN子串猜写入结果', () => {
  it.each([
    ['AUTH_REQUIRED', 3, 'auth', 'error'],
    ['PLATFORM_FORBIDDEN', 3, 'auth', 'error'],
    ['RESOURCE_NOT_FOUND', 4, 'not_found', 'error'],
    ['SUBMIT_FAILED', 5, 'rejected', 'error'],
    ['PLATFORM_REQUEST_REJECTED', 5, 'rejected', 'error'],
    ['SUBMIT_RESULT_UNKNOWN', 6, 'result_unknown', 'unknown'],
    ['SUBMIT_VERIFY_FAILED', 6, 'result_unknown', 'unknown'],
    ['UPDATE_RESULT_UNKNOWN', 6, 'result_unknown', 'unknown'],
    ['COLLECTION_PUBLISH_RESULT_UNKNOWN', 6, 'result_unknown', 'unknown'],
    ['PENDING_OPERATION_EXISTS', 6, 'result_unknown', 'unknown'],
    ['REMOTE_OPERATION_LOCAL_SYNC_PENDING', 7, 'processing', 'pending'],
    ['RESOURCE_SELECTION_CANCELLED', 8, 'cancelled', 'cancelled'],
    ['ATTR_SYSTEM_UNKNOWN', 1, 'other', 'error'],
    ['CLI_NEW_UNREGISTERED_UNKNOWN', 1, 'other', 'error'],
  ] as const)('%s → exit%d/%s/%s', async (code, exit, category, outcome) => {
    const action = vi.spyOn(templates, 'listTemplates').mockImplementation(() => {
      throw new CliError('请按原恢复说明处理', code);
    });
    const f = output();
    expect(await runCli(['template', 'list', '--json', '--env', 'dev'], f.options)).toBe(exit);
    expect(f.stderr).toEqual([]);
    expect(JSON.parse(f.stdout.join(''))).toEqual({ code, message: '请按原恢复说明处理', category, outcome });
    expect(action).toHaveBeenCalledTimes(1);
  });

  it('批量优先级按语义而非退出码大小，混合未知始终优先', () => {
    expect(aggregateFailureMetadata(['PLATFORM_REQUEST_REJECTED', 'SUBMIT_RESULT_UNKNOWN', 'AUTH_REQUIRED'])).toEqual({
      category: 'result_unknown',
      outcome: 'unknown',
      exitCode: 6,
    });
    expect(aggregateFailureMetadata(['RESOURCE_NOT_FOUND', 'AUTH_REQUIRED'])).toEqual({
      category: 'auth',
      outcome: 'error',
      exitCode: 3,
    });
    expect(aggregateFailureMetadata(['UNREGISTERED', 'SUBMIT_FAILED'])).toEqual({
      category: 'rejected',
      outcome: 'error',
      exitCode: 5,
    });
  });
});

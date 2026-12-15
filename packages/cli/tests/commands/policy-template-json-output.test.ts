import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../../src/bin/program';
import { CliError } from '../../src/core/errors';
import * as tty from '../../src/core/tty';
import * as resourcePolicy from '../../src/domain/policy/resourcePolicy';
import * as collectionPolicy from '../../src/domain/collection/policy';
import * as collectionTarget from '../../src/domain/collection/target';
import type { PreparedPolicyTemplate } from '../../src/domain/policy/template';

describe.each(['resource', 'collection'] as const)('%s template apply 的完整 JSON 输出', (subject) => {
  let cwd: string;
  beforeEach(() => {
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-policy-json-'));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(cwd, { recursive: true, force: true });
  });

  function fixture(interactive = false) {
    const prepared: PreparedPolicyTemplate = {
      template: {
        id: 'template-json',
        name: '模板名称',
        report: '模板说明',
        fingerprint: 'fingerprint-json',
        compileType: subject === 'resource' ? 'normal' : 'collection',
        requiresSettlement: false,
        fields: [],
      },
      values: new Map(),
      policyText: 'FOR PUBLIC\nInitial: terminate',
      translation: '最终译文不可进入机器结果',
      requiresSettlement: false,
    };
    const target = { kind: subject, resourceId: 'target', typeCode: 'TYPE' };
    const prepare =
      subject === 'resource'
        ? vi.spyOn(resourcePolicy, 'preparePolicyTemplate').mockResolvedValue(prepared)
        : vi.spyOn(collectionPolicy, 'prepareCollectionPolicyTemplate').mockResolvedValue(prepared);
    const apply =
      subject === 'resource'
        ? vi.spyOn(resourcePolicy, 'applyPolicy').mockResolvedValue()
        : vi.spyOn(collectionPolicy, 'applyCollectionPolicy').mockResolvedValue();
    if (subject === 'resource') {
      vi.spyOn(resourcePolicy, 'getPolicyTemplateInfo').mockResolvedValue({
        subject: { ...target, kind: 'resource' },
        template: prepared.template,
        policyNames: [],
      });
    } else {
      vi.spyOn(collectionTarget, 'resolveCollectionTarget').mockResolvedValue({
        resourceId: 'target',
        resourceName: 'alice/target',
        title: '目标',
        typeCode: 'TYPE',
        info: {},
      });
      vi.spyOn(collectionPolicy, 'getCollectionPolicyTemplateInfo').mockResolvedValue({
        subject: { ...target, kind: 'collection' },
        template: prepared.template,
        policyNames: [],
      });
    }
    vi.spyOn(tty, 'isInteractive').mockReturnValue(interactive);
    const select = vi.spyOn(tty, 'selectQuestion').mockResolvedValue('__cancel__');
    const stdout: string[] = [],
      stderr: string[] = [];
    // runCli's writeOut does not intercept command console.log; combine both in execution order.
    vi.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => stdout.push(`${parts.join(' ')}\n`));
    vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => stderr.push(`${parts.join(' ')}\n`));
    const base = [
      ...(subject === 'resource' ? ['policy'] : ['collection', 'policy']),
      'template',
      'apply',
      'template-json',
      '--cwd',
      cwd,
      '--resource',
      'id:target',
      '--env',
      'dev',
    ];
    const script = ['--template-fingerprint', 'fingerprint-json', '--name', ' 新策略 ', '--yes'];
    const run = async (args = [...script, '--json']) => {
      const priorExitCode = process.exitCode;
      const exitCode = await runCli([...base, ...args], {
        writeOut: (text) => stdout.push(text),
        writeErr: (text) => stderr.push(text),
      });
      expect(process.exitCode).toBe(priorExitCode);
      return exitCode;
    };
    return { prepared, prepare, apply, select, stdout, stderr, script, run };
  }

  it.each([false, true])('成功在 TTY=%s 也只有一个已确认回执，不泄露预览或正文', async (interactive) => {
    const f = fixture(interactive);
    expect(await f.run()).toBe(0);
    expect(f.stdout.join('')).toBe(
      `${JSON.stringify({
        schemaVersion: 1,
        templateId: 'template-json',
        policyName: '新策略',
        status: 'enabled',
      })}\n`,
    );
    expect(f.stderr).toEqual([]);
    expect(f.select).not.toHaveBeenCalled();
    expect(f.prepare).toHaveBeenCalledTimes(1);
    expect(f.apply).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        policyName: '新策略',
        policyText: 'FOR PUBLIC\nInitial: terminate',
      }),
    );
  });

  it('模板收费标记传到真实主体适配器，不因编译正文缺少标记而丢失', async () => {
    const f = fixture();
    f.prepared.template.requiresSettlement = true;
    f.prepared.requiresSettlement = true;
    expect(await f.run()).toBe(0);
    expect(f.apply).toHaveBeenCalledWith(expect.objectContaining({ requiresSettlement: true }));
    expect(f.stdout).toHaveLength(1);
    expect(JSON.parse(f.stdout[0]!)).toEqual({
      schemaVersion: 1,
      templateId: 'template-json',
      policyName: '新策略',
      status: 'enabled',
    });
  });

  it.each([
    ['prepare', 'POLICY_SETTLEMENT_REQUIRED'],
    ['apply', 'POLICY_SETTLEMENT_REQUIRED'],
    ['prepare', 'POLICY_SETTLEMENT_INVALID'],
    ['apply', 'POLICY_SETTLEMENT_INVALID'],
  ] as const)('%s阶段%s只输出一个错误，不打印成功', async (phase, code) => {
    const f = fixture(true);
    const error = new CliError('请在浏览器处理结算信息，当前未添加策略', code);
    f[phase].mockRejectedValue(error);
    expect(await f.run()).toBe(1);
    expect(f.stdout.join('')).toBe(
      `${JSON.stringify({ code, message: error.message, category: 'other', outcome: 'error' })}\n`,
    );
    expect(f.stderr).toEqual([]);
    expect(f.select).not.toHaveBeenCalled();
    if (phase === 'prepare') expect(f.apply).not.toHaveBeenCalled();
  });

  it.each(['duplicate', 'compile', 'translation', 'unknown'] as const)(
    '%s 拒绝只输出错误对象，绝不先打印预览或成功',
    async (failure) => {
      const f = fixture(true);
      const error =
        failure === 'duplicate'
          ? new CliError(
              '当前主体已存在相同正文',
              subject === 'resource' ? 'POLICY_TEXT_DUPLICATE' : 'POLICY_DUPLICATE',
            )
          : failure === 'compile'
            ? new CliError('策略模板编译失败：受控拒绝', 'POLICY_TEMPLATE_COMPILE_FAILED')
            : failure === 'translation'
              ? new CliError('策略模板翻译失败：受控拒绝', 'POLICY_TEMPLATE_TRANSLATION_FAILED')
              : new CliError('创建结果未知，先只读核验', 'POLICY_CREATE_RESULT_UNKNOWN');
      if (failure === 'compile' || failure === 'translation') f.prepare.mockRejectedValue(error);
      else f.apply.mockRejectedValue(error);
      // Only the uncertain create code is registered as an unresolved write; the other codes remain other.
      const expected =
        failure === 'unknown'
          ? { exitCode: 6, category: 'result_unknown', outcome: 'unknown' }
          : { exitCode: 1, category: 'other', outcome: 'error' };
      expect(await f.run()).toBe(expected.exitCode);
      expect(f.stdout.join('')).toBe(
        `${JSON.stringify({
          code: error.code,
          message: error.message,
          category: expected.category,
          outcome: expected.outcome,
        })}\n`,
      );
      expect(f.stderr).toEqual([]);
      expect(f.select).not.toHaveBeenCalled();
      expect(f.apply).toHaveBeenCalledTimes(failure === 'compile' || failure === 'translation' ? 0 : 1);
    },
  );

  it.each(['none', 'yes', 'fingerprint', 'name'] as const)(
    'TTY 的 JSON 缺 %s 脚本条件时拒绝且不进入菜单',
    async (missing) => {
      const f = fixture(true);
      const args =
        missing === 'none'
          ? []
          : [
              ...(missing === 'yes' ? [] : ['--yes']),
              ...(missing === 'fingerprint' ? [] : ['--template-fingerprint', 'fingerprint-json']),
              ...(missing === 'name' ? [] : ['--name', '新策略']),
            ];
      expect(await f.run([...args, '--json'])).toBe(1);
      expect(f.stdout.join('')).toBe(
        `${JSON.stringify({
          code: 'POLICY_TEMPLATE_SCRIPT_REQUIRED',
          message: '脚本模式必须提供 --template-fingerprint、--name、全部 --param 和 --yes',
          category: 'other',
          outcome: 'error',
        })}\n`,
      );
      expect(f.stderr).toEqual([]);
      expect(f.select).not.toHaveBeenCalled();
      expect(f.prepare).not.toHaveBeenCalled();
      expect(f.apply).not.toHaveBeenCalled();
    },
  );

  it('非 JSON 脚本保留原译文、名称与成功行', async () => {
    const f = fixture();
    expect(await f.run(f.script)).toBe(0);
    expect(f.stdout.join('')).toBe(
      '最终策略译文：\n最终译文不可进入机器结果\n\n策略名称：新策略\n已添加并启用授权策略\n',
    );
    expect(f.stderr).toEqual([]);
  });
});

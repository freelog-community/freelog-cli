import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPolicyListCommand } from '../../src/commands/policy/list';
import { createPolicySetCommand } from '../../src/commands/policy/set';
import {
  createPolicyTemplateCommand,
  createPolicyTemplateCommandWithBackend,
} from '../../src/commands/policy/template';
import { addSharedOptions } from '../../src/core/cliArgs';
import { CliError } from '../../src/core/errors';
import * as tty from '../../src/core/tty';
import * as policyDomain from '../../src/domain/policy/resourcePolicy';
import { createCollectionPolicyCommand } from '../../src/commands/collection/policy';
import * as collectionPolicy from '../../src/domain/collection/policy';
import * as collectionTarget from '../../src/domain/collection/target';

describe('策略命令的资源选择器', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('policy set 将 --resource 原样传给领域层', async () => {
    const cwd = mkdtempSync(path.join(tmpdir(), 'freelog-policy-command-'));
    const setPolicy = vi.spyOn(policyDomain, 'setPolicy').mockResolvedValue(undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);

    await createPolicySetCommand().parseAsync(
      ['--cwd', cwd, '--resource', 'id:resource_2', '--id', 'policy_2', '--on', '--yes'],
      { from: 'user' },
    );

    expect(setPolicy).toHaveBeenCalledWith({
      cwd,
      file: 'id:resource_2',
      policyId: 'policy_2',
      on: true,
    });
  });

  it('policy list 一次输出全部策略与完整类型链，不进入分页交互', async () => {
    const cwd = mkdtempSync(path.join(tmpdir(), 'freelog-policy-command-'));
    const getPolicyList = vi.spyOn(policyDomain, 'getPolicyList').mockResolvedValue({
      typeHierarchy: ['祖父节点', '父节点', '叶子节点'],
      policies: Array.from({ length: 51 }, (_, index) => ({
        policyId: `policy-${index + 1}`,
        policyName: `策略${index + 1}`,
        status: 1,
      })),
    });
    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((value: unknown) => {
      logs.push(String(value));
    });

    await createPolicyListCommand().parseAsync(['--cwd', cwd, '--resource', 'file:2.json', '--yes'], { from: 'user' });

    expect(getPolicyList).toHaveBeenCalledWith({ cwd, file: 'file:2.json' });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain('资源类型：祖父节点 / 父节点 / 叶子节点');
    expect(logs[0]).toContain('共 51 条授权策略');
    expect(logs[0]).toContain('policy-51');
  });

  it('policy template list 在非交互环境输出 20 个模板和继续提示', async () => {
    const templates = templateList(21);
    vi.spyOn(policyDomain, 'getPolicyTemplateCatalog').mockResolvedValue({
      subject: { kind: 'resource', resourceId: 'r', typeCode: 'RT' },
      templates,
      policyNames: [],
    });
    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((value: unknown) => {
      logs.push(String(value));
    });

    await createPolicyTemplateCommand().parseAsync(['list', '--cwd', process.cwd()], { from: 'user' });

    expect(logs).toHaveLength(2);
    expect(logs[0]).toContain('第 1/2 页，共 21 个授权策略模板');
    expect(logs[0]).toContain('template-20');
    expect(logs[0]).not.toContain('template-21');
    expect(logs[1]).toContain('还有 1 个授权策略模板');
  });

  it('policy template list 的交互列表能翻到下一页且只读取一次模板', async () => {
    const templates = templateList(21);
    const getTemplates = vi.spyOn(policyDomain, 'getPolicyTemplateCatalog').mockResolvedValue({
      subject: { kind: 'resource', resourceId: 'r', typeCode: 'RT' },
      templates,
      policyNames: [],
    });
    vi.spyOn(tty, 'isInteractive').mockReturnValue(true);
    vi.spyOn(tty, 'selectQuestion').mockResolvedValueOnce('__next__').mockResolvedValueOnce('__exit__');
    await createPolicyTemplateCommand().parseAsync(['list', '--cwd', process.cwd()], { from: 'user' });

    expect(getTemplates).toHaveBeenCalledTimes(1);
    expect(tty.selectQuestion).toHaveBeenCalledTimes(2);
  });

  it('第二页可选中模板再取消，过程不编译也不创建策略', async () => {
    const templates = templateList(21);
    const prepare = vi.fn();
    const apply = vi.fn();
    const backend = {
      commandPrefix: 'freelog-cli policy template',
      getCatalog: async () => ({
        subject: { kind: 'resource' as const, resourceId: 'r', typeCode: 'RT' },
        templates,
        policyNames: [],
      }),
      getInfo: async () => ({
        subject: { kind: 'resource' as const, resourceId: 'r', typeCode: 'RT' },
        template: templates[20]!,
        policyNames: [],
      }),
      prepare,
      apply,
    };
    vi.spyOn(tty, 'isInteractive').mockReturnValue(true);
    vi.spyOn(tty, 'selectQuestion')
      .mockResolvedValueOnce('__next__')
      .mockResolvedValueOnce('template-21')
      .mockResolvedValueOnce('__cancel__');
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await createPolicyTemplateCommandWithBackend({ addOptions: addSharedOptions, backend }).parseAsync(
      ['list', '--cwd', process.cwd()],
      { from: 'user' },
    );
    expect(prepare).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
  });

  it('policy template list --json 一次输出完整目录，不按 20 条截断', async () => {
    const templates = templateList(21);
    vi.spyOn(policyDomain, 'getPolicyTemplateCatalog').mockResolvedValue({
      subject: { kind: 'resource', resourceId: 'r', typeCode: 'RT' },
      templates,
      policyNames: [],
    });
    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((value: unknown) => {
      logs.push(String(value));
    });

    await createPolicyTemplateCommand().parseAsync(['list', '--cwd', process.cwd(), '--json'], { from: 'user' });

    expect(logs).toHaveLength(1);
    const result = JSON.parse(logs[0]!) as { schemaVersion: number; templates: Array<{ id: string }> };
    expect(result.schemaVersion).toBe(1);
    expect(result.templates).toHaveLength(21);
    expect(result.templates[20]?.id).toBe('template-21');
  });

  it('没有适用模板时正常说明为空，不进入交互选择', async () => {
    vi.spyOn(policyDomain, 'getPolicyTemplateCatalog').mockResolvedValue({
      subject: { kind: 'resource', resourceId: 'r', typeCode: 'RT' },
      templates: [],
      policyNames: [],
    });
    vi.spyOn(tty, 'isInteractive').mockReturnValue(true);
    const select = vi.spyOn(tty, 'selectQuestion');
    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((value: unknown) => {
      logs.push(String(value));
    });
    await createPolicyTemplateCommand().parseAsync(['list', '--cwd', process.cwd()], { from: 'user' });
    expect(logs[0]).toContain('没有可用授权策略模板');
    expect(select).not.toHaveBeenCalled();
  });

  it('policy template info 输出完整详情及可复制的精确 ID 脚本骨架', async () => {
    const template = templateList(1)[0]!;
    vi.spyOn(policyDomain, 'getPolicyTemplateInfo').mockResolvedValue({
      subject: { kind: 'resource', resourceId: 'r', typeCode: 'RT' },
      template,
      policyNames: [],
    });
    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((value: unknown) => {
      logs.push(String(value));
    });

    await createPolicyTemplateCommand().parseAsync(['info', '--cwd', process.cwd(), 'template-1'], { from: 'user' });

    expect(logs[0]).toContain('freelog-cli policy template apply template-1');
    expect(logs[0]).toContain(template.fingerprint);
  });

  it('同名默认策略先要求改名，不做编译；写入结果未知时 TTY 直接退出', async () => {
    const template = templateList(1)[0]!;
    const prepare = vi.fn(async () => ({
      template,
      values: new Map(),
      policyText: 'FOR PUBLIC',
      translation: '永久授权',
      requiresSettlement: false,
    }));
    const apply = vi.fn(async () => {
      throw new CliError('创建结果未知', 'POLICY_CREATE_RESULT_UNKNOWN');
    });
    const backend = {
      commandPrefix: 'freelog-cli policy template',
      getCatalog: async () => ({
        subject: { kind: 'resource' as const, resourceId: 'r', typeCode: 'RT' },
        templates: [template],
        policyNames: [template.name],
      }),
      getInfo: async () => ({
        subject: { kind: 'resource' as const, resourceId: 'r', typeCode: 'RT' },
        template,
        policyNames: [template.name],
      }),
      prepare,
      apply,
    };
    vi.spyOn(tty, 'isInteractive').mockReturnValue(true);
    vi.spyOn(tty, 'selectQuestion')
      .mockResolvedValueOnce('__preview__')
      .mockResolvedValueOnce('__name__')
      .mockResolvedValueOnce('__preview__');
    vi.spyOn(tty, 'askInput').mockResolvedValueOnce('另一策略');
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(
      createPolicyTemplateCommandWithBackend({ addOptions: addSharedOptions, backend }).parseAsync(
        ['apply', 'template-1', '--cwd', process.cwd(), '--yes'],
        { from: 'user' },
      ),
    ).rejects.toMatchObject({ code: 'POLICY_CREATE_RESULT_UNKNOWN' });
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(tty.selectQuestion).toHaveBeenCalledTimes(3);
  });

  it.each([false, true])('预览并列原说明与平台译文且默认否，明确选择 %s 决定是否写入', async (allow) => {
    const template = { ...templateList(1)[0]!, report: '仅限当前账号签约' };
    const subject = { kind: 'resource' as const, resourceId: 'r', typeCode: 'RT' };
    const apply = vi.fn(async () => undefined);
    vi.spyOn(tty, 'isInteractive').mockReturnValue(true);
    vi.spyOn(tty, 'selectQuestion').mockResolvedValueOnce('__preview__').mockResolvedValueOnce('__cancel__');
    const confirm = vi.spyOn(tty, 'confirmQuestion').mockResolvedValue(allow);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);

    await createPolicyTemplateCommandWithBackend({
      addOptions: addSharedOptions,
      backend: {
        commandPrefix: 'freelog-cli policy template',
        getCatalog: async () => ({ subject, templates: [template], policyNames: [] }),
        getInfo: async () => ({ subject, template, policyNames: [] }),
        prepare: async () => ({
          template,
          values: new Map(),
          policyText: 'FOR SUBJECT',
          translation: '可获得整个集合的授权',
          requiresSettlement: false,
        }),
        apply,
      },
    }).parseAsync(['apply', template.id, '--cwd', process.cwd()], { from: 'user' });

    expect(confirm).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/模板说明.*\n仅限当前账号签约[\s\S]*平台返回的编译译文.*\n可获得整个集合的授权/u),
      false,
    );
    expect(apply).toHaveBeenCalledTimes(allow ? 1 : 0);
    if (allow) expect(apply).toHaveBeenCalledWith(expect.objectContaining({ policyText: 'FOR SUBJECT' }));
  });

  it.each([
    ['prepare', 'POLICY_SETTLEMENT_REQUIRED'],
    ['apply', 'POLICY_SETTLEMENT_REQUIRED'],
    ['prepare', 'POLICY_SETTLEMENT_INVALID'],
    ['apply', 'POLICY_SETTLEMENT_INVALID'],
  ] as const)('TTY在%s遇到%s时终止本次新增，不反复提示编辑', async (phase, code) => {
    const template = templateList(1)[0]!;
    const prepare = vi.fn(async () => ({
      template,
      values: new Map(),
      policyText: 'FOR PUBLIC',
      translation: '公开策略',
      requiresSettlement: true,
    }));
    const apply = vi.fn(async () => undefined);
    const error = new CliError('请先到浏览器设置结算信息', code);
    if (phase === 'prepare') prepare.mockRejectedValue(error);
    else apply.mockRejectedValue(error);
    const backend = {
      commandPrefix: 'freelog-cli policy template',
      getCatalog: async () => ({
        subject: { kind: 'resource' as const, resourceId: 'r', typeCode: 'RT' },
        templates: [template],
        policyNames: [],
      }),
      getInfo: async () => ({
        subject: { kind: 'resource' as const, resourceId: 'r', typeCode: 'RT' },
        template,
        policyNames: [],
      }),
      prepare,
      apply,
    };
    vi.spyOn(tty, 'isInteractive').mockReturnValue(true);
    // 若错误仍退回菜单，第二次选择会安全取消，不制造无限循环来验证失败。
    const select = vi.spyOn(tty, 'selectQuestion').mockResolvedValue('__cancel__').mockResolvedValueOnce('__preview__');
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(
      createPolicyTemplateCommandWithBackend({ addOptions: addSharedOptions, backend }).parseAsync(
        ['apply', template.id, '--cwd', process.cwd(), '--yes'],
        { from: 'user' },
      ),
    ).rejects.toMatchObject({ code });
    expect(select).toHaveBeenCalledOnce();
    expect(prepare).toHaveBeenCalledOnce();
    expect(apply).toHaveBeenCalledTimes(phase === 'apply' ? 1 : 0);
  });

  it('脚本中的无效策略名在编译前被拒绝', async () => {
    const template = templateList(1)[0]!;
    const prepare = vi.fn();
    const backend = {
      commandPrefix: 'freelog-cli policy template',
      getCatalog: async () => ({
        subject: { kind: 'resource' as const, resourceId: 'r', typeCode: 'RT' },
        templates: [template],
        policyNames: [],
      }),
      getInfo: async () => ({
        subject: { kind: 'resource' as const, resourceId: 'r', typeCode: 'RT' },
        template,
        policyNames: [],
      }),
      prepare,
      apply: vi.fn(),
    };
    await expect(
      createPolicyTemplateCommandWithBackend({ addOptions: addSharedOptions, backend }).parseAsync(
        [
          'apply',
          'template-1',
          '--cwd',
          process.cwd(),
          '--template-fingerprint',
          template.fingerprint,
          '--name',
          'x',
          '--yes',
        ],
        { from: 'user' },
      ),
    ).rejects.toMatchObject({ code: 'POLICY_NAME_INVALID' });
    expect(prepare).not.toHaveBeenCalled();
  });
});

function templateList(count: number): policyDomain.PolicyTemplate[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `template-${index + 1}`,
    name: `模板${index + 1}`,
    report: '永久授权',
    compileType: 'normal' as const,
    requiresSettlement: false,
    fields: [],
    fingerprint: `fingerprint-${index + 1}`,
  }));
}

describe('P06 shared template rule guidance in both real subject adapters', () => {
  afterEach(() => vi.restoreAllMocks());
  const template: policyDomain.PolicyTemplate = {
    id: 'rules-template',
    name: '参数策略',
    report: '支付 ${amount} 元，\n等待 ${wait} 小时，从 ${start} 开始，${choice}',
    fingerprint: 'rules-fingerprint',
    compileType: 'normal',
    requiresSettlement: false,
    fields: [
      {
        fieldId: 'amount',
        slot: 1,
        type: 'number',
        defaultValue: 2.5,
        options: [],
        numberRule: { min: 0.01, precision: 2 },
      },
      { fieldId: 'wait', slot: 2, type: 'number', defaultValue: 1, options: [], numberRule: { min: 1, precision: 0 } },
      { fieldId: 'start', slot: 3, type: 'datetime', defaultValue: '2026-10-26 12:30', options: [] },
      {
        fieldId: 'choice',
        slot: 4,
        type: 'select',
        defaultValue: 'a',
        options: [
          { label: '选择A\u001b[31m', value: 'a' },
          { label: '选择B', value: 'b' },
        ],
      },
    ],
  };
  function subjectCommand(kind: 'resource' | 'collection') {
    const subject = { kind, resourceId: 'selected', typeCode: 'TYPE' };
    const selected = { ...template, compileType: kind === 'resource' ? ('normal' as const) : ('collection' as const) };
    if (kind === 'resource') {
      vi.spyOn(policyDomain, 'getPolicyTemplateInfo').mockResolvedValue({
        subject: { ...subject, kind: 'resource' },
        template: selected,
        policyNames: [],
      });
      return { command: createPolicyTemplateCommand(), prefix: [] };
    }
    vi.spyOn(collectionTarget, 'resolveCollectionTarget').mockResolvedValue({
      resourceId: 'selected',
      resourceName: 'alice/selected',
      title: '合集',
      typeCode: 'TYPE',
      info: {},
    });
    vi.spyOn(collectionPolicy, 'getCollectionPolicyTemplateInfo').mockResolvedValue({
      subject: { ...subject, kind: 'collection' },
      template: selected,
      policyNames: [],
    });
    return { command: createCollectionPolicyCommand(), prefix: ['template'] };
  }
  it.each(['resource', 'collection'] as const)(
    '%s human info exposes current rules without guessing units and escapes terminal controls',
    async (kind) => {
      const { command, prefix } = subjectCommand(kind),
        logs: string[] = [];
      vi.spyOn(console, 'log').mockImplementation((value) => {
        logs.push(String(value));
      });
      await command.parseAsync([...prefix, 'info', template.id, '--cwd', process.cwd()], { from: 'user' });
      expect(logs).toHaveLength(1);
      expect(logs[0]).toContain('最小值：0.01');
      expect(logs[0]).toContain('至多 2 位小数');
      expect(logs[0]).toContain('最小值：1');
      expect(logs[0]).toContain('整数');
      expect(logs[0]).toContain('YYYY-MM-DD HH:mm');
      expect(logs[0]).toContain('选择A\\u001b[31m(a)');
      expect(logs[0]).not.toContain('\u001b');
      expect(logs[0]).toContain('元');
      expect(logs[0]).toContain('小时');
      expect(logs[0]).toContain('元，\n等待');
    },
  );
  it.each(['resource', 'collection'] as const)(
    '%s edit prompts repeat the matching rules and preserve actual select values',
    async (kind) => {
      const { command, prefix } = subjectCommand(kind);
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.spyOn(tty, 'isInteractive').mockReturnValue(true);
      const select = vi
        .spyOn(tty, 'selectQuestion')
        .mockResolvedValueOnce('1')
        .mockResolvedValueOnce('2')
        .mockResolvedValueOnce('3')
        .mockResolvedValueOnce('4')
        .mockResolvedValueOnce('b')
        .mockResolvedValueOnce('__cancel__');
      const ask = vi
        .spyOn(tty, 'askInput')
        .mockResolvedValueOnce('3.25')
        .mockResolvedValueOnce('2')
        .mockResolvedValueOnce('2026-10-27 12:30');
      await command.parseAsync([...prefix, 'apply', template.id, '--cwd', process.cwd()], { from: 'user' });
      expect(ask.mock.calls[0]?.[0]).toContain('最小值：0.01');
      expect(ask.mock.calls[0]?.[0]).toContain('至多 2 位小数');
      expect(ask.mock.calls[1]?.[0]).toContain('整数');
      expect(ask.mock.calls[2]?.[0]).toContain('YYYY-MM-DD HH:mm');
      expect(select.mock.calls[4]?.[1]).toEqual([
        { name: '选择A\\u001b[31m (a)', value: 'a' },
        { name: '选择B (b)', value: 'b' },
      ]);
    },
  );
  it.each(['resource', 'collection'] as const)(
    '%s JSON descriptor retains its existing typed protocol',
    async (kind) => {
      const { command, prefix } = subjectCommand(kind),
        logs: string[] = [];
      vi.spyOn(console, 'log').mockImplementation((value) => {
        logs.push(String(value));
      });
      await command.parseAsync([...prefix, 'info', template.id, '--json', '--cwd', process.cwd()], { from: 'user' });
      const value = JSON.parse(logs[0]!);
      expect(value.schemaVersion).toBe(1);
      expect(value.subject.kind).toBe(kind);
      expect(value.templates[0].parameters[0].numberRule).toEqual({ min: 0.01, precision: 2 });
      expect(value.templates[0].parameters[3].options[0]).toEqual({ label: '选择A\u001b[31m', value: 'a' });
    },
  );
});

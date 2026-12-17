import { afterEach, describe, it, expect, vi } from 'vitest';
import { createExhibitCommand, editExhibitTemplateParams } from '../../src/commands/exhibit';
import { createMarketCommand } from '../../src/commands/market';
import { createNodeCommand } from '../../src/commands/node';
import * as policy from '../../src/domain/exhibit/policy';
import * as market from '../../src/domain/market/service';
import { normalizePolicyTemplate } from '../../src/domain/policy/template';
import { headlessPrompts } from '../../src/core/headlessInteraction';
import { terminalPrompts } from '../../src/adapters/terminalInteraction';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loginAccount } from '../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../src/domain/env';
import { moduleTestProgram, moduleTestRuntime } from '../helpers/auth-module';
import type { ExhibitApis } from '../../src/domain/exhibit/access';
vi.mock('../../src/adapters/terminalInteraction', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/adapters/terminalInteraction')>();
  return { ...actual, terminalPrompts: { ...actual.terminalPrompts } };
});

afterEach(() => vi.restoreAllMocks());
describe('节点展品命令边界与交互', () => {
  it.each([
    { args: ['add', 'source', '--json'], code: 'NODE_REQUIRED' },
    { args: ['add', 'source', '--node', '12', '--json'], code: 'EXHIBIT_NAME_REQUIRED' },
    { args: ['list', '--json'], code: 'NODE_REQUIRED' },
  ])('JSON缺参不能进入终端提问：$code', async ({ args, code }) => {
    vi.spyOn(terminalPrompts, 'isInteractive').mockReturnValue(true);
    const select = vi.spyOn(terminalPrompts, 'selectQuestion').mockRejectedValue(new Error('MUST_NOT_PROMPT'));
    const ask = vi.spyOn(terminalPrompts, 'askInput').mockRejectedValue(new Error('MUST_NOT_PROMPT'));
    const runtime = vi.fn(() => {
      throw new Error('MUST_NOT_AUTHENTICATE');
    });
    const program = args[0] === 'add' ? moduleTestProgram(runtime, vi.fn()) : createExhibitCommand();
    await expect(
      program.parseAsync(args[0] === 'add' ? ['exhibit', ...args] : args, { from: 'user' }),
    ).rejects.toMatchObject({ code });
    expect(runtime).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
  });
  it('JSON带齐参数仍禁用策略选择与写确认提问，预览日志只写stderr', async () => {
    vi.spyOn(terminalPrompts, 'isInteractive').mockReturnValue(true);
    const select = vi.spyOn(terminalPrompts, 'selectQuestion');
    const selectMany = vi.spyOn(terminalPrompts, 'selectMany');
    const out = vi.spyOn(console, 'log').mockImplementation(() => {}),
      err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ask = vi.spyOn(terminalPrompts, 'askInput');
    const confirm = vi.spyOn(terminalPrompts, 'confirmWrite');
    const homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-module-command-json-'));
    applyCliEnv({ flag: 'test' });
    try {
      await loginAccount({
        cwd: homeDir,
        homeDir,
        loginName: 'synthetic',
        password: 'synthetic',
        loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'synthetic', token: 'synthetic' } }),
      });
      const ok = (data: unknown) => ({ ret: 0, errCode: 0, data });
      const post = vi.fn(async () => ok({ presentableId: 'exhibit' }));
      const apis: ExhibitApis = {
        nodeDetails: async () => ok({ nodeId: 12, ownerUserId: 7, status: 1, nodeName: 'node', nodeTitle: 'Node' }),
        resourceInfo: async () =>
          ok({
            resourceId: 'source',
            resourceName: 'author/source',
            resourceTitle: 'Source',
            subjectType: 1,
            resourceTypeCode: 'RT006',
            latestVersion: '1.0.0',
            status: 1,
            baseUpcastResources: [],
            policies: [{ policyId: 'policy', policyName: 'Free', policyText: 'FOR PUBLIC', status: 1 }],
          }),
        resourceVersions: async () => ok([{ resourceId: 'source', version: '1.0.0' }]),
        presentableList: async () => ok([]),
        presentableDetails: async () => ok(null),
        typeInfo: async () => ok({ presentableConfig: { versionShowMode: 0 } }),
        createPresentable: post,
      };
      const runtime = moduleTestRuntime({
        cwd: homeDir,
        homeDir,
        yes: true,
        apis,
        prompts: headlessPrompts,
        reporter: {
          log: (message) => console.error(message),
          warn: (message) => console.error(message),
          error: (message) => console.error(message),
        },
      });
      expect(runtime.prompts.isInteractive()).toBe(false);
      await expect(runtime.prompts.selectQuestion('choose', [])).rejects.toMatchObject({ code: 'TTY_REQUIRED' });
      await expect(runtime.prompts.confirmWrite('preview', false)).rejects.toMatchObject({ code: 'FORM_NEED_YES' });
      runtime.reporter.log('translation preview');
      await moduleTestProgram(
        () => runtime,
        (value) => console.log(JSON.stringify(value, null, 2)),
      ).parseAsync(
        [
          'exhibit',
          'add',
          'source',
          '--node',
          '12',
          '--name',
          'game',
          '--version',
          '1.0.0',
          '--sign-policy',
          'source=policy',
          '--yes',
          '--json',
        ],
        { from: 'user' },
      );
      expect(post).toHaveBeenCalledTimes(1);
      expect(select).not.toHaveBeenCalled();
      expect(selectMany).not.toHaveBeenCalled();
      expect(ask).not.toHaveBeenCalled();
      expect(confirm).not.toHaveBeenCalled();
      expect(err).toHaveBeenCalledExactlyOnceWith('translation preview');
      expect(out).toHaveBeenCalledTimes(1);
      expect(JSON.parse(out.mock.calls[0]![0])).toEqual({
        exhibitId: 'exhibit',
        reused: false,
        nodeId: 12,
        resourceId: 'source',
        version: '1.0.0',
        paymentPerformed: false,
      });
    } finally {
      resetEnvForTests();
      rmSync(homeDir, { recursive: true, force: true });
    }
  });
  it('直接apply要求fingerprint并传递到领域，不隐含接受当前模板', async () => {
    const write = vi
      .spyOn(policy, 'applyExhibitTemplate')
      .mockResolvedValue({ exhibitId: 'exhibit', policyId: 'policy', policyName: 'Policy', status: 1 });
    const command = createExhibitCommand();
    const apply = command.commands
      .find((c) => c.name() === 'policy')!
      .commands.find((c) => c.name() === 'template')!
      .commands.find((c) => c.name() === 'apply')!;
    apply.exitOverride().configureOutput({ writeErr: () => {} });
    await expect(
      command.parseAsync(['policy', 'template', 'apply', 'exhibit', 'template', '--name', 'Policy', '--yes'], {
        from: 'user',
      }),
    ).rejects.toMatchObject({ code: 'commander.missingMandatoryOptionValue' });
    expect(write).not.toHaveBeenCalled();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await createExhibitCommand().parseAsync(
      [
        'policy',
        'template',
        'apply',
        'exhibit',
        'template',
        '--name',
        'Policy',
        '--fingerprint',
        'a'.repeat(64),
        '--yes',
        '--json',
      ],
      { from: 'user' },
    );
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ expectedFingerprint: 'a'.repeat(64) }));
    expect(log).toHaveBeenCalledTimes(1);
  });
  it.each([createNodeCommand, createMarketCommand, createExhibitCommand])(
    '新业务显式拒绝作者身份选择器',
    async (factory) => {
      const command = factory();
      await expect(
        command.parseAsync(
          [
            '--resource',
            'file:1.json',
            factory === createExhibitCommand ? 'show' : factory === createMarketCommand ? 'show' : 'list',
            ...(factory === createNodeCommand ? [] : ['source']),
          ],
          { from: 'user' },
        ),
      ).rejects.toMatchObject({ code: 'NODE_RESOURCE_SELECTOR_UNSUPPORTED' });
    },
  );
  it('市场JSON只输出当前页，TTY也不询问签约或获取下一页', async () => {
    vi.spyOn(terminalPrompts, 'isInteractive').mockReturnValue(true);
    const select = vi.spyOn(terminalPrompts, 'selectQuestion');
    const read = vi
      .spyOn(market, 'searchMarket')
      .mockResolvedValue({ page: 1, pageSize: 50, total: 0, hasPrevious: false, hasNext: false, data: [] });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await createMarketCommand().parseAsync(['search', 'game', '--json'], { from: 'user' });
    expect(read).toHaveBeenCalledTimes(1);
    expect(select).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.parse(log.mock.calls[0]![0])).toMatchObject({ data: [], page: 1 });
  });
  it('生产市场交互中选中资源后给出展品签入命令', async () => {
    const resource = {
      resourceId: '6af00a000000000000000001',
      resourceName: 'author/game',
      resourceTitle: 'Game',
      subjectType: 1 as const,
      resourceTypeCode: 'RT005001',
      latestVersion: '1.0.0',
      status: 1,
    };
    vi.spyOn(market, 'searchMarket').mockResolvedValue({
      page: 1,
      pageSize: 50,
      total: 1,
      hasPrevious: false,
      hasNext: false,
      data: [resource],
    });
    vi.spyOn(terminalPrompts, 'isInteractive').mockReturnValue(true);
    vi.spyOn(terminalPrompts, 'selectQuestion').mockResolvedValue(resource.resourceId);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    applyCliEnv({ flag: 'prod' });
    try {
      await createMarketCommand().parseAsync(['search', 'game'], { from: 'user' });
      expect(error).toHaveBeenCalledExactlyOnceWith(
        `签约到节点请另行执行：freelog-cli exhibit add ${resource.resourceId}`,
      );
    } finally {
      resetEnvForTests();
    }
  });
  it('展品template list JSON为完整上下文目录，没有选择或写入', async () => {
    const read = vi
      .spyOn(policy, 'exhibitTemplateCatalog')
      .mockResolvedValue({ exhibitId: 'exhibit', templates: [{ id: 'template' }] });
    const select = vi.spyOn(terminalPrompts, 'selectQuestion');
    const write = vi.spyOn(policy, 'applyExhibitTemplate');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await createExhibitCommand().parseAsync(['policy', 'template', 'list', 'exhibit', '--json'], { from: 'user' });
    expect(read).toHaveBeenCalledTimes(1);
    expect(write).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
    expect(JSON.parse(log.mock.calls[0]![0])).toMatchObject({ templates: [{ id: 'template' }] });
  });
  it('无可用默认值的参数仍可编辑，错误值可更正后提交', async () => {
    const template = normalizePolicyTemplate({
      _id: 'template',
      title: 'Number',
      compileType: 'normal',
      policyReport: '价格 ${price}',
      policyReportUiTemplate: [{ id: 'price', uiSectionType: 'number', uiSectionDefaultValue: 0 }],
    });
    const choices = ['submit', '1', 'submit', '1', 'submit'],
      inputs = ['bad', '2'];
    const report = vi.fn();
    const result = await editExhibitTemplateParams(
      template,
      {
        ...headlessPrompts,
        isInteractive: () => true,
        selectQuestion: async () => choices.shift()!,
        askInput: async () => inputs.shift()!,
      },
      report,
    );
    expect(result).toEqual([{ slot: 1, value: '2' }]);
    expect(report).toHaveBeenCalledWith(expect.stringContaining('必须填写'));
    expect(report).toHaveBeenCalledWith(expect.stringContaining('十进制'));
  });
});

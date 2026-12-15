import { Command } from 'commander';
import { terminalPrompts } from '../../adapters/terminalInteraction';
import { readSharedOptions } from '../../core/cliArgs';
import { CliError } from '../../core/errors';
import { PAGE_OPTION_DESCRIPTION, pageNumber } from '../../core/pagination';
import { listExhibits, readExhibit } from '../../domain/exhibit/access';
import { updateExhibitInfo } from '../../domain/exhibit/info';
import { recoverExhibit, setExhibitPolicy, shelfExhibit } from '../../domain/exhibit/manage';
import { applyExhibitTemplate, exhibitTemplateCatalog, exhibitTemplates } from '../../domain/exhibit/policy';
import { readExhibitProperties, setExhibitProperties } from '../../domain/exhibit/properties';
import { setExhibitAutoUpdate, setExhibitVersion } from '../../domain/exhibit/version';
import {
  defaultTemplateValues,
  parseTemplateParam,
  renderTemplateReport,
  resolveTemplateValues,
  type PolicyTemplate,
  type TemplateParamInput,
} from '../../domain/policy/template';
import { policyTemplatePage } from '../../domain/policy/templateCatalog';
import type { PromptPort } from '../../ports/interaction';
import { chooseNode, nodeContext, nodeOptions, output } from '../node';
import { withCommandExecution } from '../shared/execution';
import { readTemplateParameter, templateInputs } from '../shared/policyTemplateParameters';
import { createExhibitCollectionCommand } from './collection';
const collect = (value: string, previous: string[] = []) => [...previous, value];
/** Allow missing defaults and invalid intermediate edits, validating the complete parameter set at submission. */
export async function editExhibitTemplateParams(
  template: PolicyTemplate,
  prompts: PromptPort = terminalPrompts,
  report: (value: string) => void = console.error,
): Promise<TemplateParamInput[]> {
  const values = defaultTemplateValues(template);
  for (;;) {
    report(renderTemplateReport(template, values));
    const selected = await prompts.selectQuestion(
      '选择修改参数，或提交当前参数',
      [
        ...template.fields.map((field) => ({ name: `[${field.slot}] ${field.type}`, value: String(field.slot) })),
        { name: '提交', value: 'submit' },
        { name: '取消', value: 'cancel' },
      ],
      'stderr',
    );
    if (selected === 'cancel') throw new CliError('已取消策略添加', 'CANCELLED');
    if (selected === 'submit') {
      const params = templateInputs(values);
      try {
        resolveTemplateValues(template, params, false);
        return params;
      } catch (error) {
        if (!(error instanceof CliError)) throw error;
        report(error.message);
        continue;
      }
    }
    const field = template.fields.find((f) => String(f.slot) === selected);
    if (!field) throw new CliError('无效参数编号', 'POLICY_TEMPLATE_PARAM_FORMAT');
    const value = await readTemplateParameter(field, prompts, {
      message: field.type === 'select' ? `参数[${field.slot}]` : `参数[${field.slot}] ${field.type}`,
      optionLabel: (option) => option.label,
      selectionValue: 'input',
      channel: 'stderr',
    });
    values.set(field.slot, value);
  }
}
async function chooseTemplate(command: Command, exhibitId: string): Promise<void> {
  if (readSharedOptions(command).json) {
    output(await exhibitTemplateCatalog({ ...nodeContext(command), exhibitId }));
    return;
  }
  const { templates } = await exhibitTemplates({ ...nodeContext(command), exhibitId });
  if (!terminalPrompts.isInteractive()) {
    output({
      exhibitId,
      templates: templates.map((t) => ({
        templateId: t.id,
        fingerprint: t.fingerprint,
        name: t.name,
        report: renderTemplateReport(t, defaultTemplateValues(t)),
      })),
    });
    return;
  }
  let page = 0;
  for (;;) {
    const current = policyTemplatePage(templates, page + 1, 50);
    const selected = await terminalPrompts.selectQuestion(
      `策略模板 第${page + 1}页`,
      [
        ...current.items.map((t) => ({ name: t.name, value: t.id })),
        ...(page > 0 ? [{ name: '上一页', value: 'previous' }] : []),
        ...((page + 1) * 50 < templates.length ? [{ name: '下一页', value: 'next' }] : []),
        { name: '取消', value: 'cancel' },
      ],
      'stderr',
    );
    if (selected === 'previous' && page > 0) {
      page--;
      continue;
    }
    if (selected === 'next' && (page + 1) * 50 < templates.length) {
      page++;
      continue;
    }
    if (selected === 'cancel') return;
    const template = templates.find((t) => t.id === selected);
    if (!template) throw new CliError('未选择模板', 'EXHIBIT_TEMPLATE_NOT_FOUND');
    const params = await editExhibitTemplateParams(template),
      name = await terminalPrompts.askInput('策略名称（2至20字）', 'stderr');
    output(
      await applyExhibitTemplate({
        ...nodeContext(command),
        exhibitId,
        templateId: template.id,
        name,
        params,
        interactive: true,
        expectedFingerprint: template.fingerprint,
      }),
    );
    return;
  }
}
async function onlineWithGuide(command: Command, exhibitId: string) {
  const context = nodeContext(command),
    exhibit = await readExhibit({ ...context, exhibitId });
  if (
    !exhibit.policies.some((p) => p.status === 1) &&
    terminalPrompts.isInteractive() &&
    !readSharedOptions(command).json
  ) {
    if (!exhibit.policies.length) await chooseTemplate(command, exhibitId);
    else {
      const choice = await terminalPrompts.selectQuestion(
        '上架需要启用策略，请选择',
        [
          ...exhibit.policies.map((p) => ({ name: p.policyName, value: p.policyId })),
          { name: '取消', value: 'cancel' },
        ],
        'stderr',
      );
      if (choice === 'cancel') throw new CliError('已取消上架', 'CANCELLED');
      await setExhibitPolicy({ ...context, exhibitId, policyId: choice, status: 1 });
    }
  }
  return shelfExhibit({ ...context, exhibitId, onlineStatus: 1 });
}
/** Wire independent exhibit phases so creation, consumer policies and shelf changes remain separately resumable. */
export function createExhibitCommand(): Command {
  const root = nodeOptions(new Command('exhibit')).description('签约到节点、管理展品；主题激活同node theme use');
  root.addCommand(createExhibitCollectionCommand());
  nodeOptions(root.command('update <exhibitId>'))
    .description('修改非主题展品的显式资料；不修改来源，不裁剪封面')
    .option('--title <text>', '标题，非空且最多100字符')
    .option('--intro <text>', '简介，最多200字符；空串清空')
    .option('--tag <text>', '完整标签列表，可重复传入；最多20项', collect)
    .option('--clear-tags', '明确清空标签，与 --tag 互斥')
    .option('--cover <path>', '明确的本地JPEG/PNG/GIF封面，最多5MiB；不裁剪')
    .action(async function (
      this: Command,
      exhibitId: string,
      options: { title?: string; intro?: string; tag?: string[]; clearTags?: boolean; cover?: string },
    ) {
      output(
        await updateExhibitInfo({
          ...nodeContext(this),
          exhibitId,
          title: options.title,
          intro: options.intro,
          tags: options.tag,
          clearTags: options.clearTags,
          cover: options.cover,
        }),
      );
    });
  const properties = nodeOptions(root.command('properties')).description('来源只读属性、可选覆盖及展品自定义信息');
  nodeOptions(properties.command('show <exhibitId>'))
    .description('查询来源、覆盖和有效值；intent可保存成完整的编辑JSON')
    .action(async function (this: Command, exhibitId: string) {
      output(await readExhibitProperties({ ...nodeContext(this), exhibitId }));
    });
  nodeOptions(properties.command('set <exhibitId>'))
    .description('按完整JSON保存来源可写覆盖与自定义信息；不修改来源定义')
    .requiredOption('--file <path>', 'UTF-8 JSON文件，options/custom两组均必填；空数组显式清空可写组')
    .action(async function (this: Command, exhibitId: string, options: { file: string }) {
      output(await setExhibitProperties({ ...nodeContext(this), exhibitId, file: options.file }));
    });
  const version = nodeOptions(root.command('version')).description('管理已有普通资源展品的展示版本及自动更新');
  nodeOptions(version.command('set'))
    .argument('<exhibitId>')
    .option('--version <version>', '精确已发行版本；TTY可省略后选择')
    .action(async function (this: Command, exhibitId: string, options: { version?: string }) {
      output(await setExhibitVersion({ ...nodeContext(this), exhibitId, version: options.version }));
    });
  nodeOptions(version.command('auto'))
    .argument('<exhibitId>')
    .option('--on', '开启自动更新')
    .option('--off', '关闭自动更新')
    .action(async function (this: Command, exhibitId: string, options: { on?: boolean; off?: boolean }) {
      if (Boolean(options.on) === Boolean(options.off))
        throw new CliError('--on 与 --off 必须且只能指定一个', 'EXHIBIT_AUTO_UPDATE_REQUIRED');
      output(await setExhibitAutoUpdate({ ...nodeContext(this), exhibitId, autoUpdateStatus: options.on ? 1 : 0 }));
    });
  nodeOptions(root.command('list'))
    .option('--node <id>')
    .option('--page <n>', PAGE_OPTION_DESCRIPTION, '1')
    .option('--status <status>', 'all/online/offline', 'all')
    .action(async function (
      this: Command,
      options: { node?: string; page: string; status: 'all' | 'online' | 'offline' },
    ) {
      let page = pageNumber(options.page);
      const node = await chooseNode(this, options.node);
      for (;;) {
        const data = await listExhibits({ ...nodeContext(this), node, page, status: options.status });
        output(data);
        if (readSharedOptions(this).json || !terminalPrompts.isInteractive()) return;
        const selected = await terminalPrompts.selectQuestion(
          '展品列表',
          [
            ...(data.hasPrevious ? [{ name: '上一页', value: 'previous' }] : []),
            ...(data.hasNext ? [{ name: '下一页', value: 'next' }] : []),
            { name: '结束', value: 'end' },
          ],
          'stderr',
        );
        if (selected === 'previous' && data.hasPrevious) page--;
        else if (selected === 'next' && data.hasNext) page++;
        else return;
      }
    });
  nodeOptions(root.command('show'))
    .argument('<exhibitId>')
    .action(async function (this: Command, exhibitId: string) {
      output(await readExhibit({ ...nodeContext(this), exhibitId }));
    });
  nodeOptions(root.command('online'))
    .argument('<exhibitId>')
    .action(async function (this: Command, exhibitId: string) {
      output(await onlineWithGuide(this, exhibitId));
    });
  nodeOptions(root.command('offline'))
    .argument('<exhibitId>')
    .action(async function (this: Command, exhibitId: string) {
      output(await shelfExhibit({ ...nodeContext(this), exhibitId, onlineStatus: 0 }));
    });
  nodeOptions(root.command('recover'))
    .argument('[operationId]')
    .option('--apply', '仅清理精确确认的操作记录')
    .action(async function (this: Command, operationId: string | undefined, options: { apply?: boolean }) {
      const result = await recoverExhibit({ ...nodeContext(this), operationId, apply: options.apply });
      output(result);
      if ('businessResult' in result && ['partial', 'failed'].includes(result.businessResult?.status ?? ''))
        process.exitCode = 1;
    });
  const policy = nodeOptions(root.command('policy')).description('展品面向消费者的策略');
  nodeOptions(policy.command('list'))
    .argument('<exhibitId>')
    .action(async function (this: Command, exhibitId: string) {
      const exhibit = await readExhibit({ ...nodeContext(this), exhibitId });
      output({ exhibitId, policies: exhibit.policies });
    });
  nodeOptions(policy.command('set'))
    .argument('<exhibitId>')
    .requiredOption('--policy-id <id>')
    .option('--on')
    .option('--off')
    .action(async function (
      this: Command,
      exhibitId: string,
      options: { policyId: string; on?: boolean; off?: boolean },
    ) {
      if (Boolean(options.on) === Boolean(options.off))
        throw new CliError('必须且只能提供 --on 或 --off', 'EXHIBIT_POLICY_STATUS_REQUIRED');
      output(
        await setExhibitPolicy({
          ...nodeContext(this),
          exhibitId,
          policyId: options.policyId,
          status: options.on ? 1 : 0,
        }),
      );
    });
  const template = nodeOptions(policy.command('template'));
  nodeOptions(template.command('list'))
    .argument('<exhibitId>')
    .action(async function (this: Command, exhibitId: string) {
      await chooseTemplate(this, exhibitId);
    });
  nodeOptions(template.command('apply'))
    .argument('<exhibitId>')
    .argument('<templateId>')
    .requiredOption('--name <name>')
    .requiredOption('--fingerprint <fingerprint>', '目录返回的模板参数指纹')
    .option('--param <slot=value>', '完整参数编号和值', collect, [])
    .action(async function (
      this: Command,
      exhibitId: string,
      templateId: string,
      options: { name: string; param: string[]; fingerprint: string },
    ) {
      output(
        await applyExhibitTemplate({
          ...nodeContext(this),
          exhibitId,
          templateId,
          name: options.name,
          params: options.param.map(parseTemplateParam),
          expectedFingerprint: options.fingerprint,
        }),
      );
    });
  return withCommandExecution(
    root,
    {
      scope: 'account',
      selector: 'reject',
      query: 'never',
      pending: 'block',
      selection: 'none',
      earlyExit: true,
      resourceRejection: { code: 'NODE_RESOURCE_SELECTOR_UNSUPPORTED', message: '节点与展品命令不接受 --resource' },
    },
    {
      list: { pending: 'allow' },
      show: { pending: 'allow' },
      properties: { children: { show: { query: 'always', pending: 'allow' } } },
      recover: { pending: 'allow' },
      policy: { children: { list: { pending: 'allow' }, template: { children: { list: { pending: 'allow' } } } } },
    },
  );
}

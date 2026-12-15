import { AuthCommandError as CliError } from '../../module/error.js';
import type { NodeSigningInput } from './types.js';
import { listNodes, nodeId } from './queries.js';
import { AuthCliError } from '../../errors.js';
import type { AuthPrompts } from '../../ui/prompts.js';
import type { ResourcePolicy } from '../../types.js';
import {
  assertPresentableNameAvailable,
  buildFormDefaults,
  resolvePolicyIds,
  validateExhibitFields,
  validateExhibitTitle,
} from './form.js';
import type { ResourceToNodeContext } from './load.js';
import type { HttpClient } from '../../http/client.js';

export interface CollectedResourceToNodeForm {
  presentableTitle: string;
  presentableName: string;
  policyIds: string[];
}

/** 确认摘要：`id(名称)`；名称为空时只写 id。 */
export function formatIdWithName(id: string | number, name: string): string {
  const label = name.trim();
  return label ? `${id}(${label})` : String(id);
}

export interface CollectFormInput {
  http?: HttpClient;
  lookupName?: (name: string) => Promise<unknown | null>;
  ctx: ResourceToNodeContext;
  prompts: AuthPrompts;
  presentableTitle?: string;
  /**
   * 显式值直接使用；未提供时交互补齐。
   * `yes`：可省略；省略则用资源短名默认，且不再提问。
   */
  presentableName?: string;
  policyIds?: readonly string[];
  yes?: boolean;
}

async function promptTitle(prompts: AuthPrompts, defaultTitle: string, providedTitle?: string): Promise<string> {
  const titleRaw = providedTitle ?? (await prompts.inputText('展品标题', defaultTitle));
  return validateExhibitTitle(titleRaw);
}

/** 始终提问；传入值（或资源默认）只作为 default，用户可改。 */
async function promptNameOnce(prompts: AuthPrompts, defaultName: string): Promise<string> {
  const nameRaw = await prompts.inputText('展品授权标识', defaultName);
  return validateExhibitFields('ok', nameRaw).presentableName;
}

/**
 * 冲突则询问是否重填授权标识，循环直至可用或用户取消。
 * 查重未核实（EXHIBIT_NAME_QUERY_INVALID 等）一律上抛，不循环。
 */
export async function resolveAvailablePresentableName(input: {
  http?: HttpClient;
  lookupName?: (name: string) => Promise<unknown | null>;
  nodeId: number;
  prompts: AuthPrompts;
  initialName: string;
  /** true：冲突直接抛出，不询问重填。 */
  noRetry?: boolean;
}): Promise<string> {
  let presentableName = input.initialName;

  for (;;) {
    try {
      await assertPresentableNameAvailable(input.http, input.nodeId, presentableName, input.lookupName);
      return presentableName;
    } catch (error) {
      if (!(error instanceof AuthCliError) || error.code !== 'EXHIBIT_NAME_CONFLICT') {
        throw error;
      }
      if (input.noRetry) {
        throw error;
      }
      const retry = await input.prompts.confirmAction(`授权标识「${presentableName}」已被占用，是否重新输入？`, true);
      if (!retry) {
        throw new AuthCliError('用户取消重填授权标识', 'CANCELLED');
      }
      presentableName = await promptNameOnce(input.prompts, presentableName);
    }
  }
}

async function collectNonInteractiveForm(input: CollectFormInput): Promise<CollectedResourceToNodeForm> {
  const defaults = buildFormDefaults(input.ctx.resource);
  if (!input.policyIds?.length) {
    throw new AuthCliError('非交互须提供至少一条策略', 'POLICY_REQUIRED');
  }
  const presentableTitle = await promptTitle(
    input.prompts,
    defaults.exhibitTitle,
    input.presentableTitle ?? defaults.exhibitTitle,
  );
  if (input.presentableName !== undefined && !input.presentableName.trim())
    throw new AuthCliError('展品授权标识须 1 至 60 字', 'EXHIBIT_NAME_INVALID');
  const nameRaw = input.presentableName === undefined ? defaults.exhibitName : input.presentableName;
  const presentableName = validateExhibitFields('ok', nameRaw).presentableName;
  await resolveAvailablePresentableName({
    http: input.http,
    lookupName: input.lookupName,
    nodeId: input.ctx.nodeId,
    prompts: input.prompts,
    initialName: presentableName,
    noRetry: true,
  });
  const policyIds = resolvePolicyIds(
    input.ctx.enabledPolicies.map((p) => p.policyId),
    input.policyIds,
  );
  return { presentableTitle, presentableName, policyIds };
}

async function promptPolicies(
  prompts: AuthPrompts,
  enabled: ResourcePolicy[],
  provided?: readonly string[],
): Promise<string[]> {
  if (provided?.length) {
    return resolvePolicyIds(
      enabled.map((p) => p.policyId),
      provided,
    );
  }
  const selected = await prompts.selectMany(
    '选择要签约的策略（空格勾选，回车确认）',
    enabled.map((p) => ({ name: `${p.policyName} (${p.policyId})`, value: p.policyId })),
  );
  return resolvePolicyIds(
    enabled.map((p) => p.policyId),
    selected,
  );
}

export async function collectResourceToNodeForm(input: CollectFormInput): Promise<CollectedResourceToNodeForm> {
  if (input.yes) {
    return collectNonInteractiveForm(input);
  }

  const defaults = buildFormDefaults(input.ctx.resource);
  const presentableTitle = await promptTitle(input.prompts, defaults.exhibitTitle, input.presentableTitle);
  if (input.presentableName !== undefined && !input.presentableName.trim())
    throw new AuthCliError('展品授权标识须 1 至 60 字', 'EXHIBIT_NAME_INVALID');
  const nameDefault = input.presentableName ?? defaults.exhibitName;
  const initialName =
    input.presentableName === undefined
      ? await promptNameOnce(input.prompts, nameDefault)
      : validateExhibitFields(presentableTitle, input.presentableName).presentableName;
  const presentableName = await resolveAvailablePresentableName({
    http: input.http,
    lookupName: input.lookupName,
    nodeId: input.ctx.nodeId,
    prompts: input.prompts,
    initialName,
  });
  const policyIds = await promptPolicies(input.prompts, input.ctx.enabledPolicies, input.policyIds);

  const policyLabel = new Map(input.ctx.enabledPolicies.map((p) => [p.policyId, p.policyName] as const));
  const policyTerms = new Map(input.ctx.enabledPolicies.map((p) => [p.policyId, p.policyText] as const));
  const sourceLabel = input.ctx.resource.subjectType === 4 ? '资源合集' : '普通资源';
  const summary = [
    `节点: ${formatIdWithName(input.ctx.nodeId, input.ctx.nodeLabel)}`,
    `${sourceLabel}: ${formatIdWithName(input.ctx.resource.resourceId, input.ctx.resource.resourceTitle)}`,
    `来源版本: ${input.ctx.version}`,
    `展品标题: ${presentableTitle}`,
    `展品授权标识: ${presentableName}`,
    `策略: ${policyIds.map((id) => formatIdWithName(id, policyLabel.get(id) ?? '')).join(', ')}`,
    ...policyIds.map((id) => `条款 ${id}: ${policyTerms.get(id) ?? ''}`),
    `autoUpdateStatus: ${input.ctx.autoUpdateStatus}`,
  ].join('\n');

  const ok = await input.prompts.confirmAction(`确认提交签约到节点？\n${summary}`, false);
  if (!ok) {
    throw new AuthCliError('用户取消提交', 'CANCELLED');
  }

  return { presentableTitle, presentableName, policyIds };
}

/** 节点选择是签入业务第一步，支持明确参数和平台返回的节点分页。 */
export async function chooseNode(input: NodeSigningInput, value?: string | number): Promise<number> {
  const runtime = input.runtime;
  if (value !== undefined) return nodeId(value);
  if (!runtime.prompts.isInteractive())
    throw new CliError('请明确提供 --node <id>', 'NODE_REQUIRED', { category: 'input' });
  let page = 1;
  for (;;) {
    const rows = await listNodes({ ...input, page });
    const selected = await runtime.prompts.selectQuestion(
      '选择节点',
      [
        ...rows.data.map((node) => ({ name: `${node.nodeTitle} (${node.nodeId})`, value: String(node.nodeId) })),
        ...(rows.hasPrevious ? [{ name: '上一页', value: 'previous' }] : []),
        ...(rows.hasNext ? [{ name: '下一页', value: 'next' }] : []),
        { name: '取消', value: 'cancel' },
      ],
      'stderr',
    );
    if (selected === 'cancel') throw new CliError('已取消选择节点', 'CANCELLED', { category: 'cancelled' });
    if (selected === 'previous' && rows.hasPrevious) {
      page--;
      continue;
    }
    if (selected === 'next' && rows.hasNext) {
      page++;
      continue;
    }
    if (rows.data.some((node) => String(node.nodeId) === selected)) return nodeId(selected);
    throw new CliError('选择节点无效', 'NODE_REQUIRED', { category: 'input' });
  }
}

/** 将宿主交互端口接到表单，不模拟平台请求。 */
export function createFormPrompts(input: NodeSigningInput): AuthPrompts {
  const prompts = input.runtime.prompts;
  return {
    async inputText(message, defaultValue) {
      if (!prompts.isInteractive()) return defaultValue ?? '';
      const value = await prompts.askInput(`${message}${defaultValue ? `（默认：${defaultValue}）` : ''}`, 'stderr');
      return value || defaultValue || '';
    },
    async selectMany(message, choices) {
      if (!prompts.isInteractive())
        throw new CliError('请明确提供 --sign-policy 资源ID=策略ID', 'EXHIBIT_SIGN_POLICY_REQUIRED', {
          category: 'input',
        });
      const selected = await prompts.selectMany(message, choices, 'stderr');
      if (selected.some((value) => !choices.some((choice) => choice.value === value)))
        throw new CliError('策略选择无效', 'EXHIBIT_SIGN_POLICY_INVALID', { category: 'input' });
      return selected;
    },
    async confirmAction(message) {
      await prompts.confirmWrite(message, input.yes, 'stderr');
      return true;
    },
  };
}

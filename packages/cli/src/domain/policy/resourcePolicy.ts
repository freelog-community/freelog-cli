/** 资源自身授权策略：按类型列模板、追加、开关；不处理依赖签约或支付。 */

import { FServiceAPI } from '../../platform/api';
import { CliError } from '../../core/errors';
import { requireAuth } from '../account/requireAuth';
import { unwrapData } from '../../platform/unwrap';
import {
  assertRemoteResourceOwned,
  assertRemoteResourceWritable,
  resolveBoundIdentity,
} from '../resource/version/gates';
import { getTypeHierarchy, type TypeApis } from '../resourceTypes/service';
import {
  policyHasPaymentEvent,
  parsePolicyTemplateCatalog,
  type PreparedPolicyTemplate,
  type PolicyTemplate,
  type TemplateParamInput,
} from './template';
import { appendPolicy, togglePolicy } from './mutation';
import { assertPolicySettlement, preparePolicyWithSettlement } from './settlement';
import type { PlatformRead } from '../../platform/response';

export type { PolicyTemplate, PreparedPolicyTemplate, TemplateParamInput, TemplateValue } from './template';

export type PolicyApis = {
  info?: (params: Record<string, unknown>) => Promise<unknown>;
  policyTemplates?: (params?: Record<string, unknown>) => Promise<unknown>;
  policyReCompile?: (params: {
    _id: string;
    compileType: 'normal' | 'collection';
    fillArgs: Array<{ name: string; value: string | number | boolean }>;
  }) => Promise<unknown>;
  policyTranslation?: (params: { policyText: string; compileType: 'normal' | 'collection' }) => Promise<unknown>;
  update?: (params: Record<string, unknown>) => Promise<unknown>;
  withdrawStatus?: PlatformRead;
  /** 只读类型树，用于 policy list 展示当前叶子至根的完整链。 */
  resourceTypes?: TypeApis['resourceTypes'];
};

export type ResourcePolicy = {
  policyId: string;
  policyName: string;
  policyText?: string;
  status: number;
};

export type PolicyList = {
  typeHierarchy: string[];
  policies: ResourcePolicy[];
};

type PolicyContext = {
  ownerUserId: number;
  resourceId: string;
  typeCode: string;
  info: Record<string, unknown>;
  policies: ResourcePolicy[];
};

function infoApi(apis?: PolicyApis): (params: Record<string, unknown>) => Promise<unknown> {
  return apis?.info ?? ((params) => FServiceAPI.Resource.info(params as never));
}

function updateApi(apis?: PolicyApis): (params: Record<string, unknown>) => Promise<unknown> {
  return apis?.update ?? ((params) => FServiceAPI.Resource.update(params as never));
}

function readPolicies(info: Record<string, unknown>): ResourcePolicy[] {
  const source = Array.isArray(info.policies) ? info.policies : [];
  return source.flatMap((item): ResourcePolicy[] => {
    if (!item || typeof item !== 'object') return [];
    const raw = item as Record<string, unknown>;
    if (typeof raw.policyId !== 'string' || !raw.policyId) return [];
    return [
      {
        policyId: raw.policyId,
        policyName: typeof raw.policyName === 'string' && raw.policyName.trim() ? raw.policyName.trim() : raw.policyId,
        ...(typeof raw.policyText === 'string' ? { policyText: raw.policyText } : {}),
        status: raw.status === 1 ? 1 : 0,
      },
    ];
  });
}

function decoded(value: string | undefined): string | undefined {
  if (!value) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function assertEditable(info: Record<string, unknown>, authUserId: number, resourceId: string): void {
  assertRemoteResourceWritable({
    info,
    resourceId,
    authUserId,
    codes: {
      invalid: 'POLICY_INFO_INVALID',
      notOwner: 'POLICY_NOT_OWNER',
      frozen: 'POLICY_RESOURCE_FROZEN',
    },
  });
}

async function loadPolicyContext(input: {
  cwd: string;
  file?: string;
  homeDir?: string;
  apis?: PolicyApis;
  editable?: boolean;
}): Promise<PolicyContext> {
  const auth = requireAuth({ cwd: input.cwd, homeDir: input.homeDir });
  const identity = resolveBoundIdentity(input.cwd, input.file);
  const resourceId = identity.resourceId;
  if (!resourceId) {
    throw new CliError('当前身份尚未绑定线上资源', 'POLICY_RESOURCE_REQUIRED');
  }
  const info = unwrapData(
    await infoApi(input.apis)({
      resourceIdOrName: resourceId,
      isLoadPolicyInfo: 1,
    }),
  );
  assertRemoteResourceOwned({
    info,
    resourceId,
    authUserId: auth.userId,
    codes: { invalid: 'POLICY_INFO_INVALID', notOwner: 'POLICY_NOT_OWNER' },
  });
  const subjectTypes = Array.isArray(info.subjectType) ? info.subjectType : [info.subjectType];
  if (!subjectTypes.some((value) => Number(value) === 1)) {
    throw new CliError('目标不是可管理的普通资源', 'POLICY_INFO_INVALID');
  }
  const typeCode =
    typeof info.resourceTypeCode === 'string' && info.resourceTypeCode.trim()
      ? info.resourceTypeCode.trim()
      : undefined;
  if (!typeCode) throw new CliError('平台资源详情缺少资源类型', 'POLICY_TYPE_REQUIRED');
  if (input.editable) assertEditable(info, auth.userId, resourceId);
  return {
    ownerUserId: auth.userId,
    resourceId,
    typeCode,
    info,
    policies: readPolicies(info),
  };
}

/**
 * 暂时请求平台返回的全部模板：当前接口传入 resourceTypeCodes4Resource 会导致模板
 * 被错误过滤。后端即将增加主体和类型筛选能力；正式契约确认前固定请求 {}，本地
 * 也不按免费 / 付费 / TransactionEvent 过滤。
 */
export async function getPolicyTemplates(input: {
  cwd: string;
  file?: string;
  homeDir?: string;
  apis?: PolicyApis;
}): Promise<PolicyTemplate[]> {
  return (await getPolicyTemplateCatalog(input)).templates;
}

export type PolicyTemplateCatalog = {
  subject: { kind: 'resource'; resourceId: string; typeCode: string };
  templates: PolicyTemplate[];
  policyNames: string[];
};

/** 当前资源与完整模板快照；用于 --json 的稳定机器目录。 */
export async function getPolicyTemplateCatalog(input: {
  cwd: string;
  file?: string;
  homeDir?: string;
  apis?: PolicyApis;
}): Promise<PolicyTemplateCatalog> {
  const context = await loadPolicyContext(input);
  const request =
    input.apis?.policyTemplates ??
    ((params: Record<string, unknown>) => FServiceAPI.Policy.policyTemplates(params as never));
  const templates = parsePolicyTemplateCatalog(await request({}), 'normal');
  return {
    subject: { kind: 'resource', resourceId: context.resourceId, typeCode: context.typeCode },
    policyNames: context.policies.map((policy) => policy.policyName),
    // 当前服务端尚不能按主体筛选，故请求仍固定为 {}；但 normal / collection 的
    // 编译目标不能混用。这里保留所有“普通资源可用”的 normal 模板，不再以免费等
    // 运营标签做二次过滤。
    templates,
  };
}

/** 只读定位单模板；用于人工查看或脚本刷新已选择的模板。 */
export async function getPolicyTemplateInfo(input: {
  cwd: string;
  file?: string;
  templateId: string;
  homeDir?: string;
  apis?: PolicyApis;
}): Promise<{ subject: PolicyTemplateCatalog['subject']; template: PolicyTemplate; policyNames: string[] }> {
  const catalog = await getPolicyTemplateCatalog(input);
  const template = catalog.templates.find((item) => item.id === input.templateId);
  if (!template) throw new CliError('指定模板不在当前模板列表中', 'POLICY_TEMPLATE_INVALID');
  return { subject: catalog.subject, template, policyNames: catalog.policyNames };
}

/**
 * 重新拉取模板、比对指纹、编译并翻译。这里没有写入；命令层可安全地在预览后取消。
 * 交互模式也传入“选择时”的指纹，防止用户编辑期间后台改动字段顺序。
 */
export async function preparePolicyTemplate(input: {
  cwd: string;
  file?: string;
  templateId: string;
  policyName?: string;
  expectedFingerprint: string;
  params: TemplateParamInput[];
  requireEveryParam: boolean;
  homeDir?: string;
  apis?: PolicyApis;
}): Promise<PreparedPolicyTemplate> {
  const catalog = await getPolicyTemplateCatalog(input);
  if (input.policyName && catalog.policyNames.includes(input.policyName.trim())) {
    throw new CliError('当前资源已存在同名授权策略', 'POLICY_NAME_DUPLICATE');
  }
  const template = catalog.templates.find((item) => item.id === input.templateId);
  if (!template) throw new CliError('指定模板不在当前模板列表中', 'POLICY_TEMPLATE_INVALID');
  if (template.fingerprint !== input.expectedFingerprint) {
    throw new CliError('策略模板已变化；请重新查看并选择模板', 'POLICY_TEMPLATE_CHANGED');
  }
  const request =
    input.apis?.policyReCompile ??
    ((params: {
      _id: string;
      compileType: 'normal' | 'collection';
      fillArgs: Array<{ name: string; value: string | number | boolean }>;
    }) => FServiceAPI.Policy.policyReCompile(params));
  const translate =
    input.apis?.policyTranslation ??
    ((params: { policyText: string; compileType: 'normal' | 'collection' }) =>
      FServiceAPI.Policy.policyTranslation(params));
  return preparePolicyWithSettlement(
    {
      template,
      params: input.params,
      requireEveryParam: input.requireEveryParam,
      reCompile: request,
      translate,
    },
    {
      ownerId: requireAuth(input).userId,
      accountType: 1,
      withdrawStatus: input.apis?.withdrawStatus,
    },
  );
}

/** 读取本资源策略及最终叶子到根的完整类型链；全程只读。 */
export async function getPolicyList(input: {
  cwd: string;
  file?: string;
  homeDir?: string;
  apis?: PolicyApis;
}): Promise<PolicyList> {
  const context = await loadPolicyContext(input);
  const typeHierarchy = await getTypeHierarchy(context.typeCode, input.apis);
  return {
    typeHierarchy,
    policies: [...context.policies].sort((a, b) => b.status - a.status || a.policyName.localeCompare(b.policyName)),
  };
}

/** 资源自身策略列表：完整类型链 + 全部策略。策略数量很小，不提供分页。 */
export function formatPolicyList(list: PolicyList): string {
  const header = [`资源类型：${list.typeHierarchy.join(' / ')}`, `共 ${list.policies.length} 条授权策略`];
  if (list.policies.length === 0) return [...header, '还没有授权策略'].join('\n');
  return [
    ...header,
    ...list.policies.map((item) => `${item.policyId}\t${item.policyName}\t${item.status === 1 ? 'on' : 'off'}`),
  ].join('\n');
}

function assertPolicyInput(
  context: PolicyContext,
  policyName: string,
  policyText: string,
): { name: string; text: string } {
  const name = policyName.trim();
  const text = policyText;
  if (Array.from(name).length < 2 || Array.from(name).length > 20) {
    throw new CliError('策略名须为 2–20 个字符', 'POLICY_NAME_INVALID');
  }
  if (!text.trim()) throw new CliError('策略文本不能为空', 'POLICY_TEXT_REQUIRED');
  if (context.policies.some((item) => item.policyName === name)) {
    throw new CliError('当前资源已存在同名授权策略', 'POLICY_NAME_DUPLICATE');
  }
  if (context.policies.some((item) => decoded(item.policyText) === text)) {
    throw new CliError('当前资源已存在相同授权策略文本', 'POLICY_TEXT_DUPLICATE');
  }
  return { name, text };
}

/** 新增收费策略先核作者结算，资格拒绝不能被appendPolicy误报为写入未知。 */
export async function applyPolicy(input: {
  cwd: string;
  file?: string;
  policyName: string;
  policyText: string;
  requiresSettlement?: boolean;
  homeDir?: string;
  apis?: PolicyApis;
}): Promise<void> {
  const context = await loadPolicyContext({ ...input, editable: true });
  const policy = assertPolicyInput(context, input.policyName, input.policyText);
  await assertPolicySettlement({
    required: input.requiresSettlement === true || policyHasPaymentEvent(policy.text),
    ownerId: context.ownerUserId,
    accountType: 1,
    withdrawStatus: input.apis?.withdrawStatus,
  });
  await appendPolicy({
    subject: '资源',
    resourceId: context.resourceId,
    policyName: policy.name,
    policyText: policy.text,
    update: updateApi(input.apis),
    read: async () => (await loadPolicyContext({ ...input, editable: true })).policies,
  });
}

/** 策略开关；停用已上架资源的最后一条启用策略在本地直接拒绝。 */
export async function setPolicy(input: {
  cwd: string;
  file?: string;
  policyId: string;
  on: boolean;
  homeDir?: string;
  apis?: PolicyApis;
}): Promise<void> {
  const context = await loadPolicyContext({ ...input, editable: true });
  await togglePolicy({
    subject: '资源',
    resourceId: context.resourceId,
    policyId: input.policyId,
    on: input.on,
    resourceStatus: Number(context.info.status),
    policies: context.policies,
    update: updateApi(input.apis),
    read: async () => (await loadPolicyContext({ ...input, editable: true })).policies,
    verifyCode: 'POLICY_SET_VERIFY_FAILED',
  });
}

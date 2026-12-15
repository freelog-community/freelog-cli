/** Exhibit consumer policies reuse the pure template model, never the author issuing commands. */
import { CliError } from '../../core/errors';
import { FServiceAPI } from '../../platform/api';
import {
  normalizePolicyTemplates,
  templateJson,
  type PolicyTemplate,
  type TemplateParamInput,
} from '../policy/template';
import { request } from '../../platform/response';
import { assertPolicySettlement, preparePolicyWithSettlement } from '../policy/settlement';
import { digest, readExhibit, type ExhibitInput } from './access';
import { writeExhibit } from './manage';

/** Select templates for the actual exhibit context, preserving compiler types and settlement hints. */
export async function exhibitTemplates(
  input: ExhibitInput & { exhibitId: string },
): Promise<{ templates: PolicyTemplate[] }> {
  const exhibit = await readExhibit(input);
  if (!exhibit.resourceTypeCode) throw new CliError('展品详情缺少来源类型，不能猜测模板上下文', 'EXHIBIT_TYPE_MISSING');
  const raw = await request(
    input.apis?.templates ?? ((p) => FServiceAPI.Policy.policyTemplates(p as never)),
    { resourceTypeCodes4Presentable: [exhibit.resourceTypeCode] },
    'EXHIBIT_TEMPLATES_INVALID',
  );
  if (!Array.isArray(raw)) throw new CliError('展品模板目录不完整', 'EXHIBIT_TEMPLATES_INVALID');
  const compileType = exhibit.subjectType === 1 ? 'normal' : 'collection';
  const templates = normalizePolicyTemplates(raw).filter((template) => template.compileType === compileType);
  return { templates };
}
/** Expose the complete readable template catalog and fingerprints without opening an editor or saving a policy. */
export async function exhibitTemplateCatalog(input: ExhibitInput & { exhibitId: string }): Promise<{
  exhibitId: string;
  templates: Record<string, unknown>[];
}> {
  const { templates } = await exhibitTemplates(input);
  return {
    exhibitId: input.exhibitId,
    templates: templates.map((template) => ({ ...templateJson(template), compileType: template.compileType })),
  };
}
/** Validate the viewed parameter schema, compile and translate it, then save raw Console-equivalent policy text. */
export async function applyExhibitTemplate(
  input: ExhibitInput & {
    exhibitId: string;
    templateId: string;
    name: string;
    params: readonly TemplateParamInput[];
    interactive?: boolean;
    expectedFingerprint?: string;
  },
) {
  if (!input.interactive && !/^[a-f0-9]{64}$/u.test(input.expectedFingerprint ?? ''))
    throw new CliError(
      '非交互apply必须携带模板目录的 --fingerprint；请先 template list --json',
      'EXHIBIT_TEMPLATE_FINGERPRINT_REQUIRED',
    );
  const exhibit = await readExhibit(input),
    catalog = await exhibitTemplates(input);
  const template = catalog.templates.find((t) => t.id === input.templateId);
  if (!template) throw new CliError('模板不适用于当前展品', 'EXHIBIT_TEMPLATE_NOT_FOUND');
  if (input.expectedFingerprint !== undefined && template.fingerprint !== input.expectedFingerprint)
    throw new CliError('编辑期间模板参数定义已变化，请重新选择', 'EXHIBIT_TEMPLATE_CHANGED');
  if (
    input.name.length < 2 ||
    input.name.length > 20 ||
    input.name.trim() !== input.name ||
    exhibit.policies.some((p) => p.policyName === input.name)
  )
    throw new CliError('策略名称须2至20字且不能重复', 'EXHIBIT_POLICY_NAME_INVALID');
  const compiled = await preparePolicyWithSettlement(
    {
      template,
      params: input.params,
      requireEveryParam: !input.interactive,
      // 保留真实成功/失败信封交给共享模板模型，不先解包再伪装成裸data。
      reCompile: input.apis?.reCompile ?? ((p) => FServiceAPI.Policy.policyReCompile(p as never)),
      translate: input.apis?.translate ?? ((p) => FServiceAPI.Policy.policyTranslation(p as never)),
    },
    {
      ownerId: exhibit.nodeId,
      accountType: 2,
      withdrawStatus: input.apis?.withdrawStatus,
    },
  );
  input.reporter?.log(compiled.translation);
  if (exhibit.policies.some((p) => p.policyText === compiled.policyText))
    throw new CliError('展品已存在相同策略正文', 'EXHIBIT_POLICY_DUPLICATE');
  // Console builder returns the original compiled text; Base64 is only used for translation.
  const after = await writeExhibit(
    input,
    exhibit,
    {
      kind: 'exhibit-policy',
      policyAction: 'add',
      policyIds: [],
      previousIds: exhibit.policies.map((p) => p.policyId),
      name: input.name,
      policyTextSha256: digest(compiled.policyText),
      policyTextComparison: 'exact',
    },
    {
      presentableId: exhibit.presentableId,
      addPolicies: [{ policyName: input.name, policyText: compiled.policyText, status: 1 }],
    },
    input.apis?.updatePresentable ?? ((p) => FServiceAPI.Exhibit.updatePresentable(p as never)),
    (fresh) =>
      fresh.policies.filter(
        (p) =>
          !exhibit.policies.some((old) => old.policyId === p.policyId) &&
          p.policyName === input.name &&
          p.policyText === compiled.policyText &&
          p.status === 1,
      ).length === 1,
    // 确认和目标复验后、操作日志及发送前再次确认当前节点的收款资格。
    (fresh) =>
      assertPolicySettlement({
        required: compiled.requiresSettlement,
        ownerId: fresh.nodeId,
        accountType: 2,
        withdrawStatus: input.apis?.withdrawStatus,
      }),
  );
  const added = after.policies.find(
    (p) => !exhibit.policies.some((old) => old.policyId === p.policyId) && p.policyName === input.name,
  )!;
  return {
    exhibitId: exhibit.presentableId,
    policyId: added.policyId,
    policyName: added.policyName,
    status: added.status,
  };
}

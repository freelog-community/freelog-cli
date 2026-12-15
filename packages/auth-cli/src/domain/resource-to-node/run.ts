/** exhibit add 唯一正式编排：节点→字段→策略/确认→提交。 */
import { AuthCliError, type AuthCliErrorCode } from '../../errors.js';
import { AuthCommandError, type AuthFailureCategory } from '../../module/error.js';
import { loadNode } from './queries.js';
import { loadSigningContext } from './load.js';
import { chooseNode, collectResourceToNodeForm, createFormPrompts } from './interact.js';
import { submitSigning } from './submit.js';
import type { NodeSigningInput } from './types.js';

export type ExhibitAddInput = NodeSigningInput & {
  source: string;
  node?: string | number;
  name?: string;
  title?: string;
  version?: string;
  signPolicies?: readonly string[];
};

/** 不写本地操作记录；权限和写入条件由后端裁决。 */
export async function runResourceToNode(input: ExhibitAddInput) {
  try {
    if (input.name !== undefined && !input.name.trim())
      throw new AuthCliError('展品授权标识须 1 至 60 字', 'EXHIBIT_NAME_INVALID');
    const node = await loadNode({ ...input, node: await chooseNode(input, input.node) });
    const loaded = await loadSigningContext(input, node);
    if ('reused' in loaded) return loaded;
    if (input.name === undefined && !input.runtime.prompts.isInteractive())
      throw new AuthCommandError('请明确提供 --name <授权标识>', 'EXHIBIT_NAME_REQUIRED', { category: 'input' });
    const form = await collectResourceToNodeForm({
      ctx: loaded,
      prompts: createFormPrompts(input),
      lookupName: loaded.lookupName,
      presentableTitle: input.title,
      presentableName: input.name,
      policyIds: loaded.selectedPolicyIds,
      yes: input.yes,
    });
    return await submitSigning(input, loaded, form);
  } catch (error) {
    if (!(error instanceof AuthCliError)) throw error;
    const codes: Partial<Record<AuthCliErrorCode, string>> = {
      POLICY_REQUIRED: 'EXHIBIT_SIGN_POLICY_REQUIRED',
      POLICY_INVALID: 'EXHIBIT_SIGN_POLICY_INVALID',
      NO_ENABLED_POLICY: 'EXHIBIT_SIGN_POLICY_REQUIRED',
    };
    const messages: Partial<Record<AuthCliErrorCode, string>> = {
      POLICY_REQUIRED: '请明确提供 --sign-policy 资源ID=启用策略ID；CLI不代选策略',
      POLICY_INVALID: '策略不是来源的启用策略',
      NO_ENABLED_POLICY: '来源没有可签的启用策略，请在浏览器查看',
      CANCELLED: '已取消签约到节点，未创建展品',
      EXHIBIT_NAME_INVALID: '展品标题须 1 至 100 字，授权标识须 1 至 60 字',
      EXHIBIT_NAME_CONFLICT: '节点内授权标识已使用，请更换 --name',
      EXHIBIT_NAME_QUERY_INVALID: '授权标识查重失败，已中止创建',
    };
    // 创建调用已在提交层分类。这里只投影本包错误的安全消息，原文和 details 不交给宿主。
    const categories: Record<AuthCliErrorCode, AuthFailureCategory> = {
      INVALID_INIT: 'other',
      INVALID_SCENE_PARAMS: 'input',
      SCENE_NOT_IMPLEMENTED: 'other',
      HTTP_ERROR: 'other',
      API_ERROR: 'other',
      RESOURCE_NOT_FOUND: 'not_found',
      NODE_NOT_FOUND: 'not_found',
      TYPE_CONFIG_INVALID: 'other',
      NO_ENABLED_POLICY: 'input',
      POLICY_REQUIRED: 'input',
      POLICY_INVALID: 'input',
      EXHIBIT_EXISTS: 'other',
      EXHIBIT_NAME_INVALID: 'input',
      EXHIBIT_NAME_CONFLICT: 'input',
      EXHIBIT_NAME_QUERY_INVALID: 'other',
      CREATE_FAILED: 'rejected',
      CREATE_RESULT_UNKNOWN: 'result_unknown',
      CANCELLED: 'cancelled',
    };
    throw new AuthCommandError(
      messages[error.code] ?? `授权组件未完成操作（${error.code}）`,
      codes[error.code] ?? error.code,
      { category: categories[error.code] },
    );
  }
}

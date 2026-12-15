/** 收费策略的收款方资格；只读取账户状态，不开户、绑卡或处理签约支付。 */
import { CliError } from '../../core/errors';
import { FServiceAPI } from '../../platform/api';
import { object, request, type PlatformRead } from '../../platform/response';
import { authorizationConsoleUrl } from '../authorization/browser';
import { compilePolicyTemplate, resolveTemplateValues, type PreparedPolicyTemplate } from './template';

export type PolicySettlementInput = {
  required: boolean;
  ownerId: number;
  accountType: 1 | 2;
  withdrawStatus?: PlatformRead;
};

/**
 * withdrawCash/check同时描述开户和提现限制：只把1当作未开户。
 * 0/2/3/4是Console允许新增策略的状态，不能要求有余额或已绑定提现卡。
 * 查询失败和未知状态都不证明已开户；拒绝必须发生在操作日志和写请求之前。
 */
export async function assertPolicySettlement(input: PolicySettlementInput): Promise<void> {
  if (!input.required) return;
  const nodeAccount = input.accountType === 2;
  const prefix = nodeAccount ? 'EXHIBIT' : 'POLICY';
  const label = nodeAccount ? `节点 ${input.ownerId}` : '当前作者账号';
  const url = `${authorizationConsoleUrl()}/settlementCreator${nodeAccount ? `?nodeID=${input.ownerId}` : ''}`;
  const invalid = () =>
    new CliError(
      `无法确认${label}的结算信息，未添加策略。请稍后重试或在浏览器查看：${url}`,
      `${prefix}_SETTLEMENT_INVALID`,
    );
  if (
    !Number.isSafeInteger(input.ownerId) ||
    input.ownerId <= 0 ||
    (input.accountType !== 1 && input.accountType !== 2)
  )
    throw invalid();
  let qualification: unknown;
  try {
    qualification = await request(
      input.withdrawStatus ?? ((params) => FServiceAPI.Payment.queryWithdrawStatus(params as never)),
      { ownerId: input.ownerId, accountType: input.accountType },
      `${prefix}_SETTLEMENT_INVALID`,
    );
  } catch (error) {
    // 不向用户泄露传输异常，也不把读取失败误报为“尚未设置”。
    if (error instanceof CliError) throw error;
    throw invalid();
  }
  if (
    !object(qualification) ||
    !Number.isInteger(qualification.status) ||
    Number(qualification.status) < 0 ||
    Number(qualification.status) > 4
  )
    throw invalid();
  if (qualification.status === 1) {
    throw new CliError(
      `${label}尚未设置结算信息，不能添加包含支付事件的收费策略。请在浏览器设置后重试；CLI暂不提供新增或修改结算方式：${url}`,
      `${prefix}_SETTLEMENT_REQUIRED`,
    );
  }
}

/** 合法参数才查账户；模板缺少正文时仍在编译后的收费识别处补查。 */
export async function preparePolicyWithSettlement(
  input: Parameters<typeof compilePolicyTemplate>[0],
  settlement: Omit<PolicySettlementInput, 'required'>,
): Promise<PreparedPolicyTemplate> {
  resolveTemplateValues(input.template, input.params, input.requireEveryParam);
  await assertPolicySettlement({ ...settlement, required: input.template.requiresSettlement });
  const prepared = await compilePolicyTemplate(input);
  if (prepared.requiresSettlement && !input.template.requiresSettlement) {
    await assertPolicySettlement({ ...settlement, required: true });
  }
  return prepared;
}

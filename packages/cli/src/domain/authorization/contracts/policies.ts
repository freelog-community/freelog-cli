/** Shared signing-policy facts for dependency and node callers; never writes contracts. */
import { CliError } from '../../../core/errors';
import { contractResponseData, isContractId } from './facts';

export type SigningPolicy = { policyId: string; policyName: string; policyText: string; status: number };

/** Parse the actual resource policy list, not the current user's authorization result. */
export function signingPoliciesFromInfo(response: unknown, resourceId: string): SigningPolicy[] {
  const data = contractResponseData(response);
  if (
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data) ||
    !('resourceId' in data) ||
    data.resourceId !== resourceId ||
    !('policies' in data) ||
    !Array.isArray(data.policies)
  ) {
    throw new CliError('无法可靠读取依赖资源的策略列表', 'CONTRACT_POLICY_RESPONSE_INVALID');
  }
  return data.policies.map((raw: unknown) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      throw new CliError('依赖策略数据无效', 'CONTRACT_POLICY_RESPONSE_INVALID');
    const row = raw as Record<string, unknown>;
    if (
      !isContractId(row.policyId) ||
      (row.status !== 0 && row.status !== 1) ||
      (row.status === 1 &&
        (typeof row.policyName !== 'string' ||
          !row.policyName ||
          typeof row.policyText !== 'string' ||
          !row.policyText))
    )
      throw new CliError('依赖策略数据无效', 'CONTRACT_POLICY_RESPONSE_INVALID');
    let policyText: string;
    const text = typeof row.policyText === 'string' ? row.policyText : '';
    try {
      policyText = decodeURIComponent(text);
    } catch {
      policyText = text;
    }
    return {
      policyId: row.policyId,
      policyName: typeof row.policyName === 'string' ? row.policyName : row.policyId,
      policyText,
      status: row.status,
    };
  });
}

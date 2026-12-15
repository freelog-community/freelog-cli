/**
 * 读取并校验精确签约双方的合同事实；依赖、合集单品和节点展品共用，不负责签约、支付或改稿。
 * 甲方资源/合集(type=1/4)，乙方资源/节点/合集(type=1/2/4)必须逐条匹配；个人 batchAuth 不能替代。
 * status=0 表示可复用的生效合同，authStatus 是当前授权事实，未付款可能已签约但尚无授权。
 * 发行前的 assertDependenciesSigned 防止手写JSON绕过签约，只要求合同成立，不把支付加成声明门禁。
 * 供合集目录单品读取精确合同事实；不承接依赖声明或发行合同预检。
 */
import { CliError } from '../../../core/errors';
import { FServiceAPI } from '../../../platform/api';
import { throwPlatformReadError } from '../../../platform/readRequest';
import { responseData } from '../../../platform/response';

export type ContractSubject = { id: string; type: 1 | 4 };
export type ContractLicensee = { id: string | number; type: 1 | 2 | 4 };
export type ContractFact = {
  contractId: string;
  subjectId: string;
  subjectType: 1 | 4;
  licenseeId: string;
  licenseeIdentityType: 1 | 2 | 4;
  policyId: string;
  status: number;
  authStatus: number;
};
export type ContractQuery = (params: Record<string, unknown>) => Promise<unknown>;

/** IDs are exact remote identities: never trim, split or infer one from a display title. */
export function isContractId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_.-]+$/u.test(value) && value !== '.' && value !== '..';
}

/** Accept only a successful Node SDK envelope, without exposing an underlying HTTP error. */
export function contractResponseData(response: unknown): unknown {
  return responseData(response, 'CONTRACT_RESPONSE_INVALID');
}

/** Read and validate all returned rows before selecting active contracts, including still-unpaid contracts. */
export async function querySubjectContracts(input: {
  subjects: readonly ContractSubject[];
  licensee: ContractLicensee;
  query?: ContractQuery;
}): Promise<ContractFact[]> {
  const requested = new Map(input.subjects.map((subject) => [subject.id, subject.type]));
  if (
    !isContractId(String(input.licensee.id)) ||
    ![1, 2, 4].includes(input.licensee.type) ||
    !requested.size ||
    input.subjects.some((subject) => !isContractId(subject.id) || ![1, 4].includes(subject.type))
  ) {
    throw new CliError('签约双方身份无效', 'CONTRACT_IDENTITY_INVALID');
  }
  let raw: unknown;
  try {
    raw = await (input.query ?? ((params) => FServiceAPI.Contract.batchContracts(params as never)))({
      subjectIds: [...requested.keys()].join(','),
      licenseeId: input.licensee.id,
      licenseeIdentityType: input.licensee.type,
      isLoadPolicyInfo: 1,
      isTranslate: 1,
    });
  } catch (error) {
    throwPlatformReadError(error, { message: '合同查询失败，未执行签约', code: 'CONTRACT_QUERY_FAILED' });
  }
  const data = contractResponseData(raw);
  if (!Array.isArray(data)) throw new CliError('合同列表格式无效', 'CONTRACT_RESPONSE_INVALID');
  const ids = new Set<string>();
  const result: ContractFact[] = [];
  for (const value of data) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new CliError('合同列表记录无效', 'CONTRACT_RESPONSE_INVALID');
    const row = value as Record<string, unknown>;
    const licenseeId =
      typeof row.licenseeId === 'number' && Number.isSafeInteger(row.licenseeId)
        ? String(row.licenseeId)
        : row.licenseeId;
    if (
      !isContractId(row.contractId) ||
      ids.has(row.contractId) ||
      !isContractId(row.subjectId) ||
      !requested.has(row.subjectId) ||
      (row.subjectType !== 1 && row.subjectType !== 4) ||
      row.subjectType !== requested.get(row.subjectId) ||
      !isContractId(licenseeId) ||
      licenseeId !== String(input.licensee.id) ||
      row.licenseeIdentityType !== input.licensee.type ||
      !isContractId(row.policyId) ||
      !Number.isInteger(row.status) ||
      !Number.isInteger(row.authStatus)
    ) {
      throw new CliError('合同身份、状态或列表不可信，已停止后续写入', 'CONTRACT_RESPONSE_INVALID');
    }
    ids.add(row.contractId);
    result.push({
      contractId: row.contractId,
      subjectId: row.subjectId,
      subjectType: row.subjectType as 1 | 4,
      licenseeId,
      licenseeIdentityType: input.licensee.type,
      policyId: row.policyId,
      status: row.status as number,
      authStatus: row.authStatus as number,
    });
  }
  return result;
}

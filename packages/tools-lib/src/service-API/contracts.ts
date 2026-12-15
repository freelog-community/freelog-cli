import type { AxiosRequestConfig } from 'axios';
import FUtil from '../utils';

// 创建合同
interface CreateContractParamsType {
  subjectId: string;
  subjectType: 1 | 2 | 3; // 标的物类型 1:资源 2:展品 3:用户组
  policyId: string;
  licenseeId: string | number;
  licenseeIdentityType: 1 | 2 | 3 | 4; // 乙方身份类型 1:资源方 2:节点方 3:C端用户 4:合集
}

export function createContract({ ...params }: CreateContractParamsType) {
  return FUtil.Request({
    method: 'POST',
    url: `/v2/contracts`,
    data: params,
  });
}

// 批量创建合同
interface BatchCreateContractsParamsType {
  subjects: {
    subjectId: string;
    policyId: string;
    /** 类型跟随各自标的，单资源为1、作者合集为4；请求没有外层subjectType。 */
    subjectType: 1 | 2 | 3 | 4;
  }[];
  licenseeId: string | number;
  licenseeIdentityType: 1 | 2 | 3 | 4; // 乙方身份类型 1:资源方 2:节点方 3:C端用户 4:合集
}

export function batchCreateContracts({ subjects, licenseeId, licenseeIdentityType }: BatchCreateContractsParamsType) {
  return FUtil.Request({
    method: 'POST',
    url: `/v2/contracts/batchSign`,
    data: { subjects, licenseeId, licenseeIdentityType },
  });
}

// 查看合同详情
interface ContractDetailsParamsType {
  contractId: string;
  isLoadPolicyInfo?: 0 | 1;
  projection?: string;
  isTranslate?: 0 | 1;
}

/** 查看合同详情，允许调用方对只读查询设置超时或取消信号。 */
export function contractDetails({ contractId, ...params }: ContractDetailsParamsType, config?: AxiosRequestConfig) {
  return FUtil.Request({
    method: 'GET',
    url: `/v2/contracts/${contractId}`,
    params: params,
    ...config,
  });
}

// 查看合同分页列表
interface ContractsParamsType {
  skip?: number;
  limit?: number;
  identityType: 1 | 2;
  licensorId?: string;
  licensorName?: string;
  licenseeId?: string;
  licenseeName?: string;
  subjectIds?: string;
  subjectType?: 1 | 2 | 3;
  isDefault?: number;
  keywords?: string;
  status?: 0 | 1 | 2; // 合同状态 0:生效中 1:已终止 2:异常的
  authStatus?: 1 | 2 | 128; // 合同授权状态 1:正式授权 2:测试授权 128:未获得授权,多个通过'与'运算
  order?: 'asc' | 'desc'; // asc:正序 desc:倒序
  licenseeIdentityType?: number;
  isLoadPolicyInfo?: 0 | 1;
  isTranslate?: 0 | 1;
  startDate?: string;
  endDate?: string;
  projection?: string;
}

export function contracts(params: ContractsParamsType) {
  return FUtil.Request({
    method: 'GET',
    url: `/v2/contracts`,
    params: params,
  });
}

// 查询合约授权方搜索建议
interface KeywordSuggestParamsType {
  identityType: 1 | 2;
  prefix: string;
  prefixType: 1 | 2;
  startDate?: string;
  endDate?: string;
}

export function keywordSuggest(params: KeywordSuggestParamsType) {
  return FUtil.Request({
    method: 'GET',
    url: `/v2/contracts/keywordSuggest`,
    params: params,
  });
}

// 批量查询合同列表
interface BatchContractsParamsType {
  contractIds?: string;
  subjectIds?: string;
  subjectType?: 1 | 2 | 3 | 4;
  licenseeIdentityType?: 1 | 2 | 3 | 4;
  licensorId?: string;
  licenseeId?: string | number;
  isLoadPolicyInfo?: 0 | 1;
  projection?: string;
  isTranslate?: 0 | 1;
  contractStatus?: number;
}

export function batchContracts(
  params: BatchContractsParamsType,
  controls?: Pick<AxiosRequestConfig, 'timeout' | 'signal'>,
) {
  return FUtil.Request({
    method: 'GET',
    url: `/v2/contracts/list`,
    params: params,
    ...(controls?.timeout === undefined ? {} : { timeout: controls.timeout }),
    ...(controls?.signal === undefined ? {} : { signal: controls.signal }),
  });
}

// 查看合同流转记录分页列表
interface TransitionRecordsParamsType {
  contractId: string;
  skip?: number;
  limit?: number;
  isTranslate?: 0 | 1;
}

export function transitionRecords({ contractId, ...params }: TransitionRecordsParamsType) {
  return FUtil.Request({
    method: 'GET',
    url: `/v2/contracts/${contractId}/transitionRecords`,
    params: params,
  });
}

export interface ContractsTransitionRecordParams {
  contractIds: string[];
  isTranslate?: 0 | 1;
}

/** 批量读取各合同最新流转记录，用于核对当前可执行事件；不改变合同状态。 */
export function contractsTransitionRecord(params: ContractsTransitionRecordParams, config?: AxiosRequestConfig) {
  return FUtil.Request({
    method: 'POST',
    url: '/v2/contracts/contractsTransitionRecord',
    data: params,
    ...config,
  });
}

// 统计合约签约量
interface ContractsSignCountParamsType {
  objectIds: string | number;
  objectType: 1 | 2 | 3 | 4 | 5; // 统计对象类型(1:甲方ID 2:甲方所属ID 3:乙方ID 4:乙方所属ID 5:标的物ID)
  subjectType: 1 | 2 | 3; // 标的物类型(1:资源 2:展品 3:用户组)
  startDate?: string;
  endDate?: string;
}

export function contractsSignCount(params: ContractsSignCountParamsType) {
  return FUtil.Request({
    method: 'GET',
    url: `/v2/contracts/signCount`,
    params: params,
  });
}

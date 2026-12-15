import FUtil from '../utils';
import type { AxiosRequestConfig } from 'axios';
// import {CommonReturn} from "./tools";

// 根据编号取资源类型
interface GetInfoByCodeType {
  code: string;
}

export function getInfoByCode(
  { ...params }: GetInfoByCodeType,
  controls?: Pick<AxiosRequestConfig, 'timeout' | 'signal'>,
) {
  return FUtil.Request({
    method: 'GET',
    url: `/v2/resources/types/getInfoByCode`,
    params: params,
    ...(controls?.timeout === undefined ? {} : { timeout: controls.timeout }),
    ...(controls?.signal === undefined ? {} : { signal: controls.signal }),
  });
}

// 根据编号取资源类型
interface GetInfoByCodeOrNameType {
  code?: string;
  name?: string;
}

export function getInfoByCodeOrName({ ...params }: GetInfoByCodeOrNameType) {
  return FUtil.Request({
    method: 'GET',
    url: `/v2/resources/types/getInfoByCodeOrName`,
    params: params,
  });
}

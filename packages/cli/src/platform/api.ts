/**
 * CLI访问平台的统一SDK入口，使用tools-lib的Node适配，不在领域内创建另一套HTTP客户端。
 * 环境与凭据由bootstrap装配。主CLI在SDK调用边界启用普通请求保护，授权包仍取得原SDK。
 * ApiResponseError是SDK的受控错误类型；任意Error上的同名字段不能作为平台明确拒绝证据。
 * 接口核对路径见 packages/cli/engineering/研发规范/06-跨仓库源码索引.md，最终仍须追到 SDK 请求及业务读回。
 */

import {
  FServiceAPI as rawServiceAPI,
  FUtil,
  ApiResponseError,
  withNodeRequestProtection,
} from '@freelog-cli/tools-lib2/node';

const FServiceAPI = Object.fromEntries(
  Object.entries(rawServiceAPI).map(([name, service]) => [
    name,
    Object.fromEntries(
      Object.entries(service).map(([key, member]) => [
        key,
        typeof member === 'function'
          ? (...args: unknown[]) =>
              withNodeRequestProtection(() => Reflect.apply(Reflect.get(service, key), service, args))
          : member,
      ]),
    ),
  ]),
) as typeof rawServiceAPI;

export { FServiceAPI, rawServiceAPI, FUtil, ApiResponseError };
export { apiFailureDetails } from '@freelog-cli/tools-lib2/node';
export { classifyApiResponse } from '@freelog-cli/tools-lib2/node';
export { createCodeLoginSession, CodeLoginSessionError } from '@freelog-cli/tools-lib2/node';
export type { CodeLoginSession } from '@freelog-cli/tools-lib2/node';
export { FI18n } from '@freelog-cli/tools-lib2/node';
export { withNodeStreamRequest } from '@freelog-cli/tools-lib2/node';

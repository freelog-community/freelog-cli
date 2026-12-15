/** 合集目录项缺少合同统一转浏览器；只生成指引，不打开页面、不发平台写请求。 */
import { CliError } from '../../core/errors';
import { FUtil } from '../../platform/api';
import { getEnv, type FreelogEnv } from '../env';
import type { ContractLicensee, ContractSubject } from './contracts/facts';

/** 授权补办页使用与业务对象一致的环境。 */
export function authorizationConsoleUrl(env = getEnv()): string {
  return `https://console${FUtil.Domain.getEnvSuffix(env)}`;
}

/** 说明实际签约双方；页面中的个人合同不能替代资源、合集或节点主体合同。 */
export function browserContractRequired(input: {
  licensee: ContractLicensee;
  subjects: readonly ContractSubject[];
  env?: FreelogEnv;
}): CliError {
  const label = input.licensee.type === 2 ? '节点' : input.licensee.type === 4 ? '合集' : '资源';
  const url = authorizationConsoleUrl(input.env);
  return new CliError(
    `请先在浏览器以${label} ${input.licensee.id}（身份${input.licensee.type}）向来源 ${input.subjects.map((subject) => `${subject.id}（类型${subject.type}）`).join(', ')} 签约；请在对应授权入口处理。处理后重试，已有工作稿保留。${url}`,
    'CONTRACT_BROWSER_REQUIRED',
  );
}

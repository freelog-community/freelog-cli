/** 以真实模块注册命令驱动迁移回归；只替换平台边界，不留生产兼容转发函数。 */
import { Command } from 'commander';
import { registerAuthCommands, type AuthRuntime } from '@freelog-cli/auth-cli';
import { createModuleRegistrar } from '../../src/commands/shared/moduleRegistration';
import { createAuthCommandHost } from '../../src/adapters/authModuleHost';
import { createAuthRuntime } from '../../src/domain/authorization/runtime';
import { FUtil } from '../../src/platform/api';
import type { ExhibitInput } from '../../src/domain/exhibit/access';

type AddInput = ExhibitInput & {
  source: string;
  node: number;
  name: string;
  title?: string;
  version?: string;
  signPolicies?: readonly string[];
};
const injectedApis = new WeakMap<AuthRuntime, NonNullable<ExhibitInput['apis']>>();

/** 平台替身属于测试adapter，不通过已退出生产调用链的runtime.sdk业务方法注入。 */
export function moduleTestRuntime(input: ExhibitInput): AuthRuntime {
  const runtime = createAuthRuntime(input);
  injectedApis.set(runtime, input.apis ?? {});
  return runtime;
}

/** 匹配实际方法/路径后还原原用例参数；未注入的请求只允许已有合成adapter处理。 */
function installModuleTestAdapter(runtime: AuthRuntime): () => void {
  const apis = injectedApis.get(runtime);
  if (!apis) return () => {};
  const previous = FUtil.Axios.defaults.adapter;
  FUtil.Axios.defaults.adapter = async (config) => {
    const url = config.url ?? '';
    let read: ((params: Record<string, unknown>) => Promise<unknown>) | undefined;
    let params: Record<string, unknown> = config.params ?? {};
    if (url === '/v2/nodes' && config.method === 'get') read = apis.nodeList;
    else if (/^\/v2\/nodes\/[^/]+$/u.test(url) && config.method === 'get') {
      read = apis.nodeDetails;
      params = { nodeId: Number(url.split('/').at(-1)) };
    } else if (url === '/v2/resources/types/getInfoByCode' && config.method === 'get') read = apis.typeInfo;
    else if (/^\/v2\/resources\/[^/]+\/versions$/u.test(url) && config.method === 'get') {
      read = apis.resourceVersions;
      params = { ...params, resourceId: url.split('/')[3] };
    } else if (/^\/v2\/resources\/[^/]+$/u.test(url) && config.method === 'get') {
      read = apis.resourceInfo;
      params = { ...params, resourceIdOrName: decodeURIComponent(url.split('/')[3]!) };
    } else if (url === '/v2/presentables/detail' && config.method === 'get') read = apis.presentableDetails;
    else if (url === '/v2/presentables/list' && config.method === 'get') read = apis.presentableList;
    else if (/^\/v2\/presentables\/[^/]+$/u.test(url) && config.method === 'get') {
      read = apis.presentableDetails;
      params = { ...params, presentableId: url.split('/')[3] };
    } else if (url === '/v2/contracts/list' && config.method === 'get') read = apis.contracts;
    else if (url === '/v2/presentables' && config.method === 'post') {
      read = apis.createPresentable;
      params = JSON.parse(config.data);
    }
    if (!read) {
      if (typeof previous === 'function') return previous(config);
      throw new Error('UNEXPECTED_MODULE_TEST_REQUEST');
    }
    return { config, status: 200, statusText: 'OK', headers: {}, data: await read(params) };
  };
  return () => {
    FUtil.Axios.defaults.adapter = previous;
  };
}
/** 返回真实注册后的命令树，便于验证缺参/共享参数及JSON，而非直接调用领域函数。 */
export function moduleTestProgram(runtime: () => AuthRuntime, output: (value: unknown) => void): Command {
  const root = new Command('freelog-cli');
  root.command('exhibit');
  const host = createAuthCommandHost(createModuleRegistrar(root));
  let restore: (() => void) | undefined;
  registerAuthCommands({
    ...host,
    runtime: () => {
      const value = runtime();
      restore = installModuleTestAdapter(value);
      return value;
    },
    output,
  });
  const parseAsync = root.parseAsync.bind(root);
  root.parseAsync = async (...args: Parameters<typeof root.parseAsync>) => {
    try {
      return await parseAsync(...args);
    } finally {
      restore?.();
      restore = undefined;
    }
  };
  return root;
}
export type AddResult = {
  exhibitId: string;
  nodeId: number;
  reused: boolean;
  onlineStatus: number;
  [key: string]: unknown;
};

/** 既有创建场景通过包的正式用户命令验证，保持fixture的原始预期和断言。 */
export async function addExhibit(input: AddInput): Promise<AddResult> {
  let output: unknown;
  const program = moduleTestProgram(
    () => moduleTestRuntime(input),
    (value) => {
      output = value;
    },
  );
  const args = ['exhibit', 'add', input.source, '--node', String(input.node), '--name', input.name];
  if (input.title !== undefined) args.push('--title', input.title);
  if (input.version !== undefined) args.push('--version', input.version);
  if (input.yes) args.push('--yes');
  for (const policy of input.signPolicies ?? []) args.push('--sign-policy', policy);
  await program.parseAsync(args, { from: 'user' });
  return output as AddResult;
}

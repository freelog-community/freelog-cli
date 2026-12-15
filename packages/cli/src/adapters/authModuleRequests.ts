/** 为指定命令执行范围提供可选的 SDK 请求拦截。 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { FUtil } from '../platform/api';

type SdkRequest = typeof FUtil.Request;
type RequestInterceptor = (
  config: Parameters<SdkRequest>[0],
  send: () => ReturnType<SdkRequest>,
) => ReturnType<SdkRequest>;
const invocation = new AsyncLocalStorage<{ intercept: RequestInterceptor | undefined }>();
let installed = false;

/** 规则仅在本次执行内生效，执行结束后同一上下文的延后请求也直接走 SDK。 */
export async function withAuthModuleRequests<T>(run: () => Promise<T>, intercept?: RequestInterceptor): Promise<T> {
  if (intercept) installRequestInterceptor();
  const state = { intercept };
  try {
    return await invocation.run(state, run);
  } finally {
    state.intercept = undefined;
  }
}

/** 只装配一次，共享 SDK 的其它调用保留原参数、结果和异常。 */
function installRequestInterceptor(): void {
  if (installed) return;
  const request = FUtil.Request;
  FUtil.Request = (...args) => {
    const intercept = invocation.getStore()?.intercept;
    return intercept ? intercept(args[0], () => request(...args)) : request(...args);
  };
  installed = true;
}

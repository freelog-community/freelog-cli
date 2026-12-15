/** 授权模块的通用执行上下文：绑定现有账号/环境、共享SDK与统一日志，不含任何签约场景规则。 */
import type { AuthRuntime, JournalSnapshot } from '@freelog-cli/auth-cli';
import { CliError } from '../../core/errors';
import { headlessPrompts, silentReporter } from '../../core/headlessInteraction';
import { publicOperationSnapshot } from '../../local/moduleOperationReference';
import {
  closeRemoteOperation,
  createModuleRemoteOperation,
  listRemoteOperations,
  markRemoteOperationRejected,
  markRemoteOperationSending,
  withRemoteOperationsLock,
} from '../../local/remoteOperations';
import { rawServiceAPI } from '../../platform/api';
import { requireAuth } from '../account/requireAuth';
import { authorizationConsoleUrl } from './browser';
import { getEnv } from '../env';

/** 也供旧恢复入口使用；参数属于宿主适配，绝不传入授权包。 */
export function createAuthRuntime(input: {
  cwd: string;
  homeDir?: string;
  yes?: boolean;
  json?: boolean;
  prompts?: AuthRuntime['prompts'];
  reporter?: AuthRuntime['reporter'];
}): AuthRuntime {
  const env = getEnv();
  if (env === 'prod') {
    throw new CliError(
      `生产环境请到 Freelog Console 办理首次签入展品：${authorizationConsoleUrl(env)}/node`,
      'AUTH_ENV_UNSUPPORTED',
    );
  }
  const account = Object.freeze({ env, userId: requireAuth(input).userId });
  const scope = { ...account, ...(input.homeDir ? { homeDir: input.homeDir } : {}) };
  const assertAccount = () => {
    if (getEnv() !== account.env || requireAuth(input).userId !== account.userId)
      throw new CliError('操作期间账号或环境已变化', 'NODE_CONTEXT_CHANGED');
  };
  // 从磁盘重新获取已验证记录，以字节摘要绑定包给的引用；不将包提供的任意operation当可信磁盘数据。
  const saved = (reference: JournalSnapshot) => {
    assertAccount();
    const current = listRemoteOperations(scope).find(
      (record) => record.operation.operationId === reference.operation.operationId,
    );
    if (!current || current.sha256 !== reference.sha256)
      throw new CliError('核验期间远端操作记录已变化，记录已保留', 'REMOTE_OPERATION_CHANGED');
    return current;
  };
  const runtime: AuthRuntime = {
    account,
    sdk: rawServiceAPI,
    assertAccount,
    yes: input.yes === true,
    prompts: input.prompts ?? headlessPrompts,
    reporter: input.reporter ?? silentReporter,
    journal: {
      withLock: (run) => {
        assertAccount();
        return withRemoteOperationsLock(scope, run);
      },
      list: () => {
        assertAccount();
        return listRemoteOperations(scope).map(publicOperationSnapshot);
      },
      create: (intent) => {
        assertAccount();
        return publicOperationSnapshot(createModuleRemoteOperation(scope, intent));
      },
      sending: (record) => publicOperationSnapshot(markRemoteOperationSending(scope, saved(record))),
      rejected: (record, rejection) =>
        publicOperationSnapshot(markRemoteOperationRejected(scope, saved(record), rejection)),
      close: (record) => closeRemoteOperation(scope, saved(record)),
    },
  };
  return runtime;
}

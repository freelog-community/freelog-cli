/** 授权模块的终端宿主接线：只装配共享参数、输入输出及通用运行上下文。 */
import { AUTH_MODULE_PROTOCOL, type AuthCommandHost, type AuthRuntime } from '@freelog-cli/auth-cli';
import type { Command } from 'commander';
import { readSharedOptions } from '../core/cliArgs';
import { CliError } from '../core/errors';
import { headlessPrompts } from '../core/headlessInteraction';
import { createAuthRuntime } from '../domain/authorization/runtime';
import { resolveCwd } from '../local/context';
import { terminalPrompts } from './terminalInteraction';

/** 装配阶段只建立函数；账户、文件与平台能力延迟到具体命令执行。 */
export function createAuthCommandHost(register: AuthCommandHost['register']): AuthCommandHost {
  const runtime = (command: Command): AuthRuntime => {
    const shared = readSharedOptions(command);
    if (shared.file !== undefined)
      throw new CliError('线上授权命令不接受 --resource', 'NODE_RESOURCE_SELECTOR_UNSUPPORTED');
    return createAuthRuntime({
      cwd: resolveCwd(shared.cwd),
      yes: shared.yes,
      json: shared.json,
      prompts: shared.json ? headlessPrompts : terminalPrompts,
      reporter: {
        log: (value) => console.error(value),
        warn: (value) => console.error(value),
        error: (value) => console.error(value),
      },
    });
  };
  return {
    protocolVersion: AUTH_MODULE_PROTOCOL,
    register,
    options: readSharedOptions,
    runtime,
    output: (value) => console.log(JSON.stringify(value, null, 2)),
  };
}

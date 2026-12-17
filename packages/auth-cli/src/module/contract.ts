/** 内置授权模块的宿主边界。只有执行命令时取运行上下文；包不接收凭据文件或本地工作稿。 */
import type { FServiceAPI } from '@freelog-cli/tools-lib2/node';
import type { Command } from 'commander';
import type { AuthEnv } from '../types.js';

export const AUTH_MODULE_PROTOCOL = 5 as const;
export type AccountScope = Readonly<{ env: AuthEnv; userId: number }>;
export type JournalSnapshot = {
  sha256: string;
  operation: Record<string, unknown> & {
    operationId: string;
    kind: string;
    targetId: string;
    sourceId: string;
    targetType: 1 | 2 | 4;
    env: AuthEnv;
    userId: number;
    state: 'prepared' | 'sending' | 'rejected';
  };
};
/** 存储只接受宿主已有严格schema；新kind需协同升级，不能凭Record类型绕过验证。 */
export interface OperationJournal {
  withLock<T>(run: () => T): T;
  list(): JournalSnapshot[];
  create(intent: Record<string, unknown>): JournalSnapshot;
  sending(record: JournalSnapshot): JournalSnapshot;
  rejected(record: JournalSnapshot, rejection: { ret: number; errCode: number }): JournalSnapshot;
  close(record: JournalSnapshot): void;
}
export interface ModulePrompts {
  isInteractive(): boolean;
  askInput(message: string, channel?: 'stdout' | 'stderr'): Promise<string>;
  selectQuestion(
    message: string,
    choices: readonly { name: string; value: string }[],
    channel?: 'stdout' | 'stderr',
  ): Promise<string>;
  selectMany(
    message: string,
    choices: readonly { name: string; value: string }[],
    channel?: 'stdout' | 'stderr',
  ): Promise<string[]>;
  confirmWrite(preview: string, yes?: boolean, channel?: 'stdout' | 'stderr'): Promise<string>;
}
export interface AuthRuntime {
  readonly account: AccountScope;
  /** 保留完整SDK协议字段；api以同实例FUtil.Request封装路径，认证和环境仍由宿主配置，不支持替换此字段切换传输。 */
  readonly sdk: typeof FServiceAPI;
  /** 每次远端变更和日志收尾前重核，SDK配置仍由同一宿主初始化。 */
  assertAccount(): void;
  readonly journal: OperationJournal;
  readonly prompts: ModulePrompts;
  readonly reporter: { log(message: string): void; warn(message: string): void; error(message: string): void };
  readonly yes: boolean;
}
export interface AuthCommandHost {
  readonly protocolVersion: typeof AUTH_MODULE_PROTOCOL;
  /** 挂载节点由包创建；宿主统一加共享参数及account执行约束，禁止覆盖现有名称/别名。 */
  register(parent: readonly string[], command: Command, options?: { query?: boolean }): void;
  options(command: Command): { yes?: boolean; json?: boolean };
  /** 不可在register或help阶段调用。 */
  runtime(command: Command): AuthRuntime;
  output(value: unknown): void;
}

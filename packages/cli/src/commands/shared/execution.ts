/**
 * 命令装配处声明根执行契约；此处不读取命令名推断业务，也不请求平台或访问本地状态。
 * 组提供继承默认值，查询/恢复/参数预检由所属叶子覆盖。实际锁、恢复和选择能力由program传入。
 */
import type { Command } from 'commander';
import { CliError } from '../../core/errors';

export type CommandExecutionScope = 'author' | 'workspace' | 'collection' | 'account';
export type CommandPreflightContext = {
  command: Command;
  json: boolean;
  interactive: boolean;
  option: (name: string) => unknown;
};
export type CommandExecutionDeclaration = {
  scope?: CommandExecutionScope;
  selector?: 'validate' | 'use-case' | 'reject';
  resourceRejection?: { code: string; message: string };
  query?: 'never' | 'always' | 'json-or-headless';
  pending?: 'block' | 'allow' | 'query';
  selection?: 'none' | 'normal' | 'recovery';
  jsonSelection?: 'allow-menu' | 'explicit';
  earlyExit?: boolean;
  preflight?: (context: CommandPreflightContext) => void;
  /** 只决定本次是否需要本地作者选择，不修改共享声明或跳过环境/账号核验。 */
  selectionWhen?: (context: CommandPreflightContext) => boolean;
};
export type CommandExecutionContract = Required<
  Pick<
    CommandExecutionDeclaration,
    'scope' | 'selector' | 'query' | 'pending' | 'selection' | 'jsonSelection' | 'earlyExit'
  >
> &
  Pick<CommandExecutionDeclaration, 'resourceRejection' | 'preflight' | 'selectionWhen'>;
type ChildDeclarations = { [name: string]: CommandExecutionDeclaration & { children?: ChildDeclarations } };
const declarations = new WeakMap<Command, Readonly<CommandExecutionDeclaration>>();

export const AUTHOR_EXECUTION: Readonly<CommandExecutionDeclaration> = {
  scope: 'author',
  selector: 'validate',
  query: 'never',
  pending: 'block',
  selection: 'normal',
  earlyExit: false,
};
export const WORKSPACE_EXECUTION: Readonly<CommandExecutionDeclaration> = {
  scope: 'workspace',
  selector: 'use-case',
  query: 'never',
  pending: 'block',
  selection: 'none',
  earlyExit: false,
};
export const COLLECTION_EXECUTION: Readonly<CommandExecutionDeclaration> = {
  ...WORKSPACE_EXECUTION,
  scope: 'collection',
};

/** 声明当前装配对象及其直接子命令；错误子名称立即失败，不静默留下缺失声明。 */
export function withCommandExecution<T extends Command>(
  command: T,
  declaration: CommandExecutionDeclaration,
  children: ChildDeclarations = {},
): T {
  declarations.set(command, Object.freeze({ ...declarations.get(command), ...declaration }));
  for (const [name, { children: nested, ...childDeclaration }] of Object.entries(children)) {
    const child = command.commands.find((candidate) => candidate.name() === name);
    if (!child) throw new CliError(`执行契约引用不存在的子命令 ${name}`, 'COMMAND_EXECUTION_INVALID');
    withCommandExecution(child, childDeclaration, nested);
  }
  return command;
}

/** 从外向内合并装配声明；未声明主体或不完整的独立边界必须在动作执行前拒绝。 */
export function commandExecution(command: Command): CommandExecutionContract {
  const chain: Command[] = [];
  for (let current: Command | null = command; current; current = current.parent) chain.unshift(current);
  const contract: CommandExecutionDeclaration = {
    selector: 'use-case',
    query: 'never',
    pending: 'block',
    selection: 'none',
    jsonSelection: 'allow-menu',
    earlyExit: false,
  };
  for (const current of chain) Object.assign(contract, declarations.get(current));
  if (
    !['author', 'workspace', 'collection', 'account'].includes(contract.scope ?? '') ||
    !['validate', 'use-case', 'reject'].includes(contract.selector ?? '') ||
    !['never', 'always', 'json-or-headless'].includes(contract.query ?? '') ||
    !['block', 'allow', 'query'].includes(contract.pending ?? '') ||
    !['none', 'normal', 'recovery'].includes(contract.selection ?? '') ||
    !['allow-menu', 'explicit'].includes(contract.jsonSelection ?? '') ||
    typeof contract.earlyExit !== 'boolean' ||
    (contract.preflight !== undefined && typeof contract.preflight !== 'function') ||
    (contract.selectionWhen !== undefined && typeof contract.selectionWhen !== 'function') ||
    (contract.selector === 'reject' &&
      (!contract.resourceRejection?.code || typeof contract.resourceRejection.message !== 'string')) ||
    (contract.selection !== 'none' && contract.scope !== 'author') ||
    (contract.selection === 'recovery' && !contract.earlyExit)
  )
    throw new CliError('命令缺少有效执行契约，请检查命令装配', 'COMMAND_EXECUTION_INVALID');
  return contract as CommandExecutionContract;
}

/** 共享参数继承只依赖Commander树，不按路径或叶名称推导其语义。 */
export function executionOption(command: Command, name: string): unknown {
  for (let current: Command | null = command; current; current = current.parent) {
    const value = current.getOptionValue(name);
    if (value !== undefined) return value;
  }
  return undefined;
}

/** 混合模板入口在JSON/非TTY仅查询，其余查询属性由拥有者显式声明。 */
export function executionIsQuery(
  contract: CommandExecutionContract,
  json: boolean,
  interactive: boolean | (() => boolean),
): boolean {
  return (
    contract.query === 'always' ||
    (contract.query === 'json-or-headless' &&
      (json || !(typeof interactive === 'function' ? interactive() : interactive)))
  );
}

/** 根未决门禁允许值与纯查询分别表达，保留“非pureQuery但不触发恢复”的现有入口。 */
export function executionAllowsPending(contract: CommandExecutionContract, query: boolean): boolean {
  return contract.pending === 'allow' || (contract.pending === 'query' && query);
}

export type CommandExecutionPorts = {
  validateSelector: (value: string) => void;
  restoreBeforeSelection: () => void;
  assertNoPending: () => void;
  chooseAuthorResource: (recovery: boolean) => Promise<void>;
};

/**
 * 只执行声明中的共同次序：早期参数检查→选择器→独立/恢复早退→前滚/未决保护→作者选择。
 * 回调不在此装配，因而特征测试可核阶段顺序而不触碰平台、凭据或真实项目。
 */
export async function executeCommandContract(
  command: Command,
  isInteractive: () => boolean,
  ports: CommandExecutionPorts,
): Promise<void> {
  const contract = commandExecution(command);
  const option = (name: string) => executionOption(command, name);
  const json = option('json') === true;
  const context: CommandPreflightContext = {
    command,
    option,
    json,
    get interactive() {
      return isInteractive();
    },
  };
  contract.preflight?.(context);
  const selector = option('resource');
  if (contract.selector === 'reject' && selector !== undefined) {
    const rejection = contract.resourceRejection!;
    throw new CliError(rejection.message, rejection.code);
  }
  if (contract.selector === 'validate' && typeof selector === 'string') ports.validateSelector(selector);
  if (contract.earlyExit) {
    if (contract.selection === 'recovery') await ports.chooseAuthorResource(true);
    return;
  }
  const query = executionIsQuery(contract, json, isInteractive);
  if (!query && contract.scope === 'author') ports.restoreBeforeSelection();
  if (!query && !executionAllowsPending(contract, query)) ports.assertNoPending();
  if (contract.selection === 'normal' && (contract.selectionWhen === undefined || contract.selectionWhen(context)))
    await ports.chooseAuthorResource(false);
}

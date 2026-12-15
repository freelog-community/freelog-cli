/**
 * 本地多文件提交日志。主本改动先写 `.txn.json`，随后逐个原子替换；进程中断后
 * 下一次持锁操作按日志前滚到同一个完整状态。当前状态只写身份、工作稿、编号与
 * 未决操作；为不中断旧版本留下的事务，恢复时仍可处理其中的遗留 `index.json` 条目。
 * 本模块不调用平台，也不替调用者获取锁；由 lock.ts 在进入工作区写入前恢复。
 * 这是可恢复的本地前滚，不是跨文件瞬时原子性，更不能回滚已发送的远端请求。
 * 依据：engineering/产品设计/ARCHITECTURE/02-本地状态.md。
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { atomicWriteFile } from '../core/atomicWrite';
import { CliError } from '../core/errors';
import { freelogDir } from './statePaths';

type TransactionEntry = {
  path: string;
  before: string | null;
  beforeSha256: string | null;
  after: string | null;
  afterSha256: string | null;
};

type Transaction = {
  schemaVersion: 1;
  entries: TransactionEntry[];
};

/** 可选摘要将调用者先前观察绑定到日志创建；不是外部编辑器的原子CAS。 */
export type LocalChange = { path: string; content: string | null; expectedBeforeSha256?: string | null };

/** 返回工作区未完成事务日志路径。 */
export function transactionFilePath(cwd: string): string {
  return path.join(freelogDir(cwd), '.txn.json');
}

function sha256(content: string | null): string | null {
  return content === null ? null : createHash('sha256').update(content).digest('hex');
}

function readText(filePath: string): string | null {
  return existsSync(filePath) ? readFileSync(filePath, 'utf8') : null;
}

/**
 * 事务日志只允许描述 `.freelog` 根目录下、由状态层拥有的主本。日志不能保存
 * 绝对路径：工程移动后仍能恢复，且损坏/恶意日志绝不能把恢复操作引到工程外。
 */
function resolveTransactionTarget(cwd: string, entryPath: string, allowLegacyIndex = false): string {
  const root = path.resolve(freelogDir(cwd));
  const allowed =
    (allowLegacyIndex && entryPath === 'index.json') ||
    entryPath === '.sequence' ||
    entryPath === '.pending-operation.json' ||
    /^[1-9]\d*(?:\.version)?\.json$/.test(entryPath);
  if (!allowed || path.isAbsolute(entryPath) || entryPath.includes('/') || entryPath.includes('\\')) {
    throw new CliError('本地事务日志包含不允许的目标', 'LOCAL_TXN_INVALID');
  }
  const target = path.resolve(root, entryPath);
  if (path.dirname(target) !== root) {
    throw new CliError('本地事务日志包含越界目标', 'LOCAL_TXN_INVALID');
  }
  return target;
}

function validateTransaction(cwd: string, raw: unknown): Transaction {
  const value = raw as Partial<Transaction>;
  if (value?.schemaVersion !== 1 || !Array.isArray(value.entries) || value.entries.length === 0) {
    throw new CliError('本地事务日志无效，请先备份 .freelog 后处理', 'LOCAL_TXN_INVALID');
  }
  const targets = new Set<string>();
  for (const entry of value.entries) {
    if (
      !entry ||
      typeof entry.path !== 'string' ||
      (entry.before !== null && typeof entry.before !== 'string') ||
      (entry.after !== null && typeof entry.after !== 'string') ||
      entry.beforeSha256 !== sha256(entry.before) ||
      entry.afterSha256 !== sha256(entry.after)
    ) {
      throw new CliError('本地事务日志校验失败，请先备份 .freelog 后处理', 'LOCAL_TXN_INVALID');
    }
    const target = resolveTransactionTarget(cwd, entry.path, true);
    if (targets.has(target)) {
      throw new CliError('本地事务日志包含重复目标', 'LOCAL_TXN_INVALID');
    }
    targets.add(target);
  }
  return value as Transaction;
}

function applyEntry(cwd: string, entry: TransactionEntry): void {
  const target = resolveTransactionTarget(cwd, entry.path, true);
  const current = readText(target);
  // 前一次恢复可能已写完部分文件；只接受原值或目标值，第三种值可能是用户后来编辑。
  if (current === entry.after) return;
  if (current !== entry.before) {
    throw new CliError(`本地事务与 ${entry.path} 冲突，拒绝猜测覆盖`, 'LOCAL_TXN_CONFLICT');
  }
  if (entry.after === null) {
    if (existsSync(target)) unlinkSync(target);
  } else {
    atomicWriteFile(target, entry.after);
  }
}

/** 持项目锁前滚剩余条目；冲突/坏日志保留现场，不能删日志后重新执行原业务。 */
export function recoverPendingTransaction(cwd: string): void {
  const txnPath = transactionFilePath(cwd);
  if (!existsSync(txnPath)) return;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(txnPath, 'utf8'));
  } catch {
    throw new CliError('本地事务日志无法解析，请先备份 .freelog 后处理', 'LOCAL_TXN_INVALID');
  }
  const transaction = validateTransaction(cwd, raw);
  for (const entry of transaction.entries) applyEntry(cwd, entry);
  unlinkSync(txnPath);
}

/**
 * 在已持有项目锁时提交一组主本改动。所有目标必须位于 `.freelog` 内，防止
 * 状态层把事务日志用于工作区任意文件。
 */
export function commitLocalTransaction(cwd: string, changes: readonly LocalChange[]): void {
  if (changes.length === 0) return;
  const root = path.resolve(freelogDir(cwd));
  const paths = new Set<string>();
  const entries = changes
    .map((change) => {
      const target = path.resolve(change.path);
      if (path.dirname(target) !== root || paths.has(target)) {
        throw new CliError('本地事务目标无效', 'LOCAL_TXN_INVALID');
      }
      const relativePath = path.basename(target);
      // 复用恢复路径的白名单，提交方也不能创建一份永远无法恢复的日志。
      resolveTransactionTarget(cwd, relativePath);
      paths.add(target);
      const beforeBytes = existsSync(target) ? readFileSync(target) : null;
      const before = beforeBytes?.toString('utf8') ?? null;
      const observedSha256 = beforeBytes === null ? null : createHash('sha256').update(beforeBytes).digest('hex');
      if (change.expectedBeforeSha256 !== undefined && observedSha256 !== change.expectedBeforeSha256) {
        throw new CliError(`本地事务与 ${relativePath} 冲突，拒绝猜测覆盖`, 'LOCAL_TXN_CONFLICT');
      }
      return {
        path: relativePath,
        before,
        beforeSha256: sha256(before),
        after: change.content,
        afterSha256: sha256(change.content),
      };
    })
    .filter((entry) => entry.before !== entry.after);
  if (entries.length === 0) return;
  // 先保存完整恢复依据，才能开始逐个替换；后续任一步失败都由下一次持锁入口继续前滚。
  atomicWriteFile(transactionFilePath(cwd), `${JSON.stringify({ schemaVersion: 1, entries }, null, 2)}\n`);
  for (const entry of entries) applyEntry(cwd, entry);
  unlinkSync(transactionFilePath(cwd));
}

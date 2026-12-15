/**
 * 工作区锁、init目标锁及账号日志锁的共同互斥机制；重入范围是同一异步调用链，不是整个进程。
 * 工作区锁进入回调前恢复 transaction.ts；账号文件锁不触碰任何工程事务。
 * 锁只协调遵守本协议的CLI写入，不能阻止外部编辑器或平台另一客户端修改数据。
 * 人工处理遗留锁须先核持有者；无法证明进程死亡或存在reclaim标记时保留，不按锁龄强删。
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import {
  realpathSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
  fsyncSync,
} from 'node:fs';
import path from 'node:path';
import { CliError } from '../core/errors';
import { freelogDir } from './statePaths';
import { recoverPendingTransaction } from './transaction';

export type ProjectLock = { release: () => void };
type LockMetadata = { pid: number; startedAt: string; command: string };
/**
 * 只允许同一条异步调用链重入。不能按 pid 判定：同一 Node 进程中的
 * Promise.all 仍是并发写，必须得到 PROJECT_LOCKED，而不是共享临界区。
 */
const lockContext = new AsyncLocalStorage<Set<string>>();

/** 只读取当前异步链是否持有此文件锁；不创建目录、不探测锁文件，也不把同进程其他调用视作重入。 */
export function isLocalFileLockHeld(filePath: string): boolean {
  return lockContext.getStore()?.has(`file:${path.resolve(filePath)}`) ?? false;
}

/** 返回工作区的瞬态锁路径。 */
export function lockFilePath(cwd: string): string {
  return path.join(freelogDir(cwd), '.lock');
}

/** `init` 的目标可能还不存在，故锁必须放在其父目录而不是目标内。 */
export function initLockFilePath(targetDir: string): string {
  const absolute = path.resolve(targetDir);
  return path.join(path.dirname(absolute), `.${path.basename(absolute)}.freelog-init.lock`);
}

/** 按指定文件互斥账号日志；不按cwd隔离，也不恢复工作区事务。 */
export function withLocalFileLock<T>(filePath: string, command: string, fn: () => T): T {
  const key = `file:${path.resolve(filePath)}`;
  if (lockContext.getStore()?.has(key)) return fn();
  const lock = acquireLockFile(filePath, command);
  const context = new Set(lockContext.getStore());
  context.add(key);
  return lockContext.run(context, () => {
    try {
      const result = fn();
      if (result && typeof (result as unknown as Promise<unknown>).then === 'function') {
        return (result as unknown as Promise<unknown>).finally(() => lock.release()) as T;
      }
      lock.release();
      return result;
    } catch (error) {
      lock.release();
      throw error;
    }
  });
}

function readMetadata(filePath: string): LockMetadata | undefined {
  try {
    const value = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<LockMetadata>;
    return typeof value.pid === 'number' && typeof value.startedAt === 'string' && typeof value.command === 'string'
      ? (value as LockMetadata)
      : undefined;
  } catch {
    return undefined;
  }
}

function isProcessAlive(pid: number): boolean | undefined {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'ESRCH' ? false : undefined;
  }
}

/** 原子获取锁；仅能确认 owner 已退出时自动删除遗留锁。 */
function acquireLockFile(filePath: string, command: string): ProjectLock {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const reclaimPath = `${filePath}.reclaim`;
  const recoveryBlocked = () =>
    new CliError(`锁正在回收或存在未完成回收标记，已保留；请先核对 ${reclaimPath}`, 'PROJECT_LOCKED');
  // 不递归回收回收锁：进程中断后必须保守保留，不能再次猜测并删除另一回收者的互斥。
  if (existsSync(reclaimPath)) throw recoveryBlocked();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let fd: number | undefined;
    try {
      fd = openSync(filePath, 'wx');
      const metadata: LockMetadata = { pid: process.pid, startedAt: new Date().toISOString(), command };
      writeFileSync(fd, `${JSON.stringify(metadata)}\n`, 'utf8');
      fsyncSync(fd);
      closeSync(fd);
      fd = undefined;
      let released = false;
      return {
        release() {
          if (!released) {
            released = true;
            if (existsSync(filePath)) unlinkSync(filePath);
          }
        },
      };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') throw error;
      const metadata = readMetadata(filePath);
      if (metadata && isProcessAlive(metadata.pid) === false && attempt === 0) {
        let reclaimFd: number | undefined;
        try {
          try {
            reclaimFd = openSync(reclaimPath, 'wx');
          } catch (reclaimError) {
            if ((reclaimError as NodeJS.ErrnoException).code === 'EEXIST') throw recoveryBlocked();
            throw reclaimError;
          }
          const reclaimMetadata: LockMetadata = {
            pid: process.pid,
            startedAt: new Date().toISOString(),
            command: `reclaim:${command}`,
          };
          writeFileSync(reclaimFd, `${JSON.stringify(reclaimMetadata)}\n`, 'utf8');
          fsyncSync(reclaimFd);
          // 死PID判断发生在回收互斥之前；取得互斥后必须重读，不能删除后来取得的新活锁。
          const current = readMetadata(filePath);
          if (!current || isProcessAlive(current.pid) !== false) {
            const holder = current ? `（pid ${current.pid}，${current.command}）` : '';
            throw new CliError(`锁的当前持有者不能确认已退出，已保留${holder}`, 'PROJECT_LOCKED');
          }
          unlinkSync(filePath);
        } finally {
          if (reclaimFd !== undefined) {
            closeSync(reclaimFd);
            unlinkSync(reclaimPath);
          }
        }
        continue;
      }
      const holder = metadata ? `（pid ${metadata.pid}，${metadata.command}）` : '';
      throw new CliError(`工程正在被另一进程写入${holder}`, 'PROJECT_LOCKED');
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }
  throw new CliError('工程正在被另一进程写入', 'PROJECT_LOCKED');
}

/** 原子获取工作区状态锁。 */
export function acquireProjectLock(cwd: string, command = 'local-write'): ProjectLock {
  return acquireLockFile(lockFilePath(cwd), command);
}

/** 原子获取 init 目标锁；目标不存在时也不会创建 `.freelog/`。 */
export function acquireInitLock(targetDir: string): ProjectLock {
  return acquireLockFile(initLockFilePath(targetDir), 'init');
}

/** 锁内恢复事务再执行写入；仅同一异步调用链嵌套重入，独立并发调用仍互斥。 */
export function withProjectLock<T>(cwd: string, fn: () => T, command?: string): T {
  let key: string;
  try {
    key = realpathSync(cwd);
  } catch (error) {
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw error;
    key = path.resolve(cwd);
  }
  if (lockContext.getStore()?.has(key)) {
    return fn();
  }
  const lock = acquireProjectLock(cwd, command);
  const parent = lockContext.getStore();
  const context = new Set(parent);
  context.add(key);
  return lockContext.run(context, () => {
    try {
      recoverPendingTransaction(cwd);
      const result = fn();
      if (result && typeof (result as unknown as Promise<unknown>).then === 'function') {
        return (result as unknown as Promise<unknown>).finally(() => lock.release()) as T;
      }
      lock.release();
      return result;
    } catch (error) {
      lock.release();
      throw error;
    }
  });
}

/**
 * 以目标绝对路径区分 init；同一调用链可重入，不同异步链仍严格互斥。
 * 这把锁覆盖“再次确认目录为空 → staging → 提交”的整个窗口。
 */
export function withInitLock<T>(targetDir: string, fn: () => T): T {
  const key = `init:${path.resolve(targetDir)}`;
  if (lockContext.getStore()?.has(key)) {
    return fn();
  }
  const lock = acquireInitLock(targetDir);
  const parent = lockContext.getStore();
  const context = new Set(parent);
  context.add(key);
  return lockContext.run(context, () => {
    try {
      const result = fn();
      if (result && typeof (result as unknown as Promise<unknown>).then === 'function') {
        return (result as unknown as Promise<unknown>).finally(() => lock.release()) as T;
      }
      lock.release();
      return result;
    } catch (error) {
      lock.release();
      throw error;
    }
  });
}

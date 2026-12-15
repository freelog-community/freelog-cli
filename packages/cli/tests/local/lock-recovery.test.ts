import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withLocalFileLock } from '../../src/local/lock';

const directories: string[] = [];
const deadPid = 2147483000;

function staleLock() {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'freelog-lock-recovery-'));
  directories.push(directory);
  const file = path.join(directory, '.lock');
  writeFileSync(file, JSON.stringify({ pid: deadPid, startedAt: '2026-10-28T00:00:00.000Z', command: 'dead-owner' }));
  return file;
}

function deadOwnerError() {
  return Object.assign(new Error('Synthetic dead owner'), { code: 'ESRCH' });
}

afterEach(() => {
  vi.restoreAllMocks();
  directories.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true }));
});

describe('死PID锁回收的竞争边界', () => {
  it('旧死亡判断后另一写入已持有新锁，不得删除该活锁或同时进入', async () => {
    const file = staleLock();
    const realKill = process.kill.bind(process);
    let injected = false;
    let releaseSecond: (() => void) | undefined;
    let second: Promise<void> | undefined;
    let firstEntered = false;
    let secondEntered = false;
    vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
      if (pid !== deadPid) return realKill(pid, signal);
      if (!injected) {
        injected = true;
        // Deterministic interleaving: B reclaims after A read the dead owner but before A unlinks.
        second = withLocalFileLock(file, 'second-live-writer', () => {
          secondEntered = true;
          return new Promise<void>((resolve) => {
            releaseSecond = resolve;
          });
        });
      }
      throw deadOwnerError();
    });
    try {
      expect(() => withLocalFileLock(file, 'first-writer', () => (firstEntered = true))).toThrowError(
        expect.objectContaining({ code: 'PROJECT_LOCKED' }),
      );
      expect(firstEntered).toBe(false);
      expect(secondEntered).toBe(true);
      expect(JSON.parse(readFileSync(file, 'utf8')).command).toBe('second-live-writer');
      expect(existsSync(`${file}.reclaim`)).toBe(false);
    } finally {
      releaseSecond?.();
      await second;
    }
    expect(withLocalFileLock(file, 'after-second-exits', () => 'acquired')).toBe('acquired');
  });

  it('回收互斥持有期间另一回收者不能进入，原回收者可独占完成', () => {
    const file = staleLock();
    const realKill = process.kill.bind(process);
    let checks = 0;
    let competingError: unknown;
    let competitorEntered = false;
    vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
      if (pid !== deadPid) return realKill(pid, signal);
      checks += 1;
      if (checks === 2) {
        try {
          withLocalFileLock(file, 'competing-reclaimer', () => (competitorEntered = true));
        } catch (error) {
          competingError = error;
        }
      }
      throw deadOwnerError();
    });
    expect(withLocalFileLock(file, 'owner-reclaimer', () => 'acquired')).toBe('acquired');
    expect(checks).toBeGreaterThanOrEqual(2);
    expect(competitorEntered).toBe(false);
    expect(competingError).toMatchObject({ code: 'PROJECT_LOCKED' });
    expect(existsSync(file)).toBe(false);
    expect(existsSync(`${file}.reclaim`)).toBe(false);
  });

  it.each([true, false])('遗留reclaim标记保守拒绝，不再回收该标记（主锁存在：%s）', (keepMain) => {
    const file = staleLock();
    if (!keepMain) rmSync(file);
    const marker = `${file}.reclaim`;
    const bytes = JSON.stringify({
      pid: deadPid,
      startedAt: '2026-10-28T00:00:00.000Z',
      command: 'interrupted-reclaim',
    });
    writeFileSync(marker, bytes);
    vi.spyOn(process, 'kill').mockImplementation(() => {
      throw deadOwnerError();
    });
    let entered = false;
    expect(() => withLocalFileLock(file, 'must-not-enter', () => (entered = true))).toThrowError(/回收/);
    expect(entered).toBe(false);
    expect(readFileSync(marker, 'utf8')).toBe(bytes);
    expect(existsSync(file)).toBe(keepMain);
  });

  it('没有竞争时回收已确认死亡的主锁，未知存活状态则保留原锁', () => {
    const file = staleLock();
    vi.spyOn(process, 'kill').mockImplementation(() => {
      throw deadOwnerError();
    });
    expect(withLocalFileLock(file, 'single-reclaimer', () => 'acquired')).toBe('acquired');
    expect(existsSync(`${file}.reclaim`)).toBe(false);
    writeFileSync(
      file,
      JSON.stringify({ pid: deadPid, startedAt: '2026-10-28T00:00:00.000Z', command: 'unknown-owner' }),
    );
    const before = readFileSync(file, 'utf8');
    vi.mocked(process.kill).mockImplementation(() => {
      throw Object.assign(new Error('Synthetic access denied'), { code: 'EPERM' });
    });
    expect(() => withLocalFileLock(file, 'must-not-reclaim', () => undefined)).toThrowError(
      expect.objectContaining({ code: 'PROJECT_LOCKED' }),
    );
    expect(readFileSync(file, 'utf8')).toBe(before);
    expect(existsSync(`${file}.reclaim`)).toBe(false);
  });
});

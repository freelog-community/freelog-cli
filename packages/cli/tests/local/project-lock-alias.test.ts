/** 目录别名仅统一同链重入身份；不得让独立异步链绕过同一个物理锁。 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { withProjectLock } from '../../src/local/lock';
let cwd: string, alias: string;
beforeEach(() => {
  cwd = mkdtempSync(path.join(os.tmpdir(), 'freelog-lock-alias-'));
  alias = path.join(cwd, 'alias');
  symlinkSync(cwd, alias, 'junction');
});
afterEach(() => rmSync(cwd, { recursive: true, force: true }));

it('alias与realpath在同一调用链重入，不尝试重复获取物理锁', () => {
  expect(withProjectLock(alias, () => withProjectLock(cwd, () => 'same-project'))).toBe('same-project');
});
it('不同异步链经alias和realpath访问仍互斥，结束后才能重新获取', async () => {
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  const holding = withProjectLock(alias, async () => {
    await barrier;
  });
  try {
    expect(() => withProjectLock(cwd, () => 'must not run')).toThrowError(
      expect.objectContaining({ code: 'PROJECT_LOCKED' }),
    );
  } finally {
    release();
    await holding;
  }
  expect(withProjectLock(cwd, () => 'released')).toBe('released');
});
it('尚不存在的工程保留原绝对路径创建行为', () => {
  const fresh = path.join(cwd, 'fresh');
  expect(
    withProjectLock(fresh, () => {
      mkdirSync(path.join(fresh, 'ordinary'), { recursive: true });
      return true;
    }),
  ).toBe(true);
});

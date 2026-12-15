import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CliError } from '../../../src/core/errors';
import { initProject } from '../../../src/domain/init/scaffold';

const fault = vi.hoisted(() => ({ before: undefined as undefined | ((from: string, to: string) => void) }));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return {
    ...fs,
    renameSync: (from: string, to: string) => {
      fault.before?.(String(from), String(to));
      fs.renameSync(from, to);
    },
  };
});

describe('init提交journal与精确逆序回滚（真实fs，限界rename故障）', () => {
  let root: string, target: string, staging: string;
  beforeEach(() => {
    fault.before = undefined;
    root = mkdtempSync(path.join(tmpdir(), 'freelog-init-commit-'));
    target = path.join(root, 'target');
    mkdirSync(target);
  });
  afterEach(() => {
    fault.before = undefined;
    rmSync(root, { recursive: true, force: true });
  });
  const run = (duringTemplate?: () => void, shortcut: 'theme' | 'widget' = 'theme') =>
    initProject({
      cwd: target,
      shortcut,
      template: 'vite-vue',
      yes: true,
      templateSource: async ({ targetDir }) => {
        staging = targetDir;
        writeFileSync(path.join(staging, 'a.txt'), 'template-a');
        writeFileSync(path.join(staging, 'b.txt'), 'template-b');
        duringTemplate?.();
      },
    });
  function auth() {
    mkdirSync(path.join(target, '.freelog'));
    writeFileSync(path.join(target, '.freelog/auth'), 'original auth bytes\r\n');
  }
  function forward(from: string, to: string) {
    return from.startsWith(`${staging}${path.sep}`) && to.startsWith(`${target}${path.sep}`);
  }

  it.each(['theme', 'widget'] as const)('%s允许前置锁留下的空状态容器，并创建完整身份', async (shortcut) => {
    mkdirSync(path.join(target, '.freelog'));
    const identity = await run(undefined, shortcut);
    expect(identity.typeCode).toBe(shortcut === 'theme' ? 'RT001' : 'RT002');
    expect(existsSync(path.join(target, '.freelog/1.json'))).toBe(true);
    expect(existsSync(path.join(target, '.freelog/.sequence'))).toBe(true);
    expect(readFileSync(path.join(target, 'a.txt'), 'utf8')).toBe('template-a');
  });

  it.each(['empty', 'auth'] as const)('等待下载时%s初始容器新增或移除auth，保留提交时的选择器状态', async (initial) => {
    mkdirSync(path.join(target, '.freelog'));
    if (initial === 'auth') writeFileSync(path.join(target, '.freelog/auth'), 'before logout');
    await run(() => {
      if (initial === 'auth') unlinkSync(path.join(target, '.freelog/auth'));
      else writeFileSync(path.join(target, '.freelog/auth'), 'new selector\r\n');
    });
    if (initial === 'auth') expect(existsSync(path.join(target, '.freelog/auth'))).toBe(false);
    else expect(readFileSync(path.join(target, '.freelog/auth'), 'utf8')).toBe('new selector\r\n');
    expect(existsSync(path.join(target, '.freelog/1.json'))).toBe(true);
  });

  it('最初空根目录在等待期收到唯一auth时合并身份，不覆盖新登录', async () => {
    await run(() => auth());
    expect(readFileSync(path.join(target, '.freelog/auth'), 'utf8')).toBe('original auth bytes\r\n');
    expect(existsSync(path.join(target, '.freelog/1.json'))).toBe(true);
  });

  it.each(['unknown', '1.json', '.sequence', '.transaction.json', '.lock'])(
    '初始状态包含%s时拒绝，保留未知内容',
    async (entry) => {
      mkdirSync(path.join(target, '.freelog'));
      writeFileSync(path.join(target, '.freelog', entry), 'external bytes');
      await expect(run()).rejects.toMatchObject({ code: 'INIT_TARGET_NOT_EMPTY' });
      expect(readFileSync(path.join(target, '.freelog', entry), 'utf8')).toBe('external bytes');
      expect(readdirSync(target)).toEqual(['.freelog']);
    },
  );

  it.each(['unknown', '1.json', '.sequence', '.transaction.json', '.lock'])(
    '等待期初始容器出现%s时拒绝且不清理外部内容',
    async (entry) => {
      mkdirSync(path.join(target, '.freelog'));
      await expect(
        run(() => writeFileSync(path.join(target, '.freelog', entry), 'concurrent bytes')),
      ).rejects.toMatchObject({ code: 'INIT_TARGET_CHANGED' });
      expect(readFileSync(path.join(target, '.freelog', entry), 'utf8')).toBe('concurrent bytes');
      expect(readdirSync(path.join(target, '.freelog'))).toEqual([entry]);
      expect(readdirSync(root)).toEqual(['target']);
    },
  );

  it.each(['empty', 'auth'] as const)('模板等待期%s容器旁出现根目录业务文件时拒绝，不混入模板', async (initial) => {
    if (initial === 'auth') auth();
    else mkdirSync(path.join(target, '.freelog'));
    await expect(run(() => writeFileSync(path.join(target, 'user.txt'), 'user content'))).rejects.toMatchObject({
      code: 'INIT_TARGET_CHANGED',
    });
    expect(readFileSync(path.join(target, 'user.txt'), 'utf8')).toBe('user content');
    expect(existsSync(path.join(target, 'a.txt'))).toBe(false);
    expect(existsSync(path.join(target, '.freelog/1.json'))).toBe(false);
  });

  it.each(['root', 'state', 'during-state'] as const)('%s为目录链接时拒绝，不修改链接指向', async (where) => {
    const external = path.join(root, 'external');
    mkdirSync(external);
    if (where === 'root') {
      rmSync(target, { recursive: true });
      symlinkSync(external, target, 'junction');
    } else if (where === 'state') symlinkSync(external, path.join(target, '.freelog'), 'junction');
    else mkdirSync(path.join(target, '.freelog'));
    await expect(
      run(
        where === 'during-state'
          ? () => {
              rmSync(path.join(target, '.freelog'), { recursive: true });
              symlinkSync(external, path.join(target, '.freelog'), 'junction');
            }
          : undefined,
      ),
    ).rejects.toMatchObject({ code: where === 'during-state' ? 'INIT_TARGET_CHANGED' : 'INIT_TARGET_NOT_EMPTY' });
    expect(readdirSync(external)).toEqual([]);
  });

  it.each([1, 2, 3, 4, 5])('空状态容器第%s次提交移动失败，精确恢复空容器而非删除它', async (at) => {
    mkdirSync(path.join(target, '.freelog'));
    let count = 0;
    fault.before = (from, to) => {
      if (forward(from, to) && ++count === at) throw new Error('synthetic empty-state commit failure');
    };
    await expect(run()).rejects.toMatchObject({ code: 'INIT_COMMIT_FAILED' });
    expect(readdirSync(target)).toEqual(['.freelog']);
    expect(readdirSync(path.join(target, '.freelog'))).toEqual([]);
    expect(readdirSync(root)).toEqual(['target']);
  });

  it('普通已有项目接入空状态容器，保留所有业务文件', async () => {
    mkdirSync(path.join(target, '.freelog'));
    writeFileSync(path.join(target, 'artifact.mp4'), 'existing artifact');
    writeFileSync(path.join(target, 'source.txt'), 'existing source');
    await initProject({
      cwd: target,
      typeCode: 'VIDEO',
      artifact: 'artifact.mp4',
      yes: true,
      typeValidator: async (code) => ({ code, name: '视频', isTerminate: true, status: 1, subjectType: 1 }),
    });
    expect(readFileSync(path.join(target, 'artifact.mp4'), 'utf8')).toBe('existing artifact');
    expect(readFileSync(path.join(target, 'source.txt'), 'utf8')).toBe('existing source');
    expect(existsSync(path.join(target, '.freelog/1.json'))).toBe(true);
  });

  it.each([1, 2, 3, 4])('空目标第%s次提交rename失败后完整恢复空目录，无身份/模板/staging/锁', async (at) => {
    let count = 0;
    fault.before = (from, to) => {
      if (forward(from, to) && ++count === at) throw new Error('synthetic rename failure');
    };
    await expect(run()).rejects.toMatchObject({ code: 'INIT_COMMIT_FAILED' });
    expect(existsSync(target)).toBe(true);
    expect(readdirSync(target)).toEqual([]);
    expect(readdirSync(root)).toEqual(['target']);
  });

  it.each([2, 3, 4, 5])('仅auth目标第%s次提交失败逆序回滚.sequence/1.json并保留auth原字节', async (at) => {
    auth();
    let count = 0;
    fault.before = (from, to) => {
      if (forward(from, to) && ++count === at) throw new Error('synthetic rename failure');
    };
    await expect(run()).rejects.toMatchObject({ code: 'INIT_COMMIT_FAILED' });
    expect(readdirSync(target)).toEqual(['.freelog']);
    expect(readdirSync(path.join(target, '.freelog'))).toEqual(['auth']);
    expect(readFileSync(path.join(target, '.freelog/auth'), 'utf8')).toBe('original auth bytes\r\n');
    expect(readdirSync(root)).toEqual(['target']);
  });

  it('受控冲突原码保留，回滚本次已移动文件但不删目标第三方新增文件', async () => {
    let count = 0;
    fault.before = (from, to) => {
      if (forward(from, to) && ++count === 2) {
        writeFileSync(path.join(target, 'user.txt'), 'unknown user content');
        throw new CliError('synthetic conflict', 'INIT_TARGET_CHANGED');
      }
    };
    await expect(run()).rejects.toMatchObject({ code: 'INIT_TARGET_CHANGED' });
    expect(readdirSync(target)).toEqual(['user.txt']);
    expect(readFileSync(path.join(target, 'user.txt'), 'utf8')).toBe('unknown user content');
    expect(existsSync(staging)).toBe(false);
  });

  it.each(['modified', 'replaced', 'added', 'staging-added', 'rollback-failed'] as const)(
    '%s导致回滚无法确认时保留当前用户数据与staging，不伪报恢复',
    async (change) => {
      let count = 0;
      fault.before = (from, to) => {
        if (
          change === 'rollback-failed' &&
          from.startsWith(`${target}${path.sep}`) &&
          to.startsWith(`${staging}${path.sep}`)
        )
          throw new Error('synthetic rollback blocked');
        if (forward(from, to) && ++count === 2) {
          if (change === 'modified') writeFileSync(path.join(target, '.freelog/1.json'), 'external modified identity');
          if (change === 'replaced') {
            const file = path.join(target, '.freelog/1.json');
            const content = readFileSync(file);
            renameSync(file, path.join(root, 'external-original'));
            writeFileSync(file, content);
          }
          if (change === 'added') writeFileSync(path.join(target, '.freelog/unknown'), 'external new content');
          if (change === 'staging-added') writeFileSync(path.join(staging, 'unknown'), 'external staging content');
          throw new Error('synthetic commit blocked');
        }
      };
      const result = run();
      await expect(result).rejects.toMatchObject({ code: 'INIT_ROLLBACK_INCOMPLETE' });
      expect(existsSync(staging)).toBe(true);
      if (change === 'modified')
        expect(readFileSync(path.join(target, '.freelog/1.json'), 'utf8')).toBe('external modified identity');
      if (change === 'replaced')
        expect(readFileSync(path.join(target, '.freelog/1.json'))).toEqual(
          readFileSync(path.join(root, 'external-original')),
        );
      if (change === 'added')
        expect(readFileSync(path.join(target, '.freelog/unknown'), 'utf8')).toBe('external new content');
      if (change === 'staging-added')
        expect(readFileSync(path.join(staging, 'unknown'), 'utf8')).toBe('external staging content');
      expect(readdirSync(root).some((name) => name.endsWith('.lock'))).toBe(false);
    },
  );

  it('接入已有项目提交失败不移动或清理业务文件及auth', async () => {
    auth();
    writeFileSync(path.join(target, 'artifact.mp4'), 'existing project artifact');
    fault.before = (_from, to) => {
      if (to === path.join(target, '.freelog/1.json')) throw new Error('synthetic identity commit blocked');
    };
    await expect(
      initProject({
        cwd: target,
        typeCode: 'VIDEO',
        artifact: 'artifact.mp4',
        yes: true,
        typeValidator: async (code) => ({ code, name: '视频', isTerminate: true, status: 1, subjectType: 1 }),
      }),
    ).rejects.toMatchObject({ code: 'INIT_COMMIT_FAILED' });
    expect(readFileSync(path.join(target, 'artifact.mp4'), 'utf8')).toBe('existing project artifact');
    expect(readFileSync(path.join(target, '.freelog/auth'), 'utf8')).toBe('original auth bytes\r\n');
    expect(readdirSync(path.join(target, '.freelog'))).toEqual(['auth']);
  });

  it('新目标原子rename故障不创建半份目标，清理本次staging', async () => {
    rmSync(target, { recursive: true });
    fault.before = (_from, to) => {
      if (to === target) throw new Error('synthetic atomic rename blocked');
    };
    await expect(run()).rejects.toMatchObject({ code: 'INIT_COMMIT_FAILED' });
    expect(existsSync(target)).toBe(false);
    expect(readdirSync(root)).toEqual([]);
  });
});

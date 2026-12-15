import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../../../../src/bin/program';
import * as tty from '../../../../src/core/tty';
import * as showDomain from '../../../../src/domain/resource/version/show';
import { createIdentity } from '../../../../src/local/identity';
import { draftFilePath, writeDraft } from '../../../../src/local/draft';
import { createPendingVersionSubmit } from '../../../../src/local/pendingOperation';

describe('T5.2 show --local 与 discard', () => {
  let cwd: string;

  beforeEach(() => {
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-t52-'));
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'res_clip',
      name: 'clip',
      typeCode: 'VIDEO',
      filePath: 'clip.mp4',
    });
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('version show --local 不打版本接口', async () => {
    writeDraft(cwd, 1, {
      fileSha1: 'abc12345',
      filename: 'a.mp4',
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    const showOnline = vi.spyOn(showDomain, 'showOnline');
    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });

    const code = await runCli(['version', 'show', '--local', '--cwd', cwd, '--env', 'test']);

    expect(code).toBe(0);
    expect(logs.join('\n')).toContain('这是本地未提交的版本工作稿');
    expect(logs.join('\n')).toContain('abc12345');
    expect(showOnline).toHaveBeenCalledTimes(0);
  });

  it('version draft discard 没稿退出 0', async () => {
    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    const code = await runCli(['version', 'draft', 'discard', '--cwd', cwd, '--env', 'test']);
    expect(code).toBe(0);
    expect(logs.join('\n')).toContain('没有工作稿');
  });

  it('结果未知时阻断新的业务写，但仍允许只读 show', async () => {
    writeDraft(cwd, 1, { fileSha1: 'sha-pending', filename: 'video.mp4' });
    createPendingVersionSubmit({
      cwd,
      resourceN: 1,
      resourceId: 'res_clip',
      env: 'test',
      version: '1.0.0',
      fileSha1: 'sha-pending',
      draftSha256: createHash('sha256')
        .update(readFileSync(draftFilePath(cwd, 1)))
        .digest('hex'),
    });
    let stderr = '';
    const writeCode = await runCli(['version', 'draft', 'discard', '--cwd', cwd, '--env', 'test'], {
      writeErr: (text) => {
        stderr += text;
      },
    });
    expect(writeCode).toBe(6);
    expect(stderr).toContain('resource recover');

    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    const readCode = await runCli(['version', 'show', '--local', '--cwd', cwd, '--env', 'test']);
    expect(readCode).toBe(0);
    expect(logs.join('\n')).toContain('这是本地未提交的版本工作稿');
  });

  it('有稿时非交互 discard 必须 --yes，TTY 取消保持工作稿', async () => {
    writeDraft(cwd, 1, { fileSha1: 'keep', filename: 'keep.mp4' });
    let stderr = '';
    const nonInteractiveCode = await runCli(['version', 'draft', 'discard', '--cwd', cwd, '--env', 'test'], {
      writeErr: (text) => {
        stderr += text;
      },
    });
    expect(nonInteractiveCode).toBe(2);
    expect(stderr).toContain('--yes');
    expect(existsSync(draftFilePath(cwd, 1))).toBe(true);

    vi.spyOn(tty, 'isInteractive').mockReturnValue(true);
    vi.spyOn(tty, 'confirmQuestion').mockResolvedValue(false);
    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    let cancelledErr = '';
    const cancelledCode = await runCli(['version', 'draft', 'discard', '--cwd', cwd, '--env', 'test'], {
      writeErr: (text) => {
        cancelledErr += text;
      },
    });
    expect(cancelledCode).toBe(0);
    expect(cancelledErr).toBe('');
    expect(logs.join('\n')).toContain('已取消');
    expect(existsSync(draftFilePath(cwd, 1))).toBe(true);
  });

  it('多资源的非交互现有资源命令在调用领域层前要求 --resource', async () => {
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'res_second',
      name: 'second',
      title: '第二资源',
      typeCode: 'VIDEO',
      filePath: 'second.mp4',
    });
    let stderr = '';
    const code = await runCli(['status', '--yes', '--cwd', cwd, '--env', 'test'], {
      writeErr: (text) => {
        stderr += text;
      },
    });
    expect(code).toBe(2);
    expect(stderr).toContain('非交互调用请使用 --resource 指定资源');
    expect(stderr).toContain('file:1.json');
    expect(stderr).toContain('file:2.json');
    expect(stderr).not.toContain('第二资源');
  });

  it('多份状态的非交互提示给出人和 AI 都可用的资源选择器', async () => {
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'res_cover',
      resourceName: 'alice/cover',
      name: 'cover',
      title: '封面',
      typeCode: 'IMAGE',
      filePath: 'cover.jpg',
    });
    let stderr = '';
    const code = await runCli(['status', '--yes', '--cwd', cwd, '--env', 'test'], {
      writeErr: (text) => {
        stderr += text;
      },
    });
    expect(code).toBe(2);
    expect(stderr).toContain('id:res_clip');
    expect(stderr).not.toContain('name:clip');
    expect(stderr).toContain('name:alice/cover');
    expect(stderr).not.toContain('title:封面');
    expect(stderr).toContain('artifact:clip.mp4');
    expect(stderr).toContain('file:1.json');
  });

  it('通过 artifact: 选择同目录中的目标资源，而不是将它当成本次上传路径', async () => {
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'res_cover',
      name: 'cover',
      title: '封面',
      typeCode: 'IMAGE',
      filePath: 'cover.jpg',
    });
    writeDraft(cwd, 2, { fileSha1: 'cover-sha', filename: 'cover.jpg', fromVersion: '1.0.0' });
    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });

    const code = await runCli([
      'version',
      'show',
      '--local',
      '--resource',
      'artifact:cover.jpg',
      '--cwd',
      cwd,
      '--env',
      'test',
    ]);

    expect(code).toBe(0);
    expect(logs.join('\n')).toContain('cover-sha');
  });

  it('孤儿工作稿在任何资源命令调用平台前停止', async () => {
    writeFileSync(path.join(cwd, '.freelog', '2.version.json'), JSON.stringify({ schemaVersion: 1 }));
    let stderr = '';
    const code = await runCli(['status', '--cwd', cwd, '--env', 'test'], {
      writeErr: (text) => {
        stderr += text;
      },
    });
    expect(code).toBe(1);
    expect(stderr).toContain('没有同号身份文件');
  });

  it('多资源 TTY 会标出旧状态的未同步标题，并把选中的 file:N.json 传给实际命令', async () => {
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'res_second',
      name: 'second',
      title: '第二资源',
      typeCode: 'VIDEO',
      filePath: 'second.mp4',
    });
    writeDraft(cwd, 1, { fileSha1: 'first', filename: 'first.mp4' });
    writeDraft(cwd, 2, { fileSha1: 'second', filename: 'second.mp4' });
    vi.spyOn(tty, 'isInteractive').mockReturnValue(true);
    vi.spyOn(tty, 'selectQuestion').mockResolvedValue('file:2.json');
    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });

    const code = await runCli(['version', 'show', '--local', '--cwd', cwd, '--env', 'test']);

    expect(code).toBe(0);
    expect(tty.selectQuestion).toHaveBeenCalledWith(
      '请选择资源',
      expect.arrayContaining([
        expect.objectContaining({ name: expect.stringContaining('（未同步标题）') }),
        expect.objectContaining({ name: expect.stringContaining('ID=res_clip') }),
        expect.objectContaining({ name: expect.stringContaining('类型=VIDEO') }),
        expect.objectContaining({ name: expect.stringContaining('有工作稿') }),
        expect.objectContaining({ name: expect.stringContaining('第二资源') }),
        expect.objectContaining({ name: expect.stringContaining('产物=second.mp4') }),
      ]),
      undefined,
    );
    expect(logs.join('\n')).toContain('second.mp4');
  });

  it('多资源 TTY 取消不进入资源命令', async () => {
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'res_second',
      name: 'second',
      typeCode: 'VIDEO',
      filePath: 'second.mp4',
    });
    vi.spyOn(tty, 'isInteractive').mockReturnValue(true);
    vi.spyOn(tty, 'selectQuestion').mockResolvedValue('__cancel__');
    let stderr = '';

    const code = await runCli(['version', 'show', '--local', '--cwd', cwd, '--env', 'test'], {
      writeErr: (text) => {
        stderr += text;
      },
    });

    expect(code).toBe(8);
    expect(stderr).toContain('已取消');
  });

  it('多资源 TTY 选择后，丢弃工作稿只影响选中的资源', async () => {
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'res_second',
      name: 'second',
      title: '第二资源',
      typeCode: 'VIDEO',
      filePath: 'second.mp4',
    });
    writeDraft(cwd, 1, { fileSha1: 'first', filename: 'first.mp4' });
    writeDraft(cwd, 2, { fileSha1: 'second', filename: 'second.mp4' });
    vi.spyOn(tty, 'isInteractive').mockReturnValue(true);
    vi.spyOn(tty, 'selectQuestion').mockResolvedValue('file:2.json');
    vi.spyOn(tty, 'confirmQuestion').mockResolvedValue(true);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const code = await runCli(['version', 'draft', 'discard', '--cwd', cwd, '--env', 'test']);

    expect(code).toBe(0);
    expect(existsSync(draftFilePath(cwd, 1))).toBe(true);
    expect(existsSync(draftFilePath(cwd, 2))).toBe(false);
  });
});

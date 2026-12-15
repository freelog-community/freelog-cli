import { afterEach, expect, it, vi } from 'vitest';
import { createStorageCommand } from '../../src/commands/storage';
import * as reads from '../../src/domain/storage/read';
import * as uploads from '../../src/domain/storage/upload';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { runCli } from '../../src/bin/program';
import * as pending from '../../src/local/pendingOperation';
afterEach(() => vi.restoreAllMocks());
it('JSON查询使用无交互端口并仅输出返回值', async () => {
  const read = vi
    .spyOn(reads, 'storageUsage')
    .mockResolvedValue({ storageLimit: 2048, totalFileSize: 0, bucketCount: 0 });
  const out = vi.spyOn(console, 'log').mockImplementation(() => {});
  await createStorageCommand().parseAsync(['node', 'cli', 'usage', '--json']);
  expect(read).toHaveBeenCalledOnce();
  expect(read.mock.calls[0]![0].prompts?.isInteractive()).toBe(false);
  expect(JSON.parse(String(out.mock.calls[0]![0]))).toEqual({ storageLimit: 2048, totalFileSize: 0, bucketCount: 0 });
});
it('作者resource参数在存储业务之前拒绝', async () => {
  const read = vi.spyOn(reads, 'storageUsage').mockResolvedValue({});
  await expect(
    createStorageCommand().parseAsync(['node', 'cli', 'usage', '--resource', 'id:source']),
  ).rejects.toMatchObject({ code: 'STORAGE_RESOURCE_UNSUPPORTED' });
  expect(read).not.toHaveBeenCalled();
});
it('上传明确透传路径、空间、对象名和replace，不选默认空间', async () => {
  const upload = vi.spyOn(uploads, 'uploadStorageObject').mockResolvedValue({ objectId: 'new' });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await createStorageCommand().parseAsync([
    'node',
    'cli',
    'upload',
    'media.png',
    '--bucket',
    'images',
    '--name',
    'cover.png',
    '--replace',
    '--yes',
    '--json',
  ]);
  expect(upload).toHaveBeenCalledWith(
    expect.objectContaining({ path: 'media.png', bucket: 'images', name: 'cover.png', replace: true, yes: true }),
  );
});
it('缺空间参数由解析器拒绝且不进入上传', async () => {
  const upload = vi.spyOn(uploads, 'uploadStorageObject').mockResolvedValue({});
  const cmd = createStorageCommand()
    .exitOverride()
    .configureOutput({ writeErr: () => {} });
  for (const child of cmd.commands) child.exitOverride().configureOutput({ writeErr: () => {} });
  await expect(cmd.parseAsync(['node', 'cli', 'upload', 'media.png'])).rejects.toMatchObject({
    code: 'commander.missingMandatoryOptionValue',
  });
  expect(upload).not.toHaveBeenCalled();
});

it('JSON加yes的名称变更提示仍走stderr，不污染成功对象JSON', async () => {
  const out = vi.spyOn(console, 'log').mockImplementation(() => {});
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(uploads, 'uploadStorageObject').mockImplementation(async (input) => {
    input.reporter?.warn('存储对象名已规范化："my photo.txt" → "my_photo.txt"');
    return { objectId: 'new', objectName: 'my_photo.txt' };
  });
  await createStorageCommand().parseAsync([
    'node',
    'cli',
    'upload',
    'file.txt',
    '--bucket',
    'images',
    '--yes',
    '--json',
  ]);
  expect(err).toHaveBeenCalledExactlyOnceWith('存储对象名已规范化："my photo.txt" → "my_photo.txt"');
  expect(out).toHaveBeenCalledOnce();
  expect(JSON.parse(String(out.mock.calls[0][0]))).toEqual({ objectId: 'new', objectName: 'my_photo.txt' });
});

it('完整根命令的存储查询不读取损坏的作者身份', async () => {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'freelog-storage-routing-'));
  try {
    mkdirSync(path.join(cwd, '.freelog'));
    writeFileSync(path.join(cwd, '.freelog', '1.json'), 'invalid author identity');
    const read = vi.spyOn(reads, 'storageUsage').mockResolvedValue({ bucketCount: 0 });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const errors: string[] = [];
    expect(
      await runCli(['storage', 'usage', '--env', 'test', '--cwd', cwd, '--json'], {
        writeOut: (s) => errors.push(s),
        writeErr: (s) => errors.push(s),
      }),
    ).toBe(0);
    expect(read).toHaveBeenCalledOnce();
    expect(errors).toEqual([]);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

it('完整根命令的存储写入只走存储门禁，不触发作者未决操作检查', async () => {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'freelog-storage-routing-'));
  try {
    const authorGuard = vi.spyOn(pending, 'assertNoPendingOperation').mockImplementation(() => {
      throw new Error('author gate must not participate');
    });
    const upload = vi.spyOn(uploads, 'uploadStorageObject').mockResolvedValue({ objectId: 'new' });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(
      await runCli(
        ['storage', 'upload', 'image.png', '--bucket', 'images', '--env', 'test', '--cwd', cwd, '--yes', '--json'],
        {
          writeOut: () => {},
          writeErr: () => {},
        },
      ),
    ).toBe(0);
    expect(authorGuard).not.toHaveBeenCalled();
    expect(upload).toHaveBeenCalledOnce();
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

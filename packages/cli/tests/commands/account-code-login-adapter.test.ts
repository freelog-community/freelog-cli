/** LOGIN-C05: 短期PNG可供Agent展示，图片生命周期和秘密输入不依赖平台手写分支。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFile, access, writeFile, unlink, open as openFile } from 'node:fs/promises';
import path from 'node:path';
import { input, password } from '@inquirer/prompts';
import open from 'open';
import { createCodeLoginInteraction } from '../../src/adapters/accountLogin';

vi.mock('@inquirer/prompts', () => ({ input: vi.fn(), password: vi.fn() }));
vi.mock('open', () => ({ default: vi.fn(async () => undefined) }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, open: vi.fn(actual.open) };
});

describe('验证码本地图形展示及输入', () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="76"><path d="M0 0H200V76H0Z" fill="#fff"/></svg>';
  const active: ReturnType<typeof createCodeLoginInteraction>[] = [];
  beforeEach(async () => {
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
    vi.mocked(openFile).mockReset().mockImplementation(actual.open);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(input).mockResolvedValue('synthetic-captcha');
    vi.mocked(password).mockResolvedValue('123456');
  });
  afterEach(async () => {
    for (const item of active.splice(0)) await item.dispose();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });
  function create(openCaptcha = true) {
    const item = createCodeLoginInteraction({ openCaptcha });
    active.push(item);
    return item;
  }
  function shownFile(): string {
    const call = vi
      .mocked(console.error)
      .mock.calls.find(([value]) => typeof value === 'string' && value.startsWith('图形验证码：'));
    expect(call).toBeDefined();
    return String(call![0]).slice('图形验证码：'.length);
  }

  function shownPng(): string {
    const call = vi
      .mocked(console.error)
      .mock.calls.find(([value]) => typeof value === 'string' && value.startsWith('验证码图片：'));
    expect(call).toBeDefined();
    return String(call![0]).slice('验证码图片：'.length);
  }

  it('默认只保存PNG供Agent展示，不创建HTML或自动启动浏览器', async () => {
    const item = createCodeLoginInteraction();
    active.push(item);
    await item.interaction.showCaptcha(svg);
    const png = shownPng();
    await expect(access(png)).resolves.toBeUndefined();
    await expect(access(path.join(path.dirname(png), 'captcha.html'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(open).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalledWith(expect.stringContaining('图形验证码：'));
    await item.interaction.readCaptcha();
    expect(input).toHaveBeenCalledWith(
      expect.objectContaining({ message: '图形验证码（请查看对话中的图片，或手动打开PNG）' }),
    );
    expect(vi.mocked(input).mock.calls[0][0].validate?.(' \u3000')).not.toBe(true);
    await item.dispose();
    await expect(access(png)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('输出真实PNG绝对路径，HTML只引用PNG，dispose清理两个自有文件且可重复', async () => {
    const item = create();
    await item.interaction.showCaptcha(svg);
    const file = shownFile();
    const pngFile = shownPng();
    const html = await readFile(file, 'utf8');
    expect(path.isAbsolute(file)).toBe(true);
    expect(path.isAbsolute(pngFile)).toBe(true);
    expect(path.dirname(pngFile)).toBe(path.dirname(file));
    const png = await readFile(pngFile);
    expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([200, 76]);
    expect(html).not.toContain(svg);
    expect(html).not.toContain('<script>');
    expect(html).toContain("default-src 'none'; img-src 'self'");
    expect(html).toContain('src="captcha.png"');
    expect(open).toHaveBeenCalledExactlyOnceWith(file, { wait: false });
    await item.dispose();
    await expect(access(file)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(access(pngFile)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(access(path.dirname(file))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(item.dispose()).resolves.toBeUndefined();
  });

  it('自动打开失败保留路径绕行，不传播原始异常，仍可收集图形码', async () => {
    vi.mocked(open).mockRejectedValueOnce(new Error('synthetic-sensitive-diagnostic'));
    const item = create();
    await expect(item.interaction.showCaptcha(svg)).resolves.toBeUndefined();
    await expect(access(shownFile())).resolves.toBeUndefined();
    await expect(access(shownPng())).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('请打开上面的本地文件'));
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('synthetic-sensitive-diagnostic');
    await expect(item.interaction.readCaptcha()).resolves.toBe('synthetic-captcha');
  });

  it('六位验证码掩码输入，校验不把秘密拼进诊断', async () => {
    const item = create();
    await expect(item.interaction.readCode('138****0000')).resolves.toBe('123456');
    const options = vi.mocked(password).mock.calls[0][0];
    expect(options.mask).toBe('*');
    expect(options.validate?.('123456')).toBe(true);
    expect(options.validate?.('12345')).toBe('请输入六位数字验证码');
    expect(options.validate?.('synthetic-secret')).toBe('请输入六位数字验证码');
    expect(console.error).toHaveBeenCalledExactlyOnceWith('验证码已发送至 138****0000');
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('123456');
  });

  it('重输六位码继续掩码问答，送达地址只提示一次', async () => {
    const item = create();
    await item.interaction.readCode('138****0000');
    await item.interaction.readCode('138****0000');
    expect(password).toHaveBeenCalledTimes(2);
    expect(console.error).toHaveBeenCalledExactlyOnceWith('验证码已发送至 138****0000');
  });

  it('换图时清理旧展示，结束时只清理当前展示', async () => {
    const item = create();
    await item.interaction.showCaptcha(svg);
    const first = shownPng();
    const firstPage = shownFile();
    vi.mocked(console.error).mockClear();

    await item.interaction.showCaptcha(svg);
    const second = shownPng();
    expect(second).not.toBe(first);
    await expect(access(first)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(access(firstPage)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(access(second)).resolves.toBeUndefined();
    await item.dispose();
    await expect(access(second)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('旧图目录尚有非本次文件时停止换图并保留既有清理记录', async () => {
    const item = create();
    await item.interaction.showCaptcha(svg);
    const png = shownPng();
    const folder = path.dirname(png);
    const foreignFile = path.join(folder, 'keep.txt');
    await writeFile(foreignFile, 'keep');
    try {
      await expect(item.interaction.showCaptcha(svg)).rejects.toMatchObject({ code: 'LOGIN_CAPTCHA_DISPLAY_FAILED' });
      expect(open).toHaveBeenCalledTimes(1);
      await expect(readFile(foreignFile, 'utf8')).resolves.toBe('keep');
    } finally {
      await unlink(foreignFile);
    }
    await item.dispose();
    await expect(access(folder)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it.each(['13812340000', 'full@example.com', '138****0000\nsecret'])('不回显完整或非单行地址 %s', async (address) => {
    await create().interaction.readCode(address);
    expect(console.error).toHaveBeenCalledExactlyOnceWith('验证码已发送，请查看手机短信或账号绑定邮箱。');
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(address);
  });

  it('用户取消传给命令finally处理，适配器不自行重问', async () => {
    const cancellation = new Error('synthetic-cancel');
    vi.mocked(password).mockRejectedValueOnce(cancellation);
    await expect(create().interaction.readCode()).rejects.toBe(cancellation);
    expect(password).toHaveBeenCalledTimes(1);
  });

  it('创建图片页失败使用受控错误，命令finally仍能清除已创建的空目录', async () => {
    const item = create();
    vi.mocked(openFile).mockRejectedValueOnce(new Error('synthetic-sensitive-filesystem-diagnostic'));
    await expect(item.interaction.showCaptcha(svg)).rejects.toMatchObject({
      code: 'LOGIN_CAPTCHA_DISPLAY_FAILED',
    });
    const file = String(vi.mocked(openFile).mock.calls[0][0]);
    await expect(item.dispose()).resolves.toBeUndefined();
    await expect(access(path.dirname(file))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(open).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      'synthetic-sensitive-filesystem-diagnostic',
    );
  });

  it('清理不递归删除其它文件，也不把清理失败替代主要登录结果', async () => {
    const item = create();
    await item.interaction.showCaptcha(svg);
    const file = shownFile();
    const foreignFile = path.join(path.dirname(file), 'keep.txt');
    await writeFile(foreignFile, 'synthetic-foreign-file');
    try {
      await expect(item.dispose()).resolves.toBeUndefined();
      expect(await readFile(foreignFile, 'utf8')).toBe('synthetic-foreign-file');
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining('未能完全清理'));
    } finally {
      await unlink(foreignFile);
    }
  });

  it('拒绝活动或外部资源SVG，不打开页面、不输出SVG及原始异常', async () => {
    const item = create();
    await expect(
      item.interaction.showCaptcha('<svg width="200" height="76"><script>synthetic-private</script></svg>'),
    ).rejects.toMatchObject({ code: 'LOGIN_CAPTCHA_DISPLAY_FAILED' });
    expect(open).not.toHaveBeenCalled();
    expect(vi.mocked(console.error).mock.calls).toEqual([]);
    await expect(item.dispose()).resolves.toBeUndefined();
  });

  it('HTML写入失败也清理先前生成的PNG，不自动打开半成品', async () => {
    const item = create();
    const realOpen = vi.mocked(openFile).getMockImplementation()!;
    vi.mocked(openFile)
      .mockImplementationOnce(realOpen)
      .mockRejectedValueOnce(new Error('synthetic-private-file-error'));
    await expect(item.interaction.showCaptcha(svg)).rejects.toMatchObject({ code: 'LOGIN_CAPTCHA_DISPLAY_FAILED' });
    const pngFile = String(vi.mocked(openFile).mock.calls[0][0]);
    expect(path.extname(pngFile)).toBe('.png');
    await expect(access(pngFile)).resolves.toBeUndefined();
    await item.dispose();
    await expect(access(pngFile)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(access(path.dirname(pngFile))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(open).not.toHaveBeenCalled();
  });

  it.each(['.png', '.html'])('wx冲突不取得外来%s文件的删除权', async (extension) => {
    const item = create();
    const realOpen = vi.mocked(openFile).getMockImplementation()!;
    let collision = '';
    vi.mocked(openFile).mockImplementation(async (...args) => {
      if (String(args[0]).endsWith(extension)) {
        collision = String(args[0]);
        await writeFile(collision, 'synthetic-foreign-file');
      }
      return realOpen(...args);
    });
    try {
      await expect(item.interaction.showCaptcha(svg)).rejects.toMatchObject({ code: 'LOGIN_CAPTCHA_DISPLAY_FAILED' });
      await item.dispose();
      expect(await readFile(collision, 'utf8')).toBe('synthetic-foreign-file');
    } finally {
      vi.mocked(openFile).mockImplementation(realOpen);
      if (collision) await unlink(collision);
    }
  });

  it('已打开文件部分写入失败仍关闭句柄并清理自有文件', async () => {
    const item = create();
    const realOpen = vi.mocked(openFile).getMockImplementation()!;
    let created = '';
    let close: ReturnType<typeof vi.spyOn> | undefined;
    vi.mocked(openFile).mockImplementationOnce(async (...args) => {
      created = String(args[0]);
      const handle = await realOpen(...args);
      const write = handle.writeFile.bind(handle);
      close = vi.spyOn(handle, 'close');
      vi.spyOn(handle, 'writeFile').mockImplementationOnce(async () => {
        await write(Buffer.from([137, 80]));
        throw new Error('synthetic-private-write-failure');
      });
      return handle;
    });
    await expect(item.interaction.showCaptcha(svg)).rejects.toMatchObject({ code: 'LOGIN_CAPTCHA_DISPLAY_FAILED' });
    expect(close).toHaveBeenCalledOnce();
    await expect(access(created)).resolves.toBeUndefined();
    await item.dispose();
    await expect(access(created)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(open).not.toHaveBeenCalled();
  });

  it('已释放的文件名后来被其它文件复用时，重复dispose不能删除它们', async () => {
    const item = create();
    await item.interaction.showCaptcha(svg);
    const files = [shownPng(), shownFile()];
    const keep = path.join(path.dirname(files[0]), 'keep.txt');
    await writeFile(keep, 'keep');
    try {
      await item.dispose();
      for (const file of files) await writeFile(file, 'new-foreign-owner');
      await item.dispose();
      for (const file of files) expect(await readFile(file, 'utf8')).toBe('new-foreign-owner');
    } finally {
      for (const file of [...files, keep]) await unlink(file).catch(() => undefined);
    }
  });
});

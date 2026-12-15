import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readLocalImage } from '../../../src/domain/shared/imageInput';

const directories: string[] = [];
const png = Buffer.from('89504e470d0a1a0a', 'hex');
const gif = Buffer.from('47494638396101000100800000000000ffffff2c00000000010001000002024401003b', 'hex');
function fixture(name: string, bytes: Buffer) {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'freelog-image-input-'));
  directories.push(cwd);
  writeFileSync(path.join(cwd, name), bytes);
  return { cwd, path: name, maxBytes: 1024, formats: ['jpeg', 'png', 'gif'] as const, staticGif: true };
}
afterEach(() => directories.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true })));

describe('显式本地图片输入的共享快照', () => {
  it.each([
    ['sample.PNG', png, 'png'],
    ['sample.jpeg', Buffer.from('ffd8ff', 'hex'), 'jpeg'],
    ['sample.gif', gif, 'gif'],
  ] as const)('按扩展名及签名读取%s', (name, bytes, format) => {
    const input = fixture(name, bytes);
    expect(readLocalImage(input)).toEqual({ bytes, format, absolutePath: path.resolve(input.cwd, name) });
  });

  it('允许调用者明确指定工程外图片，返回独立的有界字节快照', () => {
    const input = fixture('cover.png', png);
    const cwd = path.join(input.cwd, 'project');
    mkdirSync(cwd);
    const result = readLocalImage({ ...input, cwd, path: '../cover.png', maxBytes: png.length });
    writeFileSync(result.absolutePath, Buffer.from('changed'));
    expect(result.bytes).toEqual(png);
  });

  it.each(['https://example.com/cover.png', 'file:///cover.png', 'data:image/png;base64,AA=='])(
    '拒绝URL %s',
    (source) => {
      const input = fixture('cover.png', png);
      expect(() => readLocalImage({ ...input, path: source })).toThrowError(
        expect.objectContaining({ code: 'IMAGE_INVALID' }),
      );
    },
  );

  it.each([
    ['wrong.png', gif],
    ['text.png', Buffer.from('not an image')],
    ['wrong.svg', png],
    ['zero.gif', Buffer.from('474946383961010001000000003b', 'hex')],
    ['truncated.gif', gif.subarray(0, -1)],
    ['animated.gif', Buffer.concat([gif.subarray(0, -1), gif.subarray(19)])],
  ] as const)('拒绝格式或静态约束不成立的%s', (name, bytes) => {
    const input = fixture(name, bytes);
    expect(() => readLocalImage(input)).toThrowError(expect.objectContaining({ code: 'IMAGE_INVALID' }));
  });

  it('调用者禁止GIF时不因其静态而放行', () => {
    const input = fixture('cover.gif', gif);
    expect(() => readLocalImage({ ...input, formats: ['jpeg', 'png'] })).toThrowError(
      expect.objectContaining({ code: 'IMAGE_INVALID' }),
    );
  });

  it('超过字节上限拒绝，等于上限允许', () => {
    const input = fixture('cover.png', png);
    expect(() => readLocalImage({ ...input, maxBytes: png.length - 1 })).toThrowError(
      expect.objectContaining({ code: 'IMAGE_TOO_LARGE' }),
    );
    expect(readLocalImage({ ...input, maxBytes: png.length }).bytes).toEqual(png);
  });

  it('缺失文件和目录受控拒绝', () => {
    const input = fixture('cover.png', png);
    for (const source of ['missing.png', '.']) {
      expect(() => readLocalImage({ ...input, path: source })).toThrowError(
        expect.objectContaining({ code: 'IMAGE_INVALID' }),
      );
    }
  });
});

/** 共享本地图片快照；各业务保留自己的路径范围、格式策略及错误提示。 */
import { closeSync, constants, fstatSync, openSync, readSync, statSync } from 'node:fs';
import path from 'node:path';
import { CliError } from '../../core/errors';

export type LocalImageFormat = 'jpeg' | 'png' | 'gif';

/** 完整走完单帧GIF的块和终止符；零帧、截断、动画均不满足静态约束。 */
function isStaticGif(content: Buffer): boolean {
  if (content.length < 13) return false;
  let offset = 13;
  if ((content[10]! & 0x80) !== 0) offset += 3 * 2 ** ((content[10]! & 0x07) + 1);
  let frames = 0;
  while (offset < content.length) {
    const marker = content[offset++];
    if (marker === 0x3b) return frames === 1;
    if (marker === 0x2c) {
      if (++frames > 1 || offset + 9 > content.length) return false;
      const packed = content[offset + 8]!;
      offset += 9;
      if ((packed & 0x80) !== 0) offset += 3 * 2 ** ((packed & 0x07) + 1);
      offset += 1; // LZW最小码长
    } else if (marker === 0x21) {
      offset += 1; // 扩展标签
    } else return false;
    let ended = false;
    while (offset < content.length) {
      const size = content[offset++]!;
      if (size === 0) {
        ended = true;
        break;
      }
      offset += size;
    }
    if (!ended) return false;
  }
  return false;
}

function formatOf(extension: string, bytes: Buffer): LocalImageFormat | undefined {
  if (['.jpg', '.jpeg'].includes(extension) && bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])))
    return 'jpeg';
  if (
    extension === '.png' &&
    bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return 'png';
  if (extension === '.gif' && ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii'))) return 'gif';
  return undefined;
}

/** 按格式/大小策略固定本地字节；拒绝URL和不完整静态GIF，业务路径范围由调用者决定。 */
export function readLocalImage(input: {
  cwd: string;
  path: string;
  maxBytes: number;
  formats: readonly LocalImageFormat[];
  staticGif?: boolean;
}): { bytes: Buffer; format: LocalImageFormat; absolutePath: string } {
  const invalid = () => new CliError('图片必须是格式正确的本地文件', 'IMAGE_INVALID');
  if (!Number.isSafeInteger(input.maxBytes) || input.maxBytes < 1 || !input.path.trim()) throw invalid();
  // Windows盘符不是URL；具体业务是否允许工程外路径，由调用者负责。
  if (/^[a-z][a-z0-9+.-]*:/iu.test(input.path) && !/^[a-z]:[\\/]/iu.test(input.path)) throw invalid();
  const absolutePath = path.resolve(input.cwd, input.path);
  let fd: number | undefined;
  let bytes: Buffer;
  let closeFailed = false;
  try {
    if (!statSync(absolutePath).isFile()) throw invalid();
    fd = openSync(absolutePath, constants.O_RDONLY | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw invalid();
    if (stat.size > input.maxBytes) throw new CliError('图片超过大小限制', 'IMAGE_TOO_LARGE');
    const buffer = Buffer.alloc(input.maxBytes + 1);
    let used = 0;
    while (used < buffer.length) {
      const count = readSync(fd, buffer, used, buffer.length - used, null);
      if (count === 0) break;
      used += count;
    }
    if (used > input.maxBytes) throw new CliError('图片超过大小限制', 'IMAGE_TOO_LARGE');
    bytes = buffer.subarray(0, used);
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw invalid();
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        closeFailed = true;
      }
    }
  }
  if (closeFailed) throw invalid();
  const format = formatOf(path.extname(absolutePath).toLowerCase(), bytes);
  if (!format || !input.formats.includes(format) || (format === 'gif' && input.staticGif && !isStaticGif(bytes)))
    throw invalid();
  return { bytes, format, absolutePath };
}

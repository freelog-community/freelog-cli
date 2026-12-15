import { readFile } from 'node:fs/promises';
import { AuthCliError } from '../errors.js';

/** 从文件读取 Bearer token；去掉首尾空白，不把路径内容打到异常文案外。 */
export async function readTokenFromFile(filePath: string): Promise<string> {
  if (!filePath.trim()) {
    throw new AuthCliError('token 文件路径不能为空', 'INVALID_INIT');
  }
  let raw: string;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch {
    throw new AuthCliError('无法读取指定token文件', 'INVALID_INIT');
  }
  const token = raw.trim();
  if (!token) {
    throw new AuthCliError('token 文件内容为空', 'INVALID_INIT');
  }
  return token;
}

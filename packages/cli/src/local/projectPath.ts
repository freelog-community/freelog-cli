/** 工作区文件路径：所有写入身份状态的路径均以工作区相对、跨平台稳定的形式保存。 */

import path from 'node:path';
import { existsSync, realpathSync } from 'node:fs';
import { CliError } from '../core/errors';

export type ProjectPathError = {
  code: string;
  message: string;
};

const defaultError: ProjectPathError = {
  code: 'FILE_PATH_OUTSIDE_PROJECT',
  message: '路径必须落在当前工程里',
};

/**
 * 严格规范化工程相对路径，供磁盘状态和未开放绝对输入的文件入口共用。
 * 用户产物参数另经 normalizeArtifactPath 转换，不能借此放宽持久化 filePath。
 */
export function normalizeProjectPath(cwd: string, rawPath: string, error: ProjectPathError = defaultError): string {
  if (!rawPath.trim()) {
    throw new CliError(error.message, error.code);
  }
  if (path.isAbsolute(rawPath) || path.win32.isAbsolute(rawPath) || path.posix.isAbsolute(rawPath)) {
    throw new CliError(`${error.message}；不接受绝对路径，请改用相对于 --cwd 的工程内路径`, error.code);
  }
  const root = path.resolve(cwd);
  const resolved = path.resolve(root, rawPath);
  const relative = path.relative(root, resolved);
  const normalized = relative.replaceAll('\\', '/');
  if (
    !relative ||
    relative.startsWith('..') ||
    path.isAbsolute(relative) ||
    normalized === '.freelog' ||
    normalized.startsWith('.freelog/')
  ) {
    throw new CliError(error.message, error.code);
  }
  return normalized;
}

/**
 * 只转换用户的产物参数/选择器：同一工程内绝对与相对输入得到同一个相对 key。
 * 这里只做词法校验，允许选择已删除的产物；读取或写入产物前仍须核真实路径。
 */
export function normalizeArtifactPath(cwd: string, rawPath: string, error: ProjectPathError = defaultError): string {
  if (/^[a-z]:/iu.test(rawPath) && !path.win32.isAbsolute(rawPath))
    throw new CliError(`${error.message}；不接受盘符相对路径`, error.code);
  if (!path.isAbsolute(rawPath)) return normalizeProjectPath(cwd, rawPath, error);
  const root = path.resolve(cwd);
  const target = path.resolve(root, rawPath);
  if (!isInside(root, target)) throw new CliError(error.message, error.code);
  return normalizeProjectPath(root, path.relative(root, target), error);
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function isSameOrInside(root: string, target: string): boolean {
  return path.relative(root, target) === '' || isInside(root, target);
}

/**
 * 对已存在的本地产物补上真实路径边界检查。词法上的 `project/link` 不能借由
 * 符号链接逃到工程外或指向 .freelog 真实内容；返回真实路径供占用/嵌套比较。
 */
export function resolveExistingProjectPath(
  cwd: string,
  filePath: string,
  error: ProjectPathError = defaultError,
): string {
  const root = path.resolve(cwd);
  const absolute = path.resolve(root, filePath);
  if (!isInside(root, absolute) || isSameOrInside(path.join(root, '.freelog'), absolute))
    throw new CliError(error.message, error.code);
  if (!existsSync(absolute)) {
    // 不存在的目标尚不能核实真实路径；读写消费者仍须拒绝缺失产物。
    return absolute;
  }
  const realRoot = realpathSync(root);
  const realTarget = realpathSync(absolute);
  const stateDir = path.join(root, '.freelog');
  const realStateDir = existsSync(stateDir) ? realpathSync(stateDir) : path.join(realRoot, '.freelog');
  if (!isInside(realRoot, realTarget) || isSameOrInside(realStateDir, realTarget)) {
    throw new CliError(error.message, error.code);
  }
  return realTarget;
}

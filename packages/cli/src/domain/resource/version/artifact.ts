/** 发版路径参数：`--resource` 选身份，`--artifact` 指定这次上传并回写的产物。 */

import { normalizeArtifactPath } from '../../../local/projectPath';
import { normalizeProjectPath, resolveExistingProjectPath } from '../../../local/projectPath';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { CliError } from '../../../core/errors';
import { validateLocalState } from '../../../local/resolve';
import type { IdentityRecord } from '../../../local/types';

/**
 * 身份选择与产物路径严格分离；不保留 `--file` 兼容写法。
 */
export function resolveArtifactPath(
  cwd: string,
  _identity: IdentityRecord,
  _selector?: string,
  artifact?: string,
): string | undefined {
  if (artifact !== undefined) {
    return normalizeArtifactPath(cwd, artifact);
  }
  return undefined;
}

function sameOrNestedPath(parent: string, candidate: string): boolean {
  const relative = path.relative(parent, candidate);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

/**
 * 版本写路径前的统一占用门禁：比较真实路径，文件同址或目录相互包含均拒绝。
 * 调用者先确认目标存在，类型由原有消费者校验；忽略其它已消失的产物，保留其后续修复机会。
 * 首发/更新在打包前和落稿前各检查一次；version set沿用自身公开错误码。
 */
export function assertArtifactAvailable(
  cwd: string,
  identity: IdentityRecord,
  artifact: string,
  code: 'IDENTITY_CONFLICT' | 'SET_ARTIFACT_OCCUPIED' = 'IDENTITY_CONFLICT',
): void {
  const absoluteArtifact = path.resolve(cwd, artifact);
  const next = resolveExistingProjectPath(cwd, absoluteArtifact);
  const isDirectory = statSync(absoluteArtifact).isDirectory();
  const occupant = validateLocalState(cwd).find((candidate) => {
    if (candidate.n === identity.n || !candidate.filePath) return false;
    const candidatePath = path.resolve(cwd, normalizeProjectPath(cwd, candidate.filePath));
    if (!existsSync(candidatePath)) return false;
    const other = resolveExistingProjectPath(cwd, candidatePath);
    return (
      next === other ||
      ((isDirectory || statSync(candidatePath).isDirectory()) &&
        (sameOrNestedPath(next, other) || sameOrNestedPath(other, next)))
    );
  });
  if (occupant) {
    throw new CliError(`产物路径 ${normalizeArtifactPath(cwd, artifact)} 已被 ${occupant.n}.json 占用`, code);
  }
}

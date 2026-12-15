/** version set 领域层：只改唯一身份的 filePath；不打 zip、不上传、不发版。 */

import { CliError } from '../../../core/errors';
import { readFileSync } from 'node:fs';
import { loadStorageSource, assertStorageSourceCurrent, type StorageSourceApis } from './storageSource';
import type { InteractionOptions } from '../../../ports/interaction';
import { getEnv } from '../../env';
import path from 'node:path';
import { identityFilePath, prepareIdentityUpdate, serializeIdentity } from '../../../local/identity';
import { resolveIdentity } from '../../../local/resolve';
import { withProjectLock } from '../../../local/lock';
import { commitLocalTransaction } from '../../../local/transaction';
import type { IdentityRecord } from '../../../local/types';
import { normalizeArtifactPath } from '../../../local/projectPath';
import { assertArtifactAnchor } from './zip';
import { assertArtifactAvailable } from './artifact';

/** Change only the exact artifact source; copied metadata and current drafts remain independent. */
export async function setIdentityStorageSource(
  cwd: string,
  input: {
    file?: string;
    storageObject: string;
    yes?: boolean;
    homeDir?: string;
    apis?: StorageSourceApis;
  } & InteractionOptions,
): Promise<IdentityRecord> {
  return withProjectLock(cwd, async () => {
    const identity = resolveIdentity(cwd, input.file),
      file = identityFilePath(cwd, identity.n),
      before = readFileSync(file);
    if (identity.resourceId && (identity.env ?? 'prod') !== getEnv())
      throw new CliError('资源身份环境不匹配', 'IDENTITY_ENV_MISMATCH');
    const { source } = await loadStorageSource({
      ...input,
      cwd,
      objectId: input.storageObject,
      resourceId: identity.resourceId,
    });
    await assertStorageSourceCurrent({ ...input, cwd }, source);
    if (!readFileSync(file).equals(before))
      throw new CliError('选择期间身份变化，已保留当前状态', 'STORAGE_IDENTITY_CHANGED');
    const updated = prepareIdentityUpdate(cwd, identity.n, { storageSource: source });
    commitLocalTransaction(cwd, [{ path: file, content: serializeIdentity(updated) }]);
    return updated;
  });
}

/** 改 filePath 记录：锁内只接受现存、与资源类型匹配的产物锚点。 */
export function setIdentityFilePath(cwd: string, input: { file?: string; artifact?: string }): IdentityRecord {
  return withProjectLock(cwd, () => {
    const artifact = input.artifact !== undefined ? normalizeArtifactPath(cwd, input.artifact) : undefined;
    if (!artifact) {
      throw new CliError('请提供 --artifact', 'SET_ARTIFACT_REQUIRED');
    }
    const identity = resolveIdentity(cwd, input.file);
    const absoluteArtifact = path.resolve(cwd, artifact);
    assertArtifactAnchor(identity.typeCode, absoluteArtifact, cwd);
    assertArtifactAvailable(cwd, identity, artifact, 'SET_ARTIFACT_OCCUPIED');
    const updated = prepareIdentityUpdate(cwd, identity.n, { filePath: artifact });
    commitLocalTransaction(cwd, [{ path: identityFilePath(cwd, updated.n), content: serializeIdentity(updated) }]);
    return updated;
  });
}

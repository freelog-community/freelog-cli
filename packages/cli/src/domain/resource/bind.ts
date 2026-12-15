import type { InteractionOptions } from '../../ports/interaction';
/**
 * bind：把已有线上资源（自己的）接入为本地身份。只写 N.json + filePath，
 * 不拉版本表单、不上传。只接入普通资源（subjectType 包含 1）；合集与别人的资源直接失败。
 */

import { CliError } from '../../core/errors';
import { existsSync } from 'node:fs';
import {
  prepareIdentityCreate,
  prepareIdentityUpdate,
  serializeIdentity,
  serializeIdentitySequence,
  identityFilePath,
  identitySequenceFilePath,
} from '../../local/identity';
import { draftFilePath } from '../../local/draft';
import { withProjectLock } from '../../local/lock';
import { assertNoPendingOperation } from '../../local/pendingOperation';
import { commitLocalTransaction } from '../../local/transaction';
import { FServiceAPI } from '../../platform/api';
import { loadStorageSource, assertStorageSourceCurrent, type StorageSourceApis } from './version/storageSource';
import type { IdentityRecord } from '../../local/types';
import { requireAuth } from '../account/requireAuth';
import { getEnv } from '../env';
import { assertSuccessfulResponse, unwrapData } from '../../platform/unwrap';
import { normalizeArtifactPath, normalizeProjectPath } from '../../local/projectPath';
import { assertResourceSelectorValue, resolveIdentity, validateLocalState } from '../../local/resolve';
import { assertArtifactAnchor } from './version/zip';
import { assertRemoteResourceOwned } from './version/gates';
import path from 'node:path';

export type BindApis = StorageSourceApis & {
  info?: (params: Record<string, unknown>) => Promise<unknown>;
};
type BindInput = {
  cwd: string;
  target: string;
  file?: string;
  storageObject?: string;
  selector?: string;
  force?: boolean;
  yes?: boolean;
  homeDir?: string;
  apis?: BindApis;
} & InteractionOptions;

/** 本地门禁和平台查询在同一锁内；bind仍自行决定幂等、接续或新增，不走普通选择菜单。 */
export async function bindResource(input: BindInput): Promise<IdentityRecord> {
  if (input.file !== undefined && input.storageObject !== undefined)
    throw new CliError('--artifact 与 --storage-object 互斥', 'ARTIFACT_SOURCE_CONFLICT');
  assertResourceSelectorValue(input.selector);
  const requestedTarget = input.target.trim();
  if (!requestedTarget) throw new CliError('请提供资源ID或完整授权标识', 'BIND_TARGET_REQUIRED');
  return withProjectLock(
    input.cwd,
    async () => {
      assertNoPendingOperation(input.cwd);
      const identities = validateLocalState(input.cwd);
      if (input.selector !== undefined) {
        const selected = resolveIdentity(input.cwd, input.selector);
        if (input.file === undefined && !input.storageObject && selected.filePath) {
          assertArtifactAnchor(selected.typeCode, path.resolve(input.cwd, selected.filePath), input.cwd);
        }
      }
      return bindResourceLocked({ ...input, target: requestedTarget }, identities);
    },
    'bind-resource',
  );
}

/** 远端ID决定幂等目标；GET后复验本地，不能把前置校验当外部编辑器的隔离。 */
async function bindResourceLocked(
  input: BindInput,
  originalIdentities: readonly IdentityRecord[],
): Promise<IdentityRecord> {
  const auth = requireAuth({ cwd: input.cwd, homeDir: input.homeDir });
  const filePath =
    input.file !== undefined
      ? normalizeArtifactPath(input.cwd, input.file, {
          code: 'BIND_FILE_OUTSIDE',
          message: '--artifact 必须落在当前工程里',
        })
      : undefined;
  if (filePath) {
    const absolute = path.resolve(input.cwd, filePath);
    if (!existsSync(absolute)) {
      throw new CliError(`本地产物不存在：${absolute}`, 'ARTIFACT_ANCHOR_MISSING');
    }
  }
  const infoApi = input.apis?.info ?? ((params) => FServiceAPI.Resource.info(params as never));
  const response = await infoApi({
    resourceIdOrName: input.target,
    isLoadLatestVersionInfo: 1,
  });
  const identities = validateLocalState(input.cwd);
  if (JSON.stringify(identities) !== JSON.stringify(originalIdentities)) {
    throw new CliError('绑定期间本地资源状态已变化，请核对后重新执行', 'BIND_LOCAL_STATE_CHANGED');
  }
  assertSuccessfulResponse(response, 'BIND_INFO_INVALID', '平台资源详情响应失败或无效，请核对后重试');
  const envelope = response as Record<string, unknown>;
  if (
    Object.hasOwn(envelope, 'data') &&
    (envelope.data === null || typeof envelope.data !== 'object' || Array.isArray(envelope.data))
  ) {
    throw new CliError('平台资源详情响应失败或无效，请核对后重试', 'BIND_INFO_INVALID');
  }
  const info = unwrapData(response);

  if (isCollectionSubject(info.subjectType) && !isResourceSubject(info.subjectType)) {
    // i18n: cli.bind.collection
    throw new CliError('合集请使用 collection bind', 'BIND_COLLECTION');
  }
  if (!isResourceSubject(info.subjectType)) {
    throw new CliError('只能 bind 普通资源', 'BIND_SUBJECT_INVALID');
  }
  const { resourceId, resourceName, resourceTitle: title, resourceTypeCode: typeCode } = info;
  const nameParts = typeof resourceName === 'string' ? resourceName.split('/') : [];
  if (
    typeof resourceId !== 'string' ||
    !resourceId.trim() ||
    resourceId !== resourceId.trim() ||
    typeof typeCode !== 'string' ||
    !typeCode.trim() ||
    typeCode !== typeCode.trim() ||
    typeof resourceName !== 'string' ||
    nameParts.length !== 2 ||
    nameParts.some((part) => !part.trim()) ||
    nameParts[1]!.length > 60 ||
    typeof title !== 'string' ||
    !title.trim() ||
    title.length > 100
  ) {
    throw new CliError('平台详情缺少身份字段', 'BIND_INFO_INVALID');
  }
  if (input.target.includes('/') ? resourceName !== input.target : resourceId !== input.target) {
    throw new CliError('平台详情与请求的资源目标不匹配，拒绝绑定', 'BIND_TARGET_MISMATCH');
  }
  assertRemoteResourceOwned({
    info,
    resourceId,
    authUserId: auth.userId,
    codes: {
      invalid: 'BIND_INFO_INVALID',
      notOwner: 'BIND_NOT_OWNER',
    },
  });
  const name = nameParts[1]!;
  const byId = identities.find((item) => item.resourceId === resourceId);
  const byFile = filePath
    ? identities.find(
        (item) => item.filePath !== undefined && normalizeProjectPath(input.cwd, item.filePath) === filePath,
      )
    : undefined;
  const unbound = identities.filter((item) => !item.resourceId);

  if (byFile && byId && byFile.n !== byId.n) {
    // i18n: cli.bind.path_taken
    throw new CliError('路径已被占用', 'BIND_PATH_TAKEN');
  }

  let target = input.selector !== undefined ? resolveIdentity(input.cwd, input.selector) : byId;
  if (input.selector !== undefined && byId && target && target.n !== byId.n) {
    throw new CliError(`资源已绑定到 ${byId.n}.json`, 'BIND_ID_TAKEN');
  }
  if (!target && filePath) {
    target = unbound.find((item) => item.filePath === filePath);
  }
  if (!target && filePath === undefined && unbound.length === 1) {
    target = unbound[0];
  }
  if (!target && filePath === undefined && unbound.length > 1)
    throw new CliError('当前工程有多份未绑定资源状态；请使用 --resource 指定资源', 'IDENTITY_RESOURCE_REQUIRED');
  if (byFile && target?.n !== byFile.n) {
    throw new CliError('路径已被占用', 'BIND_PATH_TAKEN');
  }
  const resolvedFilePath = input.storageObject ? undefined : (filePath ?? target?.filePath);
  if (!resolvedFilePath && !input.storageObject && !target?.storageSource) {
    throw new CliError('新增本地状态时必须通过 --artifact 关联本地产物', 'BIND_ARTIFACT_REQUIRED');
  }
  // 接续未绑定身份时也要复验原锚点；用户可能已在 init 后删除文件或构建目录。
  if (resolvedFilePath) assertArtifactAnchor(typeCode, path.resolve(input.cwd, resolvedFilePath), input.cwd);
  const storageSource = input.storageObject
    ? (await loadStorageSource({ ...input, objectId: input.storageObject, resourceId })).source
    : !input.file
      ? target?.storageSource
      : undefined;
  if (storageSource) await assertStorageSourceCurrent(input, storageSource);

  const env = getEnv();
  if (storageSource && JSON.stringify(validateLocalState(input.cwd)) !== JSON.stringify(originalIdentities))
    throw new CliError('选择存储来源期间身份变化', 'BIND_LOCAL_STATE_CHANGED');
  if (target) {
    if (target.resourceId && (target.env ?? 'prod') !== env) {
      throw new CliError(
        `不能把 ${target.n}.json（${target.env ?? 'prod'}）改绑到 ${env} 环境；请新建或选择该环境的本地资源状态`,
        'BIND_ENV_MISMATCH',
      );
    }
    const resourceChanged = target.resourceId !== resourceId;
    const typeChanged = target.typeCode !== typeCode;
    if (!resourceChanged && typeChanged && existsSync(draftFilePath(input.cwd, target.n))) {
      throw new CliError(`工作稿 ${target.n}.version.json 类型与线上资源身份不一致`, 'DRAFT_IDENTITY_MISMATCH');
    }
    if (target.resourceId && resourceChanged) {
      if (!input.force || !input.yes) {
        // i18n: cli.bind.force_required
        throw new CliError('换绑需要 --force --yes', 'BIND_FORCE_REQUIRED');
      }
    }
    const discardDraft = (target.resourceId && resourceChanged) || typeChanged;
    const updated = prepareIdentityUpdate(input.cwd, target.n, {
      resourceId,
      resourceName,
      name,
      title,
      typeCode,
      ...(storageSource ? { storageSource } : { filePath: resolvedFilePath }),
      env,
    });
    commitLocalTransaction(input.cwd, [
      { path: identityFilePath(input.cwd, updated.n), content: serializeIdentity(updated) },
      ...(discardDraft ? [{ path: draftFilePath(input.cwd, updated.n), content: null }] : []),
    ]);
    return updated;
  }

  const created = prepareIdentityCreate(input.cwd, {
    subject: 'resource',
    resourceId,
    resourceName,
    name,
    title,
    typeCode,
    ...(storageSource ? { storageSource } : { filePath: resolvedFilePath }),
    env,
  });
  commitLocalTransaction(input.cwd, [
    { path: identityFilePath(input.cwd, created.n), content: serializeIdentity(created) },
    { path: identitySequenceFilePath(input.cwd), content: serializeIdentitySequence(created.n) },
  ]);
  return created;
}

/** 平台 DTO 可把 subjectType 返回为数值、字符串或数组；普通资源语义统一为“包含 1”。 */
function isResourceSubject(subjectType: unknown): boolean {
  const values = Array.isArray(subjectType) ? subjectType : [subjectType];
  return values.some((value) => value === 1 || value === '1');
}

function isCollectionSubject(subjectType: unknown): boolean {
  const values = Array.isArray(subjectType) ? subjectType : [subjectType];
  return values.some((value) => value === 4 || value === '4');
}

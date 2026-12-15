/** Node information writes are separate from image material uploads and never replay on recovery. */
import { createHash } from 'node:crypto';
import { CliError } from '../../core/errors';
import { platformFailureMessage, safePlatformMessage } from '../../core/platformError';
import { headlessPrompts } from '../../core/headlessInteraction';
import type { InteractionOptions } from '../../ports/interaction';
import { FServiceAPI } from '../../platform/api';
import {
  closeRemoteOperation,
  createRemoteOperation,
  markRemoteOperationRejected,
  markRemoteOperationSending,
  withRemoteOperationsLock,
  type RemoteOperationSnapshot,
} from '../../local/remoteOperations';
import { verifiedWriteRequest } from '../../platform/writeResponse';
import { assertNoNodePending } from './pending';
import { readLocalImage } from '../shared/imageInput';
import { readNodeInfo, type NodeInfo } from './details';
import { nodeWriteRejection } from './write';
import { assertNodeAccount, nodeOperationScope, type NodeInput } from './service';
import { object, responseData, type PlatformRead } from '../../platform/response';

export type NodeUpdateInput = Omit<NodeInput, 'apis'> &
  InteractionOptions & {
    node: number;
    yes?: boolean;
    title?: string;
    intro?: string;
    logo?: string;
    cover?: string;
    filterTags?: string[];
    clearFilterTags?: boolean;
    apis?: NodeInput['apis'] & {
      setNodeInfo?: PlatformRead;
      uploadImage?: (params: { file: Buffer }) => Promise<unknown>;
    };
  };
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
type InfoChanges = Partial<
  Pick<NodeInfo, 'nodeTitle' | 'nodeShortDescription' | 'nodeLogo' | 'coverImage' | 'exhibitMatchTags'>
>;

/** Keep the full normalized explicit intent for the later concurrency check, even for same-value inputs. */
function textChanges(input: NodeUpdateInput): InfoChanges {
  const result: InfoChanges = {};
  if (input.filterTags !== undefined && input.clearFilterTags)
    throw new CliError('标签替换与清空不能同时使用', 'NODE_FILTER_TAGS_CONFLICT');
  if (input.filterTags !== undefined) {
    if (
      !Array.isArray(input.filterTags) ||
      input.filterTags.length > 20 ||
      input.filterTags.some((value) => typeof value !== 'string' || !value.length || value.length > 20) ||
      new Set(input.filterTags).size !== input.filterTags.length
    )
      throw new CliError('节点筛选标签最多20项，每项非空且最多20字符，不得精确重复', 'NODE_FILTER_TAGS_INVALID');
    result.exhibitMatchTags = [...input.filterTags];
  } else if (input.clearFilterTags) result.exhibitMatchTags = [];
  if (input.title !== undefined) {
    const value = input.title.trim();
    if (!value || value.length > 100) throw new CliError('节点标题不能为空且不超过100字符', 'NODE_TITLE_INVALID');
    result.nodeTitle = value;
  }
  if (input.intro !== undefined) {
    const value = input.intro.trim();
    if (value.length > 1000) throw new CliError('节点简介不能超过1000字符', 'NODE_INTRO_INVALID');
    result.nodeShortDescription = value;
  }
  return result;
}

async function uploadImage(input: NodeUpdateInput, bytes: Buffer): Promise<string> {
  try {
    const raw = await (input.apis?.uploadImage ?? ((params) => FServiceAPI.Storage.uploadImage(params)))({
      file: bytes,
    });
    const data = responseData(raw, 'NODE_IMAGE_UPLOAD_FAILED');
    if (!object(data) || typeof data.url !== 'string' || !data.url.trim()) throw new Error('invalid image result');
    return data.url;
  } catch (error) {
    throw new CliError(
      `图片上传失败或结果未知：${error instanceof CliError ? error.message : platformFailureMessage(error, '平台未返回有效上传结果')}；stage=image-upload，nodeUpdateSent=false。节点资料尚未提交，已上传素材不自动删除或重试。`,
      'NODE_IMAGE_UPLOAD_FAILED',
    );
  }
}

/** Confirm, recheck, optionally upload, then journal one exact setNodeInfo request. */
export async function updateNode(input: NodeUpdateInput) {
  const scope = nodeOperationScope(input);
  if (
    [input.title, input.intro, input.logo, input.cover, input.filterTags].every((value) => value === undefined) &&
    !input.clearFilterTags
  )
    throw new CliError('请提供 --title、--intro、--logo 或 --cover', 'NODE_UPDATE_EMPTY');
  const explicit = textChanges(input);
  const images = [
    ...(input.logo === undefined
      ? []
      : [{ field: 'nodeLogo' as const, path: input.logo, formats: ['jpeg', 'png'] as const }]),
    ...(input.cover === undefined
      ? []
      : [{ field: 'coverImage' as const, path: input.cover, formats: ['jpeg', 'png'] as const }]),
  ].map((image) => ({
    field: image.field,
    snapshot: imageSnapshot(input.cwd, image.path, image.formats),
  }));
  return withRemoteOperationsLock(scope, async () => {
    assertNodeAccount(input, scope.userId, scope.env);
    assertNoNodePending(scope, input.node);
    const before = await readNodeInfo(input);
    const changed: InfoChanges = {};
    for (const key of Object.keys(explicit) as (keyof InfoChanges)[]) {
      if (JSON.stringify(explicit[key]) !== JSON.stringify(before[key]))
        Object.assign(changed, { [key]: explicit[key] });
    }
    const recheck = async () => {
      try {
        assertNodeAccount(input, scope.userId, scope.env);
        const fresh = await readNodeInfo(input);
        assertNodeAccount(input, scope.userId, scope.env);
        assertNoNodePending(scope, input.node);
        if (hash(fresh) !== hash(before)) throw new CliError('节点资料或当前主题已变化，请重新核对', 'NODE_CHANGED');
      } catch (error) {
        throw new CliError(
          `${error instanceof CliError ? error.message : '节点资料核验失败'}；stage=before-node-update，nodeUpdateSent=false，已上传素材不自动删除。`,
          error instanceof CliError ? error.code : 'NODE_RECHECK_FAILED',
        );
      }
    };
    if (!Object.keys(changed).length && !images.length) {
      await recheck();
      return { nodeId: before.nodeId, changed: false, fields: [], node: before };
    }
    await (input.prompts ?? headlessPrompts).confirmWrite(
      JSON.stringify(
        {
          nodeId: before.nodeId,
          before,
          changes: changed,
          images: images.map((image) => ({ field: image.field, path: image.snapshot.absolutePath })),
          warning: 'CLI不裁剪图片；图片上传成功不代表节点资料已保存',
        },
        null,
        2,
      ),
      input.yes,
      'stderr',
    );
    await recheck();
    for (const image of images) {
      assertNodeAccount(input, scope.userId, scope.env);
      changed[image.field] = await uploadImage(input, image.snapshot.bytes);
      await recheck();
    }
    const body = { nodeId: before.nodeId, ...changed };
    const expected = { ...before, ...changed };
    let record = createRemoteOperation(scope, {
      kind: 'node-info',
      targetType: 2,
      targetId: String(before.nodeId),
      sourceId: String(before.nodeId),
      policyIds: [],
      previousIds: [],
      requestSha256: hash(body),
      previousStateSha256: hash(before),
      desiredStateSha256: hash(expected),
    });
    record = markRemoteOperationSending(scope, record);
    const unknown = (cause: unknown) => {
      const reason = cause instanceof CliError ? safePlatformMessage(cause.message) : platformFailureMessage(cause, '');
      return new CliError(
        `节点资料结果待核验${reason ? `：${reason}` : ''}；操作ID ${record.operation.operationId}，请 node recover，不要重复上传或保存。`,
        'NODE_WRITE_UNKNOWN',
      );
    };
    let acknowledged = false;
    try {
      await verifiedWriteRequest(
        input.apis?.setNodeInfo ?? ((params) => FServiceAPI.Node.setNodeInfo(params as never)),
        body,
      );
      acknowledged = true;
      const after = await readNodeInfo(input);
      assertNodeAccount(input, scope.userId, scope.env);
      if (hash(after) !== hash(expected)) throw new CliError('节点资料读回不符', 'NODE_WRITE_UNKNOWN');
      closeRemoteOperation(scope, record);
      return { nodeId: after.nodeId, changed: true, fields: Object.keys(changed), node: after };
    } catch (error) {
      const rejected = nodeWriteRejection(error, 'error');
      if (!acknowledged && rejected) {
        try {
          assertNodeAccount(input, scope.userId, scope.env);
          record = markRemoteOperationRejected(scope, record, rejected);
        } catch {
          throw unknown(error);
        }
        throw new CliError(
          `节点资料修改失败：${platformFailureMessage(error, '平台明确拒绝本次修改')}；操作ID ${record.operation.operationId}，请 node recover 核验。素材上传不代表资料已保存。`,
          'NODE_WRITE_REJECTED',
        );
      }
      throw unknown(error);
    }
  });
}

function imageSnapshot(cwd: string, path: string, formats: readonly ('jpeg' | 'png' | 'gif')[]) {
  try {
    return readLocalImage({ cwd, path, maxBytes: 5 * 1024 * 1024, formats, staticGif: true });
  } catch {
    throw new CliError(
      '节点图片必须是允许格式的本地图片且不超过5MiB；stage=image-validation，nodeUpdateSent=false',
      'NODE_IMAGE_INVALID',
    );
  }
}

/** The journal stores only hashes; recovery can confirm exact state but cannot replay a write. */
export async function verifyNodeInfoOperation(input: NodeInput, record: RemoteOperationSnapshot) {
  const info = await readNodeInfo({ ...input, node: Number(record.operation.targetId) });
  const op = record.operation;
  return {
    confirmed:
      op.state === 'prepared' ||
      hash(info) === (op.state === 'rejected' ? op.previousStateSha256 : op.desiredStateSha256),
    node: info,
    ...(op.state === 'prepared' ? { outcome: 'not-sent' as const } : {}),
  };
}

/**
 * 已有展品基础资料：明确字段更新、封面快照上传及同投影恢复；不修改来源、版本或作者缓存。
 * 资料与素材是两次独立副作用。素材失败/并发变化不建立伪展品意图，已发送未知请求不重发。
 * 命令层负责参数/输出，mutation负责确认、同节点保护及远端意图；本模块负责资料业务。
 */
import { CliError } from '../../core/errors';
import { FServiceAPI } from '../../platform/api';
import { object, responseData } from '../../platform/response';
import type { RemoteOperationSnapshot } from '../../local/remoteOperations';
import { readLocalImage } from '../shared/imageInput';
import { digest, operationScope, type ExhibitInput } from './access';
import { readExhibitEditFacts, type ExhibitEditFacts } from './details';
import { runExhibitMutation } from './mutation';
import { assertNodeAccount } from '../node/service';

type ExhibitInfoFields = {
  title?: string;
  intro?: string;
  tags?: string[];
  clearTags?: boolean;
  cover?: string;
};
export type ExhibitInfoUpdateInput = ExhibitInput & ExhibitInfoFields & { exhibitId: string };
type InfoChanges = { presentableTitle?: string; presentableIntro?: string; tags?: string[]; coverImages?: string[] };

function changes(input: ExhibitInfoFields): InfoChanges {
  const result: InfoChanges = {};
  if (input.title !== undefined) {
    if (typeof input.title !== 'string' || !input.title || input.title.length > 100)
      throw new CliError('展品标题不能为空且不超过100字符', 'EXHIBIT_TITLE_INVALID');
    result.presentableTitle = input.title;
  }
  if (input.intro !== undefined) {
    if (typeof input.intro !== 'string' || input.intro.length > 200)
      throw new CliError('展品简介不超过200字符，空串表示清空', 'EXHIBIT_INTRO_INVALID');
    result.presentableIntro = input.intro;
  }
  if (input.tags !== undefined && input.clearTags)
    throw new CliError('标签替换与清空不能同时使用', 'EXHIBIT_TAGS_CONFLICT');
  if (input.tags !== undefined) {
    if (!Array.isArray(input.tags) || input.tags.some((tag) => typeof tag !== 'string'))
      throw new CliError('展品标签须为字符串数组', 'EXHIBIT_TAGS_INVALID');
    const tags = input.tags.map((tag) => tag.replaceAll('#', ''));
    if (tags.length > 20 || tags.some((tag) => !tag || tag.length > 20) || new Set(tags).size !== tags.length)
      throw new CliError('展品标签最多20项，每项非空且不超过20字符，不得重复', 'EXHIBIT_TAGS_INVALID');
    result.tags = tags;
  } else if (input.clearTags) result.tags = [];
  return result;
}
function projectInfo(facts: ExhibitEditFacts, patch: InfoChanges): ExhibitEditFacts {
  return {
    ...facts,
    exhibit: {
      ...facts.exhibit,
      ...(patch.presentableTitle === undefined ? {} : { presentableTitle: patch.presentableTitle }),
    },
    ...(patch.presentableIntro === undefined ? {} : { presentableIntro: patch.presentableIntro }),
    ...(patch.tags === undefined ? {} : { tags: patch.tags }),
    ...(patch.coverImages === undefined ? {} : { coverImages: patch.coverImages }),
  };
}
function assertInfoEditable(facts: ExhibitEditFacts): void {
  if (facts.exhibit.resourceType?.includes('主题'))
    throw new CliError('主题展品不开放资料编辑，请使用properties管理实际配置', 'EXHIBIT_THEME_INFO_UNSUPPORTED');
}
function resultInfo(facts: ExhibitEditFacts) {
  return {
    presentableId: facts.exhibit.presentableId,
    presentableName: facts.exhibit.presentableName,
    presentableTitle: facts.exhibit.presentableTitle,
    presentableIntro: facts.presentableIntro,
    tags: facts.tags,
    coverImages: facts.coverImages,
    subjectType: facts.exhibit.subjectType,
    version: facts.exhibit.version,
    onlineStatus: facts.exhibit.onlineStatus,
  };
}

/** Validate and capture local bytes before the confirmation for either update or create. */
export function prepareExhibitInfo(input: ExhibitInfoFields & { cwd: string }) {
  if ([input.title, input.intro, input.tags, input.cover].every((value) => value === undefined) && !input.clearTags)
    throw new CliError('请提供展品标题、简介、标签或封面修改', 'EXHIBIT_UPDATE_EMPTY');
  const explicit = changes(input);
  let cover: ReturnType<typeof readLocalImage> | undefined;
  if (input.cover !== undefined) {
    try {
      cover = readLocalImage({
        cwd: input.cwd,
        path: input.cover,
        formats: ['jpeg', 'png', 'gif'],
        maxBytes: 5 * 1024 * 1024,
      });
    } catch {
      throw new CliError(
        '封面须为5MiB以内的本地JPEG/PNG/GIF；stage=image-validation，exhibitUpdateSent=false',
        'EXHIBIT_COVER_INVALID',
      );
    }
  }
  return { explicit, cover };
}

type PreparedExhibitInfo = ReturnType<typeof prepareExhibitInfo>;

/** Show the approved fields and image path without exposing captured bytes. */
export function exhibitInfoPreview(changes: InfoChanges, cover: PreparedExhibitInfo['cover']) {
  return {
    changes,
    ...(cover
      ? {
          cover: { path: cover.absolutePath, format: cover.format },
          warning: 'CLI不裁剪；图片上传成功不代表展品资料已保存',
        }
      : {}),
  };
}

/** 确认后才上传明确本地封面并提交一次资料PUT；任何未知只保留日志，调用exhibit recover核验。 */
export async function updateExhibitInfo(
  input: ExhibitInfoUpdateInput,
  createdCollection?: { nodeId: number; prepared: PreparedExhibitInfo },
) {
  const scope = operationScope(input);
  let uploadAttempted = false;
  let exhibitUpdateSent = false;
  const assertActor = () => {
    try {
      assertNodeAccount(input, scope.userId, scope.env);
    } catch (error) {
      if (uploadAttempted && !exhibitUpdateSent && error instanceof CliError)
        throw new CliError(
          '封面上传后主体变化；stage=before-exhibit-update，exhibitUpdateSent=false，已上传素材不自动删除。',
          error.code,
        );
      throw error;
    }
  };
  try {
    const { explicit, cover } = createdCollection?.prepared ?? prepareExhibitInfo(input);
    const before = await readExhibitEditFacts(input);
    assertActor();
    if (createdCollection && (before.exhibit.subjectType !== 5 || before.exhibit.nodeId !== createdCollection.nodeId))
      throw new CliError('资料操作的展品类型或节点与创建结果不一致', 'EXHIBIT_COLLECTION_CHANGED');
    assertInfoEditable(before);
    const changed: InfoChanges = {};
    for (const key of Object.keys(explicit) as (keyof InfoChanges)[]) {
      const previous = key === 'presentableTitle' ? before.exhibit.presentableTitle : before[key];
      if (JSON.stringify(explicit[key]) !== JSON.stringify(previous)) Object.assign(changed, { [key]: explicit[key] });
    }
    const read = () => readExhibitEditFacts(input);
    const makePlan = () => ({
      body: { presentableId: input.exhibitId, ...changed },
      expected: projectInfo(before, changed),
    });
    const send = input.apis?.updatePresentable ?? ((params) => FServiceAPI.Exhibit.updatePresentable(params as never));
    const after = await runExhibitMutation(input, {
      exhibitId: input.exhibitId,
      node: before.exhibit.nodeId,
      action: 'info',
      before,
      read,
      send: async (body) => {
        exhibitUpdateSent = true;
        return send(body);
      },
      preview: {
        action: 'info',
        exhibitId: input.exhibitId,
        nodeId: before.exhibit.nodeId,
        before: resultInfo(before),
        ...exhibitInfoPreview(changed, cover),
      },
      ...(cover
        ? {
            prepare: async () => {
              try {
                uploadAttempted = true;
                const raw = await (input.apis?.uploadImage ?? ((params) => FServiceAPI.Storage.uploadImage(params)))({
                  file: cover.bytes,
                });
                assertActor();
                const data = responseData(raw, 'EXHIBIT_COVER_UPLOAD_FAILED');
                if (!object(data) || typeof data.url !== 'string' || !data.url.trim())
                  throw new Error('invalid upload response');
                changed.coverImages = [data.url];
                return makePlan();
              } catch (error) {
                assertActor();
                throw new CliError(
                  '封面上传失败或上传后核验未通过；stage=image-upload，exhibitUpdateSent=false，已上传素材不自动删除或重试。',
                  error instanceof CliError ? error.code : 'EXHIBIT_COVER_UPLOAD_FAILED',
                );
              }
            },
          }
        : makePlan()),
    }).catch((error: unknown) => {
      if (uploadAttempted && !exhibitUpdateSent && error instanceof CliError)
        throw new CliError(
          '封面上传或随后核验未通过；stage=before-exhibit-update，exhibitUpdateSent=false，已上传素材不自动删除或重试。',
          error.code,
        );
      throw error;
    });
    assertActor();
    return {
      exhibitId: input.exhibitId,
      nodeId: after.exhibit.nodeId,
      changed: digest(after) !== digest(before),
      fields: Object.keys(changed),
      exhibit: resultInfo(after),
    };
  } catch (error) {
    // 已经拒绝返回且保留sending时，仍核原主体，但保留安全UNKNOWN中的操作ID和恢复入口。
    try {
      assertActor();
    } catch (contextError) {
      if (!(error instanceof CliError && error.code === 'EXHIBIT_WRITE_UNKNOWN')) throw contextError;
    }
    throw error;
  }
}

/** 仅用与写入一致的完整投影核prepared/rejected/sending；返回可收尾事实，绝不上传或重发PUT。 */
export async function verifyExhibitInfoOperation(input: ExhibitInput, record: RemoteOperationSnapshot) {
  const scope = operationScope(input);
  try {
    const op = record.operation;
    if (op.editAction !== 'info') throw new CliError('展品资料恢复动作不匹配', 'EXHIBIT_RECOVERY_UNSUPPORTED');
    const state = await readExhibitEditFacts({ ...input, exhibitId: op.targetId });
    assertNodeAccount(input, scope.userId, scope.env);
    if (state.exhibit.nodeId !== Number(op.sourceId))
      throw new CliError('恢复记录与展品节点不匹配', 'EXHIBIT_RECOVERY_CONFLICT');
    assertInfoEditable(state);
    return {
      confirmed:
        op.state === 'prepared' ||
        digest(state) === (op.state === 'rejected' ? op.previousStateSha256 : op.desiredStateSha256),
      exhibitId: state.exhibit.presentableId,
    };
  } finally {
    assertNodeAccount(input, scope.userId, scope.env);
  }
}

/** 合集 listing：标题、封面、简介、标签；不发布、不改目录或收录规则。 */

import { readLocalImage } from '../shared/imageInput';
import { CliError } from '../../core/errors';
import { headlessPrompts, silentReporter } from '../../core/headlessInteraction';
import type { InteractionOptions } from '../../ports/interaction';
import { updateCollectionIdentity } from '../../local/identity';
import { FServiceAPI, classifyApiResponse } from '../../platform/api';
import {
  platformResponseMessage,
  platformRejectionDescription,
  platformFailureMessage,
  safePlatformMessage,
} from '../../core/platformError';
import { getEnv } from '../env';
import { resolveCollectionTarget, type CollectionTargetApis } from './target';
import { assertCollectionWriteTarget, captureCollectionWriteTarget, recheckCollectionWriteTarget } from './writeTarget';
import {
  assertCollectionTagMode,
  collectionTagsPreview,
  validateCollectionTags,
  type AvailableCollectionTags,
} from './tags';

export type CollectionListingApis = CollectionTargetApis & {
  update?: (params: Record<string, unknown>) => Promise<unknown>;
  uploadImage?: (params: { file: Buffer }) => Promise<unknown>;
  availableTags?: AvailableCollectionTags;
};

function assertWritable(target: Awaited<ReturnType<typeof resolveCollectionTarget>>): void {
  if (Number(target.info.status) === 2) throw new CliError('冻结合集不能修改信息', 'COLLECTION_FROZEN');
  if (target.info.rssSource === 'yes' || (typeof target.info.feedUrl === 'string' && target.info.feedUrl.trim())) {
    throw new CliError('RSS 合集当前不支持 CLI 信息维护', 'COLLECTION_RSS_READONLY');
  }
}

function readCover(cwd: string, source: string): Buffer {
  try {
    return readLocalImage({
      cwd,
      path: source,
      maxBytes: 5 * 1024 * 1024,
      formats: ['jpeg', 'png', 'gif'],
      staticGif: true,
    }).bytes;
  } catch (error) {
    if (error instanceof CliError && error.code === 'IMAGE_TOO_LARGE')
      throw new CliError('封面不能超过 5MB', 'COLLECTION_COVER_TOO_LARGE');
    throw new CliError('封面必须是存在的 JPG、PNG 或静态 GIF 本地图片', 'COLLECTION_COVER_INVALID');
  }
}

async function uploadCover(file: Buffer, apis?: CollectionListingApis): Promise<string> {
  const upload = apis?.uploadImage ?? ((params) => FServiceAPI.Storage.uploadImage(params as never));
  const result = await upload({ file });
  if (
    !result ||
    typeof result !== 'object' ||
    Array.isArray(result) ||
    classifyApiResponse(result).kind !== 'success' ||
    !('data' in result) ||
    !result.data ||
    typeof result.data !== 'object' ||
    Array.isArray(result.data)
  ) {
    throw new CliError(
      platformResponseMessage(result) ?? '封面上传不是完整的成功响应，请核对后再试',
      'COLLECTION_COVER_UPLOAD_INVALID',
    );
  }
  const url = 'url' in result.data ? result.data.url : undefined;
  if (typeof url !== 'string' || !url.trim())
    throw new CliError('封面上传未返回图片 URL', 'COLLECTION_COVER_UPLOAD_INVALID');
  return url;
}

type ListingReadCode = 'COLLECTION_LISTING_RESPONSE_INVALID' | 'COLLECTION_LISTING_VERIFY_FAILED';

function readText(
  info: Record<string, unknown>,
  field: 'title' | 'intro',
  code: ListingReadCode = 'COLLECTION_LISTING_RESPONSE_INVALID',
): string {
  const value = field === 'title' ? (info.resourceTitle ?? info.title) : (info.intro ?? '');
  if (typeof value !== 'string') throw new CliError('线上合集展示字段格式不可信，不能确认资料是否相同', code);
  return value;
}

function readTags(
  info: Record<string, unknown>,
  code: ListingReadCode = 'COLLECTION_LISTING_RESPONSE_INVALID',
): string[] {
  const value = info.tags;
  if (!Array.isArray(value) || value.some((tag) => typeof tag !== 'string'))
    throw new CliError('线上合集标签格式不可信，不能确认标签是否相同', code);
  return value;
}

function sameTags(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((tag, index) => tag === right[index]);
}

/** 仅提交显式字段的真实差异；无资料写入时，目标标题缓存仍可单独校正。 */
export async function updateCollectionListing(
  input: InteractionOptions & {
    cwd: string;
    selector?: string;
    title?: string;
    intro?: string;
    cover?: string;
    tags?: string[];
    clearTags?: boolean;
    editTags?: boolean;
    editTagsInteraction?: (context: {
      current: unknown;
      resourceTypeCode: string;
      availableTags?: AvailableCollectionTags;
    }) => Promise<string[]>;
    json?: boolean;
    yes?: boolean;
    homeDir?: string;
    apis?: CollectionListingApis;
  },
): Promise<Record<string, unknown>> {
  const env = getEnv();
  assertCollectionTagMode(input);
  if (
    input.title === undefined &&
    input.intro === undefined &&
    input.cover === undefined &&
    input.tags === undefined &&
    !input.clearTags &&
    !input.editTags
  ) {
    throw new CliError('至少提供一个 listing 修改项', 'COLLECTION_LISTING_EMPTY');
  }
  const target = await resolveCollectionTarget(input);
  assertWritable(target);
  const anchor = captureCollectionWriteTarget(target, env);
  assertCollectionWriteTarget(input, anchor);
  const payload: Record<string, unknown> = { resourceId: target.resourceId };
  let title: string | undefined;
  if (input.title !== undefined) {
    title = input.title.trim();
    if (!title) throw new CliError('请输入合集标题', 'COLLECTION_TITLE_REQUIRED');
    if (title.length > 100) throw new CliError('合集标题不超过100个字符', 'COLLECTION_TITLE_TOO_LONG');
  }
  let intro: string | undefined;
  if (input.intro !== undefined) {
    intro = input.intro.trim();
    if (intro.length > 200) throw new CliError('简介不能超过200个字符', 'COLLECTION_INTRO_TOO_LONG');
  }
  let coverFile: Buffer | undefined;
  if (input.cover !== undefined) {
    if (!input.cover.trim()) throw new CliError('请提供封面文件路径；当前不支持清空封面', 'COLLECTION_COVER_REQUIRED');
    coverFile = readCover(input.cwd, input.cover);
  }
  let tags = input.tags !== undefined ? validateCollectionTags(input.tags) : input.clearTags ? [] : undefined;
  if (input.editTags) {
    if (!input.editTagsInteraction) throw new CliError('--edit-tags 需要显式交互能力', 'COLLECTION_TAGS_TTY_REQUIRED');
    tags = await input.editTagsInteraction({
      current: Array.isArray(target.info.tags) ? [...target.info.tags] : target.info.tags,
      resourceTypeCode: target.typeCode,
      availableTags: input.apis?.availableTags,
    });
    const validatedTags = validateCollectionTags(tags);
    if (validatedTags.some((tag, index) => tag !== tags![index]))
      throw new CliError('标签编辑结果不是规范值，未提交修改', 'COLLECTION_TAG_INVALID');
  }
  // 请求意图与差异载荷分开：等待期间原本同值的显式字段也不能被静默遗漏。
  const initialTags = tags === undefined ? undefined : [...readTags(target.info)];
  if (title !== undefined && title !== readText(target.info, 'title')) payload.resourceTitle = title;
  if (intro !== undefined && intro !== readText(target.info, 'intro')) payload.intro = intro;
  if (tags !== undefined && !sameTags(tags, initialTags!)) payload.tags = tags;
  const recheckTarget = async () => {
    const fresh = await recheckCollectionWriteTarget(input, anchor);
    assertWritable(fresh);
    if (input.editTags && initialTags !== undefined && !sameTags(initialTags, readTags(fresh.info))) {
      throw new CliError('线上标签在编辑期间已变化，请重新读取后编辑', 'COLLECTION_TAGS_CHANGED');
    }
    if (
      (title !== undefined && !Object.hasOwn(payload, 'resourceTitle') && readText(fresh.info, 'title') !== title) ||
      (intro !== undefined && !Object.hasOwn(payload, 'intro') && readText(fresh.info, 'intro') !== intro) ||
      (tags !== undefined && !Object.hasOwn(payload, 'tags') && !sameTags(readTags(fresh.info), tags))
    ) {
      throw new CliError('原本相同的显式资料在等待期间已变化，请重新读取后修改', 'COLLECTION_LISTING_BASELINE_CHANGED');
    }
    return fresh;
  };
  const syncTitleCache = (verified: Awaited<ReturnType<typeof resolveCollectionTarget>>, wrote: boolean) => {
    if (title === undefined) return;
    const code = wrote ? 'COLLECTION_LISTING_LOCAL_CHANGED' : 'COLLECTION_TARGET_CHANGED';
    assertCollectionWriteTarget(input, anchor, code);
    if (!verified.local) return;
    assertCollectionWriteTarget(input, captureCollectionWriteTarget(verified), code);
    if (verified.local.title === title) return;
    try {
      updateCollectionIdentity(input.cwd, verified.local.n, { title });
    } catch {
      throw new CliError(
        wrote
          ? '合集资料已保存并读回，但本地标题缓存同步失败；请核对缓存，勿重发资料PUT。'
          : '合集资料没有变化，未发送资料PUT；本地标题缓存同步失败，请核对本地文件。',
        'COLLECTION_LISTING_CACHE_SYNC_FAILED',
      );
    }
  };
  if (Object.keys(payload).length === 1 && !coverFile) {
    const verified = await recheckTarget();
    syncTitleCache(verified, false);
    return payload;
  }
  const update = input.apis?.update ?? ((params) => FServiceAPI.Resource.update(params as never));
  // 上传也是远端写入，必须在所有输入校验与确认之后；保留本次已校验的字节。
  if (coverFile)
    (input.reporter ?? silentReporter).warn(
      '提示：CLI 不提供封面裁剪，将上传原图；请先在本地确认构图、尺寸和展示效果。',
    );
  const fields = Object.keys(payload).filter((key) => key !== 'resourceId');
  if (coverFile) fields.push('coverImages');
  await (input.prompts ?? headlessPrompts).confirmWrite(
    `修改合集展示信息\n目标：${target.resourceName} (${target.resourceId})\n${fields.join('、')}${Object.hasOwn(payload, 'tags') ? `\n标签：${collectionTagsPreview(tags!)}` : ''}`,
    input.yes,
  );
  await recheckTarget();
  const cover = coverFile ? await uploadCover(coverFile, input.apis) : undefined;
  if (cover !== undefined) {
    payload.coverImages = [cover];
    await recheckTarget();
  }
  assertCollectionWriteTarget(input, anchor);
  const unconfirmed = (error?: unknown) => {
    const reason = platformFailureMessage(error, '');
    return new CliError(
      `合集展示信息写入未获明确成功确认；${reason ? `平台返回：${reason}；` : ''}请先到 Console 核对线上资料，勿直接重发。`,
      'COLLECTION_LISTING_WRITE_UNCONFIRMED',
    );
  };
  let result: unknown;
  try {
    result = await update(payload);
  } catch (error) {
    const rejection = platformRejectionDescription(error);
    if (rejection) throw new CliError(rejection.message, 'COLLECTION_LISTING_WRITE_REJECTED');
    // 读回不能替代本次写确认，也不能泄露原始请求诊断。
    throw unconfirmed(error);
  }
  const outcome = classifyApiResponse(result);
  if (outcome.kind === 'rejected')
    throw new CliError(
      platformResponseMessage(result) ?? '平台明确拒绝合集资料修改',
      'COLLECTION_LISTING_WRITE_REJECTED',
    );
  if (outcome.kind !== 'success') {
    throw unconfirmed();
  }
  let verified: Awaited<ReturnType<typeof resolveCollectionTarget>>;
  try {
    verified = await resolveCollectionTarget({ ...input, selector: `id:${target.resourceId}` });
  } catch (error) {
    const reason = error instanceof CliError ? safePlatformMessage(error.message) : platformFailureMessage(error, '');
    throw new CliError(
      `合集资料写入已发送，但读回无法核验${reason ? `：${reason}` : ''}；请先到 Console 核对线上资料，勿直接重发。`,
      'COLLECTION_LISTING_VERIFY_FAILED',
    );
  }
  if (
    (title !== undefined && readText(verified.info, 'title', 'COLLECTION_LISTING_VERIFY_FAILED') !== title) ||
    (intro !== undefined && readText(verified.info, 'intro', 'COLLECTION_LISTING_VERIFY_FAILED') !== intro) ||
    (tags !== undefined && !sameTags(readTags(verified.info, 'COLLECTION_LISTING_VERIFY_FAILED'), tags)) ||
    (cover !== undefined && (!Array.isArray(verified.info.coverImages) || verified.info.coverImages[0] !== cover))
  ) {
    throw new CliError(
      '合集展示信息写入后复核不一致；请执行 collection update 前先确认线上状态',
      'COLLECTION_LISTING_VERIFY_FAILED',
    );
  }
  syncTitleCache(verified, true);
  return payload;
}

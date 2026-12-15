/** 合集标签只在内存编辑；不承担资料写入、发行或上架。 */
import { CliError } from '../../core/errors';
import { headlessPrompts } from '../../core/headlessInteraction';
import type { InteractionOptions } from '../../ports/interaction';
import { FServiceAPI } from '../../platform/api';
import { responseData } from '../../platform/response';
import { throwPlatformReadError } from '../../platform/readRequest';

export type AvailableCollectionTags = (params: { resourceTypeCode: string }) => Promise<unknown>;
export type CollectionTagRecommendation = { tagId: string; tagName: string; tagType: 1 | 2; tagNote?: string };
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** 根入口须在本地事务恢复前拒绝可立即判定的误用；域层也保留同一边界。 */
export function assertCollectionTagMode(
  input: InteractionOptions & { tags?: readonly string[]; clearTags?: boolean; editTags?: boolean; json?: boolean },
): void {
  if ([input.tags !== undefined, !!input.clearTags, !!input.editTags].filter(Boolean).length > 1) {
    throw new CliError('--tag、--clear-tags、--edit-tags 不能同时使用', 'COLLECTION_TAGS_CONFLICT');
  }
  if (input.editTags && (input.json || !(input.prompts ?? headlessPrompts).isInteractive())) {
    throw new CliError(
      '--edit-tags 仅支持交互终端且不能与 --json 合用；脚本请使用 --tag 或 --clear-tags',
      'COLLECTION_TAGS_TTY_REQUIRED',
    );
  }
}

/** 与显式--tag保持同一约束；不把逗号拆成多个标签。 */
export function validateCollectionTags(raw: string[]): string[] {
  const tags = raw.map((item) => item.trim().replaceAll('#', ''));
  if (tags.some((item) => !item)) throw new CliError('标签不能包含空项', 'COLLECTION_TAG_EMPTY');
  if (tags.length > 20) throw new CliError('标签最多 20 个', 'COLLECTION_TAGS_TOO_MANY');
  if (tags.some((item) => item.length > 20)) throw new CliError('单个标签不能超过20个字符', 'COLLECTION_TAG_TOO_LONG');
  if (new Set(tags).size !== tags.length) throw new CliError('标签不能重复', 'COLLECTION_TAG_DUPLICATE');
  return tags;
}

/** JSON先转义控制字符，再转义不可见格式/分行字符；不修改待提交值。 */
export function collectionTagsPreview(tags: readonly string[]): string {
  return JSON.stringify(tags).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, (char) =>
    char
      .split('')
      .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`)
      .join(''),
  );
}

/** 完整读取平台推荐/活动标签；异常或坏结构不能转为空列表。 */
export async function readCollectionTagRecommendations(
  resourceTypeCode: string,
  availableTags?: AvailableCollectionTags,
): Promise<CollectionTagRecommendation[]> {
  const invalid = () =>
    new CliError('无法完整读取合集标签，请核对平台后重试；本次未提交修改', 'COLLECTION_TAGS_RESPONSE_INVALID');
  let response: unknown;
  try {
    response = await (availableTags ?? ((params) => FServiceAPI.Resource.availableTags(params)))({ resourceTypeCode });
  } catch (error) {
    throwPlatformReadError(error, {
      code: 'COLLECTION_TAGS_RESPONSE_INVALID',
      message: '无法完整读取合集标签，请核对平台后重试；本次未提交修改',
    });
  }
  const data = responseData(response, 'COLLECTION_TAGS_RESPONSE_INVALID');
  if (!Array.isArray(data)) throw invalid();
  for (const row of data) {
    if (
      !record(row) ||
      typeof row.tagId !== 'string' ||
      !row.tagId.trim() ||
      typeof row.tagName !== 'string' ||
      !row.tagName ||
      ![1, 2].includes(row.tagType as number) ||
      (row.tagNote !== undefined && typeof row.tagNote !== 'string')
    )
      throw invalid();
  }
  return data as CollectionTagRecommendation[];
}

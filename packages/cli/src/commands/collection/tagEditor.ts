/** 合集标签的命令侧内存菜单；平台数据与字段规则由领域能力提供。 */
import { CliError } from '../../core/errors';
import { terminalPrompts, terminalReporter } from '../../adapters/terminalInteraction';
import type { InteractionOptions } from '../../ports/interaction';
import {
  collectionTagsPreview,
  validateCollectionTags,
  readCollectionTagRecommendations,
  type AvailableCollectionTags,
} from '../../domain/collection/tags';

async function prompt<T>(ask: () => Promise<T>): Promise<T> {
  try {
    return await ask();
  } catch (error) {
    const cancelled =
      (error instanceof CliError && ['CANCELLED', 'FORM_CANCELLED'].includes(error.code ?? '')) ||
      (error instanceof Error && ['ExitPromptError', 'AbortPromptError'].includes(error.name));
    throw new CliError(
      cancelled ? '已取消标签编辑，未提交修改' : '标签编辑未能完成，未提交修改',
      cancelled ? 'FORM_CANCELLED' : 'COLLECTION_TAGS_PROMPT_FAILED',
    );
  }
}

/** 独立入口的内存菜单：原平台名称不归一化，旧非法值只能显式移除。 */
export async function editCollectionTags(
  input: InteractionOptions & {
    current: unknown;
    resourceTypeCode: string;
    availableTags?: AvailableCollectionTags;
  },
): Promise<string[]> {
  if (!Array.isArray(input.current) || input.current.some((tag) => typeof tag !== 'string')) {
    throw new CliError('当前合集标签不是完整字符串数组，未提交修改', 'COLLECTION_TAGS_RESPONSE_INVALID');
  }
  const tags: string[] = [...input.current];
  const available = await readCollectionTagRecommendations(input.resourceTypeCode, input.availableTags);
  const eligible = available
    .map((row, index) => ({ ...row, index }))
    .filter((row) => {
      try {
        return validateCollectionTags([row.tagName])[0] === row.tagName;
      } catch {
        return false;
      }
    });
  if (eligible.length !== available.length)
    (input.reporter ?? terminalReporter).warn(
      '提示：部分推荐/活动标签不符合当前标签约束，未提供选择；不会截断或改写。',
    );
  for (;;) {
    const choices = [
      { name: '完成编辑', value: 'done' },
      { name: '取消全部修改', value: 'cancel' },
    ];
    if (tags.length < 20) {
      choices.push({ name: '添加一个自定义标签', value: 'custom' });
      const offered = new Set(tags);
      for (const row of eligible)
        if (!offered.has(row.tagName)) {
          offered.add(row.tagName);
          choices.push({
            name: `【${row.tagType === 1 ? '推荐' : '活动'}】${collectionTagsPreview([row.tagName])}${row.tagNote ? ` — ${collectionTagsPreview([row.tagNote.slice(0, 100)])}` : ''}`,
            value: `add:${row.index}`,
          });
        }
    }
    choices.push(
      ...tags.map((tag, index) => ({ name: `移除 ${collectionTagsPreview([tag])}`, value: `remove:${index}` })),
    );
    const choice = await prompt(() =>
      (input.prompts ?? terminalPrompts).selectQuestion(
        `编辑合集标签（${tags.length}/20）：${collectionTagsPreview(tags)}`,
        choices,
        'stderr',
      ),
    );
    if (!choices.some((row) => row.value === choice))
      throw new CliError('标签选择无效，未提交修改', 'COLLECTION_TAGS_SELECTION_INVALID');
    if (choice === 'cancel') throw new CliError('已取消标签编辑，未提交修改', 'FORM_CANCELLED');
    if (choice.startsWith('remove:')) {
      tags.splice(Number(choice.slice(7)), 1);
      continue;
    }
    if (choice.startsWith('add:')) {
      tags.push(available[Number(choice.slice(4))]!.tagName);
      continue;
    }
    const custom =
      choice === 'custom'
        ? await prompt(() =>
            (input.prompts ?? terminalPrompts).askInput('输入一个标签（最多20字符；逗号作为标签文字）', 'stderr'),
          )
        : undefined;
    try {
      if (custom !== undefined) tags.push(...validateCollectionTags([...tags, custom]).slice(tags.length));
      else {
        const valid = validateCollectionTags(tags);
        if (valid.some((tag, index) => tag !== tags[index]))
          throw new CliError('现有标签格式不符合约束，请移除后重新添加', 'COLLECTION_TAG_INVALID');
        return [...tags];
      }
    } catch (error) {
      if (!(error instanceof CliError)) throw error;
      (input.reporter ?? terminalReporter).warn(error.message);
    }
  }
}

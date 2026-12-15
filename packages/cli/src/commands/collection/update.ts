import { assertCollectionTagMode } from '../../domain/collection/tags';
import { withCommandExecution } from '../shared/execution';
/** 合集 listing 命令。 */

import { terminalPrompts, terminalReporter } from '../../adapters/terminalInteraction';
import { Command } from 'commander';
import { readSharedOptions } from '../../core/cliArgs';
import { resolveCwd } from '../../local/context';
import { editCollectionTags } from './tagEditor';
import { updateCollectionListing } from '../../domain/collection/listing';
import { addCollectionOptions } from './options';

/** 装配合集 listing 更新命令。 */
export function createCollectionUpdateCommand(): Command {
  return withCommandExecution(
    addCollectionOptions(new Command('update'))
      .description('修改合集标题、封面、简介、标签；不发布、不上架')
      .option('--title <text>', '合集标题')
      .option('--intro <text>', '合集简介')
      .option('--cover <path>', '本地封面图片')
      .option(
        '--tag <text>',
        '添加或设置一个标签，可重复；不传时保持原标签',
        (value: string, previous: string[] = []) => [...previous, value],
        [],
      )
      .option('--clear-tags', '清空全部标签；不能与 --tag、--edit-tags 同用')
      .option('--edit-tags', '在交互终端编辑推荐、活动与自定义标签；不能与 --tag、--clear-tags、--json 同用')
      .action(async function (
        this: Command,
        options: {
          title?: string;
          intro?: string;
          cover?: string;
          tag?: string[];
          clearTags?: boolean;
          editTags?: boolean;
        },
      ) {
        const shared = readSharedOptions(this);
        const saved = await updateCollectionListing({
          editTagsInteraction: (context) =>
            editCollectionTags({ ...context, prompts: terminalPrompts, reporter: terminalReporter }),
          prompts: terminalPrompts,
          reporter: terminalReporter,
          cwd: resolveCwd(shared.cwd),
          selector: shared.file,
          title: options.title,
          intro: options.intro,
          cover: options.cover,
          ...(options.tag?.length ? { tags: options.tag } : {}),
          clearTags: options.clearTags,
          editTags: options.editTags,
          yes: shared.yes,
          json: shared.json,
        });
        // 域层只返回固定目标已核验的实际差异；参数同值和标题缓存校正不计入 changed。
        const updated: Record<string, unknown> = {};
        for (const [source, publicName] of [
          ['resourceTitle', 'title'],
          ['intro', 'intro'],
          ['tags', 'tags'],
        ] as const) {
          if (Object.hasOwn(saved, source)) updated[publicName] = saved[source];
        }
        if (Array.isArray(saved.coverImages) && saved.coverImages.length) updated.cover = saved.coverImages[0];
        const receipt = { resourceId: saved.resourceId, changed: Object.keys(updated).length > 0, updated };
        if (shared.json) console.log(JSON.stringify(receipt));
        else {
          const safe = (value: unknown): string =>
            Array.isArray(value)
              ? `[${value.map(safe).join(', ')}]`
              : String(value).replace(
                  /[\p{Cc}\p{Cf}\u2028\u2029]/gu,
                  (char) => `\\u${char.codePointAt(0)!.toString(16).padStart(4, '0')}`,
                );
          console.log(
            receipt.changed
              ? `合集 ${safe(receipt.resourceId)}：已保存资料，未发布、未上架\n${Object.entries(updated)
                  .map(([key, value]) => `${key}：${safe(value)}`)
                  .join('\n')}`
              : `合集 ${safe(receipt.resourceId)}：没有变更，未提交更新`,
          );
        }
      }),
    {
      scope: 'collection',
      preflight: (context) => {
        const { option, json } = context;
        const tags = option('tag');
        assertCollectionTagMode({
          prompts: { ...terminalPrompts, isInteractive: () => context.interactive },
          ...(Array.isArray(tags) && tags.length ? { tags } : {}),
          clearTags: option('clearTags') === true,
          editTags: option('editTags') === true,
          json,
        });
      },
    },
    {},
  );
}

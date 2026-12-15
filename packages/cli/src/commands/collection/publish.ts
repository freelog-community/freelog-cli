import { withCommandExecution } from '../shared/execution';
/** 合集发布命令。 */
import { Command } from 'commander';
import { terminalPrompts, terminalReporter } from '../../adapters/terminalInteraction';
import { readSharedOptions } from '../../core/cliArgs';
import { CliError } from '../../core/errors';
import { recoverCollectionItemOperation } from '../../domain/collection/itemAuthorization';
import {
  assertCollectionOperationActor,
  collectionOperations,
  collectionOperationScope,
} from '../../domain/collection/operations';
import { inspectCollectionPublishIntent, publishCollection } from '../../domain/collection/publish';
import { resolveCollectionTarget } from '../../domain/collection/target';
import { resolveCwd } from '../../local/context';
import { addCollectionOptions } from './options';

/** 装配合集发布与未知结果核验命令。 */
export function createCollectionPublishCommand(): Command {
  const publish = addCollectionOptions(new Command('publish'))
    .description('发布本地合集表单，并按需原子合并服务端目录草稿；不会上架')
    .option('--include-items <mode>', 'auto、yes 或 no', 'auto')
    .action(async function (this: Command, options: { includeItems: string }) {
      if (options.includeItems !== 'auto' && options.includeItems !== 'yes' && options.includeItems !== 'no')
        throw new CliError('--include-items 仅支持 auto、yes 或 no', 'COLLECTION_MERGE_MODE_INVALID');
      const shared = readSharedOptions(this);
      await publishCollection({
        prompts: terminalPrompts,
        reporter: terminalReporter,
        cwd: resolveCwd(shared.cwd),
        selector: shared.file,
        includeItems: options.includeItems,
        yes: shared.yes,
      });
      console.log('合集变更已发布；未执行上架。');
    });
  addCollectionOptions(publish.command('resume'))
    .description('只读核验合集发布与单品未决操作，支持显式收尾')
    .argument('[operation-id]', '精确单品签约/应用/添加操作ID；省略时查询作者发布及单品未决摘要')
    .option('--apply', '精确核验成功或明确拒绝后收尾；必须与 --yes 合用，后来变稿保留')
    .action(async function (this: Command, operationId: string | undefined, options: { apply?: boolean }) {
      const shared = readSharedOptions(this);
      if (options.apply && !shared.yes)
        throw new CliError(
          '恢复收尾必须显式同时提供 --apply --yes；本次未执行核验或收尾',
          'COLLECTION_RECOVER_NEED_YES',
        );
      const input = {
        prompts: terminalPrompts,
        reporter: terminalReporter,
        cwd: resolveCwd(shared.cwd),
        selector: shared.file,
        apply: options.apply,
        yes: shared.yes,
      };
      if (operationId) {
        console.log(JSON.stringify(await recoverCollectionItemOperation({ ...input, operationId }), null, 2));
        return;
      }
      const actor = collectionOperationScope(input);
      const target = await resolveCollectionTarget(input);
      assertCollectionOperationActor(input, actor);
      const itemOperations = collectionOperations(input, target.resourceId).map(({ operation }) => ({
        operationId: operation.operationId,
        kind: operation.kind,
        state: operation.state,
        targetId: operation.targetId,
        sourceId: operation.sourceId,
      }));
      let summary: Record<string, unknown>;
      try {
        summary = await inspectCollectionPublishIntent({ ...input, selector: `id:${target.resourceId}` });
      } catch (error) {
        if (
          !(error instanceof CliError && error.code === 'COLLECTION_PUBLISH_INTENT_MISSING') ||
          !itemOperations.length
        )
          throw error;
        if (options.apply)
          throw new CliError(
            '当前合集只有单品未决操作。请先运行不带 --apply 的 collection publish resume 查看操作 ID，再指定 ID 收尾',
            'COLLECTION_ITEM_RECOVERY_ID_REQUIRED',
          );
        summary = {
          schemaVersion: 1,
          resourceId: target.resourceId,
          env: actor.env,
          verification: 'no-publish-intent',
          applied: false,
        };
      }
      assertCollectionOperationActor(input, actor);
      console.log(JSON.stringify({ ...summary, itemOperations }, null, 2));
    });
  return withCommandExecution(publish, { scope: 'collection' }, { resume: { pending: 'allow' } });
}

import { COLLECTION_EXECUTION, withCommandExecution } from '../shared/execution';
/** 合集命令组。后续子命令必须只调用 domain/collection，不能接入普通资源领域模块。 */

import { Command } from 'commander';
import { createCollectionBindCommand } from './bind';
import { createCollectionCollectRulesCommand } from './collectRules';
import { createCollectionCreateCommand } from './create';
import { createCollectionDisplayCommand } from './display';
import { createCollectionFormCommand } from './form';
import { createCollectionItemCommand } from './item';
import { addCollectionOptions } from './options';
import { createCollectionPolicyCommand } from './policy';
import { createCollectionPublishCommand } from './publish';
import { createCollectionReadonlyCommands } from './readonly';
import { createCollectionShelfCommands } from './shelf';
import { createCollectionUpdateCommand } from './update';

/** 装配合集顶层命令组。 */
export function createCollectionCommand(): Command {
  const collection = addCollectionOptions(new Command('collection')).description('合集管理');
  collection.addCommand(createCollectionCreateCommand());
  collection.addCommand(createCollectionBindCommand());
  collection.addCommand(createCollectionItemCommand());
  collection.addCommand(createCollectionUpdateCommand());
  collection.addCommand(createCollectionCollectRulesCommand());
  collection.addCommand(createCollectionFormCommand());
  collection.addCommand(createCollectionPublishCommand());
  collection.addCommand(createCollectionDisplayCommand());
  collection.addCommand(createCollectionPolicyCommand());
  for (const command of createCollectionShelfCommands()) collection.addCommand(command);
  for (const command of createCollectionReadonlyCommands()) collection.addCommand(command);
  return withCommandExecution(collection, COLLECTION_EXECUTION, {});
}

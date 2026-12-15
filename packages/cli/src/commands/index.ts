import { AUTHOR_EXECUTION, withCommandExecution } from './shared/execution';
/**
 * 命令注册中心。每个 createXxxCommand 只做：解析参数 → TTY 确认 → 调一个 domain 函数 → 打印结果。
 * 不打平台、不写盘、不含业务规则（铁律见 engineering/研发规范/01-开发规范.md）。
 */

import { Command } from 'commander';
import { addSharedOptions } from '../core/cliArgs';
import { createLoginCommand } from './account/login';
import { createLogoutCommand } from './account/logout';
import { createCollectionCommand } from './collection';
import { createCreateCommand } from './create/create';
import { createExhibitCommand } from './exhibit';
import { createUpdateCommand } from './listing/update';
import { createMarketCommand } from './market';
import { createNodeCommand } from './node';
import { createPolicyListCommand } from './policy/list';
import { createPolicySetCommand } from './policy/set';
import { createPolicyTemplateCommand } from './policy/template';
import { createBindCommand } from './project/bind';
import { createInitCommand } from './project/init';
import { createResourceCommand } from './project/resource';
import { createStatusCommand } from './project/status';
import { createTemplateCommand } from './project/template';
import { createTypeCommand } from './project/type';
import { createOfflineCommand } from './shelf/offline';
import { createOnlineCommand } from './shelf/online';
import { createValidateCommand } from './shelf/validate';
import { createStorageCommand } from './storage';
import { createVersionAttrCommand } from './version/attr';
import { createCreateVersionCommand } from './version/create-version';
import { createVersionDescriptionCommand } from './version/description';
import { registerDraftDescription } from './version/description-draft';
import { createVersionDraftCommand } from './version/draft';
import { createVersionOptionCommand } from './version/option';
import { createVersionSetCommand } from './version/set';
import { createVersionShowCommand } from './version/show';
import { createUpdateVersionCommand } from './version/update-version';

export { addSharedOptions } from '../core/cliArgs';

function createVersionCommand(): Command {
  const version = addSharedOptions(new Command('version'));
  version.description(
    // i18n: cli.command.version.description
    '看线上、管工作稿、改稿',
  );
  version.addCommand(createVersionShowCommand());
  version.addCommand(createVersionSetCommand());
  const draft = createVersionDraftCommand();
  registerDraftDescription(draft);
  version.addCommand(draft);
  version.addCommand(createVersionDescriptionCommand());
  version.addCommand(createVersionAttrCommand());
  version.addCommand(createVersionOptionCommand());
  return withCommandExecution(version, AUTHOR_EXECUTION, {});
}

function createPolicyCommand(): Command {
  const policy = addSharedOptions(new Command('policy'));
  policy.description(
    // i18n: cli.command.policy.description
    '授权策略',
  );
  policy.addCommand(createPolicyListCommand());
  policy.addCommand(createPolicyTemplateCommand());
  policy.addCommand(createPolicySetCommand());
  return withCommandExecution(policy, AUTHOR_EXECUTION, {});
}

/** 组装顶层命令树（名字 → Command）；含 `create-version`/`update-version` 顶层快捷与 `version`/`policy` 组命令。 */
export function createSubCommands(): Record<string, Command> {
  return {
    login: createLoginCommand(),
    logout: createLogoutCommand(),
    init: createInitCommand(),
    template: createTemplateCommand(),
    type: createTypeCommand(),
    resource: createResourceCommand(),
    bind: createBindCommand(),
    status: createStatusCommand(),
    create: createCreateCommand(),
    collection: createCollectionCommand(),
    market: createMarketCommand(),
    node: createNodeCommand(),
    exhibit: createExhibitCommand(),
    storage: createStorageCommand(),
    version: createVersionCommand(),
    'create-version': createCreateVersionCommand(),
    'update-version': createUpdateVersionCommand(),
    update: createUpdateCommand(),
    policy: createPolicyCommand(),
    validate: createValidateCommand(),
    online: createOnlineCommand(),
    offline: createOfflineCommand(),
  };
}

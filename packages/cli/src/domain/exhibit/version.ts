/** Control an existing exhibit's source version separately from its automatic-update setting. */
import semver from 'semver';
import { CliError } from '../../core/errors';
import { headlessPrompts } from '../../core/headlessInteraction';
import { FServiceAPI } from '../../platform/api';
import { assertNodeAccount } from '../node/service';
import { exactId, operationScope, readExhibit, type ExhibitFact, type ExhibitInput } from './access';
import { readExhibitAuthResult, type ExhibitAuthorizationResult } from './authResult';
import { runExhibitMutation } from './mutation';
import { readExhibitSourceVersions } from './sourceVersions';

export type ExhibitVersionAction = 'version' | 'auto-update';

export type ExhibitVersionAuthorization =
  | { status: 'checked'; result: ExhibitAuthorizationResult }
  | { status: 'unknown'; code: 'EXHIBIT_AUTH_OBSERVATION_FAILED'; message: string };

/** 写入已经确认后才观察授权；普通读取失败不能制造写入未知或要求重发版本请求。 */
async function observeAuthorization(
  input: ExhibitInput,
  scope: ReturnType<typeof operationScope>,
  node: number,
  exhibitId: string,
): Promise<ExhibitVersionAuthorization> {
  assertNodeAccount(input, scope.userId, scope.env);
  try {
    return { status: 'checked', result: await readExhibitAuthResult(input, node, exhibitId) };
  } catch {
    return {
      status: 'unknown',
      code: 'EXHIBIT_AUTH_OBSERVATION_FAILED',
      message: `版本设置已核验，当前授权查询未确认；请在 ${scope.env} 环境的 Console 核对展品 ${exhibitId}，不要重发修改。`,
    };
  } finally {
    // helper会固定自己的scope，这里还要保留整个版本用例最初的主体，异常路径也不吞换号。
    assertNodeAccount(input, scope.userId, scope.env);
  }
}

/** 描述实际读回开关的后续影响，不把本次精确换版承诺为永久固定版本。 */
function versionWarnings(
  exhibitId: string,
  autoUpdateStatus: number,
  authorization?: ExhibitVersionAuthorization,
): string[] {
  const warnings =
    autoUpdateStatus === 1
      ? [`自动更新已开启，后续仍可能自动升级；若要固定版本，请先显式关闭：exhibit version auto ${exhibitId} --off。`]
      : [];
  if (authorization?.status === 'checked' && !authorization.result.isAuth)
    warnings.push(
      `版本设置已核验，但当前展品未通过整体授权；请到 Console 核对展品 ${exhibitId} 的资源授权，不要重发版本修改。`,
    );
  return warnings;
}

/** Journal only stable identity and controlled state, not backend-derived configuration migration. */
export function exhibitVersionState(exhibit: ExhibitFact, action: ExhibitVersionAction) {
  if (
    exhibit.subjectType !== 1 ||
    (exhibit.autoUpdateStatus !== 0 && exhibit.autoUpdateStatus !== 1) ||
    semver.valid(exhibit.version) !== exhibit.version
  ) {
    throw new CliError('仅可管理身份、版本及自动更新状态完整的普通资源展品', 'EXHIBIT_VERSION_UNSUPPORTED');
  }
  exactId(exhibit.resourceId, 'EXHIBIT_VERSION_SOURCE_INVALID');
  return {
    presentableId: exhibit.presentableId,
    nodeId: exhibit.nodeId,
    presentableName: exhibit.presentableName,
    subjectType: exhibit.subjectType,
    resourceId: exhibit.resourceId,
    resourceTypeCode: exhibit.resourceTypeCode,
    autoUpdateStatus: exhibit.autoUpdateStatus,
    ...(action === 'version' ? { version: exhibit.version } : {}),
  };
}

/** 只切换精确已发版本；收尾后观察授权，后续查询失败不重签、不回滚已确认修改。 */
export async function setExhibitVersion(input: ExhibitInput & { exhibitId: string; version?: string }) {
  const scope = operationScope(input);
  let observed = await readExhibit(input);
  assertNodeAccount(input, scope.userId, scope.env);
  const before = exhibitVersionState(observed, 'version');
  const versions = await readExhibitSourceVersions({
    resourceId: observed.resourceId,
    read:
      input.apis?.resourceVersions ?? ((params) => FServiceAPI.Resource.getVersionListByResourceID(params as never)),
    invalidCode: 'EXHIBIT_VERSIONS_INVALID',
  });
  assertNodeAccount(input, scope.userId, scope.env);
  let version = input.version;
  const prompts = input.prompts ?? headlessPrompts;
  if (version === undefined && prompts.isInteractive()) {
    version = await prompts.selectQuestion(
      '选择展品展示版本（自动更新设置独立保留）',
      versions.map((value) => ({ name: value, value })),
      'stderr',
    );
  }
  if (version === undefined) throw new CliError('请提供 --version <精确已发行版本>', 'EXHIBIT_VERSION_REQUIRED');
  if (semver.valid(version) !== version || !versions.includes(version))
    throw new CliError('展示版本必须是来源的精确已发行版本', 'EXHIBIT_VERSION_INVALID');
  assertNodeAccount(input, scope.userId, scope.env);
  const read = async () => {
    assertNodeAccount(input, scope.userId, scope.env);
    observed = await readExhibit(input);
    assertNodeAccount(input, scope.userId, scope.env);
    return exhibitVersionState(observed, 'version');
  };
  const after = await runExhibitMutation(input, {
    exhibitId: observed.presentableId,
    node: observed.nodeId,
    action: 'version',
    before,
    expected: { ...before, version },
    body: { presentableId: observed.presentableId, version },
    read,
    send: input.apis?.setVersion ?? ((params) => FServiceAPI.Exhibit.presentablesVersion(params as never)),
    preview: {
      展品: observed.presentableId,
      原展示版本: observed.version,
      目标展示版本: version,
      自动更新: before.autoUpdateStatus === 1 ? '开启（本次请求不修改）' : '关闭（本次请求不修改）',
      提醒: versionWarnings(observed.presentableId, before.autoUpdateStatus),
      说明: '只提交展示版本；不重签或主动回写配置，后台配置迁移及自动升级时机不在本次确认中。',
    },
  });
  const authorization = await observeAuthorization(input, scope, observed.nodeId, observed.presentableId);
  return {
    exhibitId: observed.presentableId,
    version: after.version,
    autoUpdateStatus: after.autoUpdateStatus,
    reused: before.version === after.version,
    authorization,
    warnings: versionWarnings(observed.presentableId, after.autoUpdateStatus, authorization),
  };
}

/** 只修改自动更新开关，返回实际展示版本及后续独立授权观察，不保证后台升级时机。 */
export async function setExhibitAutoUpdate(input: ExhibitInput & { exhibitId: string; autoUpdateStatus: 0 | 1 }) {
  if (input.autoUpdateStatus !== 0 && input.autoUpdateStatus !== 1)
    throw new CliError('自动更新必须明确开启或关闭', 'EXHIBIT_AUTO_UPDATE_INVALID');
  const scope = operationScope(input);
  let observed = await readExhibit(input);
  assertNodeAccount(input, scope.userId, scope.env);
  const before = exhibitVersionState(observed, 'auto-update');
  const read = async () => {
    assertNodeAccount(input, scope.userId, scope.env);
    observed = await readExhibit(input);
    assertNodeAccount(input, scope.userId, scope.env);
    return exhibitVersionState(observed, 'auto-update');
  };
  const after = await runExhibitMutation(input, {
    exhibitId: observed.presentableId,
    node: observed.nodeId,
    action: 'auto-update',
    before,
    expected: { ...before, autoUpdateStatus: input.autoUpdateStatus },
    body: { presentableId: observed.presentableId, autoUpdateStatus: input.autoUpdateStatus },
    read,
    send: input.apis?.updatePresentable ?? ((params) => FServiceAPI.Exhibit.updatePresentable(params as never)),
    preview: {
      展品: observed.presentableId,
      当前展示版本: observed.version,
      原自动更新: before.autoUpdateStatus === 1 ? '开启' : '关闭',
      目标自动更新: input.autoUpdateStatus === 1 ? '开启' : '关闭',
      说明: '只修改开关，不承诺后台升级时机；读回会返回实际展示版本。',
    },
  });
  const authorization = await observeAuthorization(input, scope, observed.nodeId, observed.presentableId);
  return {
    exhibitId: observed.presentableId,
    version: observed.version,
    autoUpdateStatus: after.autoUpdateStatus,
    reused: before.autoUpdateStatus === after.autoUpdateStatus,
    authorization,
    warnings: versionWarnings(observed.presentableId, after.autoUpdateStatus, authorization),
  };
}

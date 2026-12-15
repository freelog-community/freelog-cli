/** 工作稿写用例的共同前置和写前复核；只查询平台，不创建版本或改变身份。 */
import { isDeepStrictEqual } from 'node:util';
import { CliError } from '../../../core/errors';
import { emptyDraft, readDraftSha256, readDraftSnapshot } from '../../../local/draft';
import type { VersionDraft } from '../../../local/types';
import { FServiceAPI } from '../../../platform/api';
import { unwrapData } from '../../../platform/unwrap';
import { requireAuth } from '../../account/requireAuth';
import { assertRemoteResourceWritable, resolveBoundIdentity } from './gates';

export type DraftEditApis = { info?: (params: Record<string, unknown>) => Promise<unknown> };

/** 调用方须已持有工程锁；commitCheck后不再await，直接由原用例写盘。 */
export async function beginDraftEdit(
  cwd: string,
  input: {
    file?: string;
    homeDir?: string;
    apis?: DraftEditApis;
    allowCreate?: boolean;
  } = {},
): Promise<{
  identity: ReturnType<typeof resolveBoundIdentity>;
  draft: VersionDraft;
  draftCreated: boolean;
  commitCheck: () => Promise<void>;
}> {
  const auth = requireAuth({ cwd, homeDir: input.homeDir });
  const identity = resolveBoundIdentity(cwd, input.file);
  const snapshot = readDraftSnapshot(cwd, identity.n);
  const infoApi = input.apis?.info ?? ((params) => FServiceAPI.Resource.info(params as never));

  const assertLocal = () => {
    const currentAuth = requireAuth({ cwd, homeDir: input.homeDir });
    if (currentAuth.userId !== auth.userId) {
      // i18n: cli.draft.account_changed
      throw new CliError('编辑期间账号已变化，请重试', 'DRAFT_ACCOUNT_CHANGED');
    }
    if (readDraftSha256(cwd, identity.n) !== snapshot?.sha256) {
      // i18n: cli.draft.changed
      throw new CliError('编辑期间工作稿已变化，未覆盖当前稿', 'DRAFT_CHANGED');
    }
    const current = resolveBoundIdentity(cwd, `file:${identity.n}.json`);
    if (!isDeepStrictEqual(current, identity)) {
      // i18n: cli.draft.identity_changed
      throw new CliError('编辑期间资源身份已变化，未覆盖工作稿', 'DRAFT_IDENTITY_CHANGED');
    }
    return currentAuth;
  };

  const check = async () => {
    assertLocal();
    const info = unwrapData(await infoApi({ resourceIdOrName: identity.resourceId, isLoadLatestVersionInfo: 1 }));
    // SDK、用户确认和属性解析均可能等待；最后一次await后重核固定基线，不能覆盖外部新稿。
    const currentAuth = assertLocal();
    assertRemoteResourceWritable({
      info,
      resourceId: identity.resourceId!,
      authUserId: currentAuth.userId,
      codes: { invalid: 'VERSION_INFO_INVALID' },
    });
    if (info.subjectType !== 1) {
      // i18n: cli.draft.single_resource_required
      throw new CliError('合集没有普通资源版本，请使用合集命令', 'VERSION_SUBJECT_INVALID');
    }
    if (typeof info.status !== 'number' || !Number.isSafeInteger(info.status)) {
      // i18n: cli.draft.resource_status_invalid
      throw new CliError('平台资源状态无效，无法确认可编辑', 'VERSION_INFO_INVALID');
    }
    if (info.latestVersion != null && typeof info.latestVersion !== 'string') {
      // i18n: cli.draft.latest_version_invalid
      throw new CliError('平台最新版本字段无效', 'VERSION_INFO_INVALID');
    }
    const latest = typeof info.latestVersion === 'string' && info.latestVersion.length > 0;
    if (!snapshot && latest) {
      // i18n: cli.draft.pull_required
      throw new CliError('请先 version draft pull，再编辑更新稿', 'DRAFT_PULL_REQUIRED');
    }
    if (snapshot?.draft.draftKind === 'initial' && latest) {
      // i18n: cli.draft.initial_outdated
      throw new CliError('首版稿已过期，请先 version draft pull', 'DRAFT_PULL_REQUIRED');
    }
    if (snapshot?.draft.draftKind === 'update' && !latest) {
      // i18n: cli.gates.update_no_latest
      throw new CliError('还没有发行版本，请先 create-version', 'GATE_USE_CREATE');
    }
    if (!snapshot && !input.allowCreate) {
      // i18n: cli.draft.missing
      throw new CliError('没有工作稿，请先准备或拉取版本', 'DRAFT_MISSING');
    }
  };

  await check();
  return { identity, draft: snapshot?.draft ?? emptyDraft(), draftCreated: snapshot === undefined, commitCheck: check };
}

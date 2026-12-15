/**
 * draft pull：把平台某一已发号回显成本地工作稿（整份覆盖，不混字段）。
 * fromVersion 记「底是哪一号」；已发号上的属性/依赖是冻住的，改树只能 pull → 改稿 → update-version。
 */

import { CliError } from '../../../core/errors';
import {
  assertSupportedResourceVersionAuthConfig,
  assertSupportedVersionAuthConfig,
  draftSummary,
  readDraft,
  writeDraft,
} from '../../../local/draft';
import { withProjectLock } from '../../../local/lock';
import type { VersionDraft } from '../../../local/types';
import { FServiceAPI } from '../../../platform/api';
import { unwrapData } from '../../../platform/unwrap';
import { requireAuth } from '../../account/requireAuth';
import { parseDependencyDeclarations } from '../../dependencies/declarations';
import { assertRemoteResourceWritable, evaluateGates, resolveBoundIdentity } from './gates';
import { restoreVersionInputAttrs } from './inputAttrs';

/** 核验完整依赖后投影版本；调用方提供已核实的源ID，并持有来源查询与覆盖工作稿的门禁。 */
export function versionDraftFromInfo(
  versionInfo: Record<string, unknown>,
  want: string,
  resourceId: string,
  _resource?: Record<string, unknown>,
): VersionDraft {
  return {
    fromVersion: want,
    fileSha1: versionInfo.fileSha1 ? String(versionInfo.fileSha1) : '',
    filename: versionInfo.filename ? String(versionInfo.filename) : undefined,
    description: versionInfo.description ? String(versionInfo.description) : undefined,
    customPropertyDescriptors: Array.isArray(versionInfo.customPropertyDescriptors)
      ? (versionInfo.customPropertyDescriptors as Record<string, unknown>[])
      : undefined,
    dependencies: parseDependencyDeclarations(versionInfo.dependencies, resourceId, {
      invalid: 'VERSION_INFO_INVALID',
    }),
    inputAttrs: restoreVersionInputAttrs(versionInfo),
    baseUpcastResources: [],
    authExcludedItems: [],
  };
}

export type DraftPullApis = {
  info?: (params: Record<string, unknown>) => Promise<unknown>;
  resourceVersionInfo1?: (params: Record<string, unknown>) => Promise<unknown>;
  getVersionListByResourceID?: (params: Record<string, unknown>) => Promise<unknown>;
};

/** pull 某号回显成稿：门禁 → 校验版本存在 → （有稿未 --yes 时只给摘要不覆盖）→ 整份覆盖写稿。 */
export async function draftPull(input: {
  cwd: string;
  file?: string;
  version?: string;
  yes?: boolean;
  /** 有旧稿且未 --yes 时，由公开命令层在来源版本已校验后确认覆盖。 */
  confirmOverwrite?: (summary: string, version: string) => Promise<boolean>;
  homeDir?: string;
  apis?: DraftPullApis;
}): Promise<string> {
  return withProjectLock(input.cwd, () => draftPullLocked(input), 'version-draft-pull');
}

/** 查询来源版本与覆盖工作稿不可被另一条写操作穿插。 */
async function draftPullLocked(input: {
  cwd: string;
  file?: string;
  version?: string;
  yes?: boolean;
  confirmOverwrite?: (summary: string, version: string) => Promise<boolean>;
  homeDir?: string;
  apis?: DraftPullApis;
}): Promise<string> {
  const auth = requireAuth({ cwd: input.cwd, homeDir: input.homeDir });
  const identity = resolveBoundIdentity(input.cwd, input.file);
  const infoApi = input.apis?.info ?? ((params) => FServiceAPI.Resource.info(params as never));
  const info = unwrapData(
    await infoApi({
      resourceIdOrName: identity.resourceId,
      isLoadLatestVersionInfo: 1,
    }),
  );
  assertRemoteResourceWritable({
    info,
    resourceId: identity.resourceId!,
    authUserId: auth.userId,
    codes: { invalid: 'VERSION_INFO_INVALID' },
  });
  if (info.subjectType !== 1) {
    throw new CliError('该资源不是普通资源，请使用对应的资源管理命令', 'VERSION_SUBJECT_INVALID');
  }
  const latestVersion = info.latestVersion ? String(info.latestVersion) : undefined;
  const existing = readDraft(input.cwd, identity.n);
  evaluateGates({ latestVersion, draft: existing }, 'draft-pull');
  assertSupportedResourceVersionAuthConfig(info);

  const want = input.version ?? latestVersion;
  if (!want) {
    // i18n: cli.draft.no_latest
    throw new CliError('还没有发行版本，请先 create-version', 'GATE_USE_CREATE');
  }

  const versionInfoApi =
    input.apis?.resourceVersionInfo1 ?? ((params) => FServiceAPI.Resource.resourceVersionInfo1(params as never));
  const versionInfo = unwrapData(
    await versionInfoApi({
      resourceId: identity.resourceId,
      version: want,
    }),
  );
  const pulledSha = versionInfo.fileSha1 ? String(versionInfo.fileSha1) : '';
  if (!pulledSha) {
    // 平台对不存在的号返回空对象；绝不能写一份没有文件的空稿（S11：没有这个版本，不写盘）
    // i18n: cli.draft.version_missing
    throw new CliError('没有这个版本', 'DRAFT_VERSION_MISSING');
  }
  if (versionInfo.resourceId !== identity.resourceId || versionInfo.version !== want) {
    throw new CliError('平台返回的回显版本身份与请求不一致，未覆盖工作稿', 'VERSION_INFO_INVALID');
  }
  assertSupportedVersionAuthConfig(versionInfo);
  // 在覆盖确认或其它等待前验证来源，坏依赖不能被默认值悄悄扩大或抹掉。
  const candidate = versionDraftFromInfo(versionInfo, want, identity.resourceId!, info);
  if (existing && !input.yes) {
    const summary = draftSummary(existing);
    if (!input.confirmOverwrite) {
      return existing.fromVersion === want ? `${summary}\n稿已来自 ${want}，未覆盖` : `${summary}\n未覆盖`;
    }
    if (!(await input.confirmOverwrite(summary, want))) {
      return '已取消';
    }
  }
  // Source lookup and an optional human confirmation can both wait; check before overwriting.
  const current = unwrapData(await infoApi({ resourceIdOrName: identity.resourceId, isLoadLatestVersionInfo: 1 }));
  const currentAuth = requireAuth({ cwd: input.cwd, homeDir: input.homeDir });
  assertRemoteResourceWritable({
    info: current,
    resourceId: identity.resourceId!,
    authUserId: currentAuth.userId,
    codes: { invalid: 'VERSION_INFO_INVALID' },
  });
  if (current.subjectType !== 1) {
    throw new CliError('该资源不是普通资源，请使用对应的资源管理命令', 'VERSION_SUBJECT_INVALID');
  }
  assertSupportedResourceVersionAuthConfig(current);
  writeDraft(input.cwd, identity.n, candidate);
  return existing ? `${draftSummary(existing)}\n已覆盖` : `已拉 ${want}`;
}

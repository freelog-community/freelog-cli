import type { InteractionOptions } from '../../../ports/interaction';
/**
 * 普通资源新版本用例：校验稿的来源版本 → 准备当前文件 → 以大于线上latest的新号提交。
 * 回显源由--reuse-version或latest决定；它不是待发布的新号，也不会修改已经发行的版本。
 * 无稿/确认reset时先在内存组装候选，交给file.ts验证产物后落盘，避免先毁掉有效旧稿。
 * 本模块持工程锁并编排；submit.ts负责最终POST及未知记录，恢复不应重新bump或重发。
 * 规则入口：engineering/产品设计/PHASE/单资源/更新版本/01-更新版本.md。
 */

import semver from 'semver';
import { CliError } from '../../../core/errors';
import {
  assertSupportedResourceVersionAuthConfig,
  assertSupportedVersionAuthConfig,
  draftSummary,
  readDraft,
} from '../../../local/draft';
import { withProjectLock } from '../../../local/lock';
import type { VersionDraft } from '../../../local/types';
import { FServiceAPI } from '../../../platform/api';
import { unwrapData } from '../../../platform/unwrap';
import { requireAuth } from '../../account/requireAuth';
import { getEnv } from '../../env';
import { resolveArtifactPath } from './artifact';
import { versionDraftFromInfo } from './draftPull';
import { capturePreparationState, confirmLocalPath, uploadAndAnalyze, type FileApis } from './file';
import { assertRemoteResourceWritable, evaluateGates, resolveBoundIdentity } from './gates';
import type { VersionReleaseResult } from './releaseResult';
import { submitVersion, type SubmitApis } from './submit';
import { assertUploadArtifactReady } from './zip';

export type UpdateVersionApis = SubmitApis &
  FileApis & {
    info?: (params: Record<string, unknown>) => Promise<unknown>;
    resourceVersionInfo1?: (params: Record<string, unknown>) => Promise<unknown>;
  };

/** 更新版本全流程：门禁 → 稿对底校验（不匹配拒/无稿先拉）→ 算新号（须 > latest，含提交前复查）→ 提交。 */
export async function runUpdateVersion(
  input: {
    cwd: string;
    file?: string;
    artifact?: string;
    storageObject?: string;
    version?: string;
    bump?: string;
    reuseVersion?: string;
    reset?: boolean;
    /** 公开命令层在完成 TTY/非 TTY 确认后提供；领域层不接受裸 reset 删除。 */
    confirmReset?: (summary: string) => Promise<boolean>;
    yes?: boolean;
    homeDir?: string;
    apis?: UpdateVersionApis;
  } & InteractionOptions,
): Promise<VersionReleaseResult> {
  return withProjectLock(input.cwd, () => runUpdateVersionLocked(input), 'update-version');
}

/** 整次拉稿、上传、复查、提交和删稿是一个本地临界区，禁止中途换稿。 */
async function runUpdateVersionLocked(
  input: {
    cwd: string;
    file?: string;
    artifact?: string;
    storageObject?: string;
    version?: string;
    bump?: string;
    reuseVersion?: string;
    reset?: boolean;
    confirmReset?: (summary: string) => Promise<boolean>;
    yes?: boolean;
    homeDir?: string;
    apis?: UpdateVersionApis;
  } & InteractionOptions,
): Promise<VersionReleaseResult> {
  if (input.artifact !== undefined && input.storageObject !== undefined)
    throw new CliError('--artifact 与 --storage-object 互斥', 'ARTIFACT_SOURCE_CONFLICT');
  const auth = requireAuth({ cwd: input.cwd, homeDir: input.homeDir });
  const identity = resolveBoundIdentity(input.cwd, input.file);
  const initialEnv = getEnv();
  const assertFilesUnchanged = capturePreparationState(input.cwd, identity);
  const assertPreparationUnchanged = () => {
    assertFilesUnchanged();
    if (getEnv() !== initialEnv || requireAuth(input).userId !== auth.userId)
      throw new CliError('文件准备期间账号或环境变化', 'SUBMIT_CONTEXT_CHANGED');
  };
  const infoApi = input.apis?.info ?? ((params) => FServiceAPI.Resource.info(params as never));
  const info = unwrapData(
    await infoApi({
      resourceIdOrName: identity.resourceId,
      isLoadLatestVersionInfo: 1,
    }),
  );
  assertPreparationUnchanged?.();
  const latestVersion = info.latestVersion ? String(info.latestVersion) : undefined;
  const existingDraft = readDraft(input.cwd, identity.n);
  const source = input.reuseVersion ?? latestVersion;
  // reset 会丢掉旧稿后按回显源重建，因此门禁仅先判断线上是否存在版本。
  evaluateGates(
    { latestVersion, draft: input.reset ? undefined : existingDraft, reuseVersion: input.reuseVersion },
    'update-version',
  );
  const artifact = resolveArtifactPath(input.cwd, identity, input.file, input.artifact);
  const native = Boolean(input.storageObject || (!artifact && identity.storageSource));
  // 不重置时，保持“先说明稿来源不匹配，再谈新号”的既有路由语义。
  if (!input.reset && input.yes && existingDraft?.fromVersion && source && existingDraft.fromVersion !== source) {
    throw new CliError(
      `稿来自 ${existingDraft.fromVersion}、底是 ${source}。请 version draft pull 或 --reuse-version`,
      'UPDATE_VERSION_MISMATCH',
    );
  }
  const next = resolveNextVersion(latestVersion!, input.version, input.bump);
  if (!semver.gt(next, latestVersion!)) {
    throw new CliError(`线上已经是 ${latestVersion}，不能发 ${next}`, 'UPDATE_VERSION_NOT_GREATER');
  }
  if (!input.yes) {
    throw new CliError('提交请加 --yes', 'UPDATE_VERSION_NEED_YES');
  }
  // reset 是有损操作；必须在确认前验证最终会上传的本地路径，不让缺文件清掉旧稿。
  if (input.reset && !native) {
    const localPath = confirmLocalPath(identity, artifact, input.yes, input.cwd);
    assertUploadArtifactReady(identity.typeCode, localPath, input.cwd);
  }
  // 先给出无需网络权限即可确定的版本/路径错误；任何确认、删稿、拉稿或上传之前再核验远端可写性。
  assertRemoteResourceWritable({ info, resourceId: identity.resourceId!, authUserId: auth.userId });
  assertSupportedResourceVersionAuthConfig(info);

  if (!input.reset && existingDraft && !existingDraft.fromVersion && input.reuseVersion === undefined) {
    throw new CliError('请先 version draft pull --yes', 'UPDATE_VERSION_FIRST_DRAFT');
  }
  if (input.reset && existingDraft && !input.confirmReset) {
    throw new CliError('请先确认丢弃工作稿', 'RESET_CONFIRMATION_REQUIRED');
  }
  // 旧稿可能已丢失平台授权配置；本地空数组不能证明线上也为空，须复查真正的来源版本。
  // 无稿时在下方从已校验远端构造候选，这里不提前写盘。
  if (existingDraft) {
    const versionInfoApi =
      input.apis?.resourceVersionInfo1 ?? ((params) => FServiceAPI.Resource.resourceVersionInfo1(params as never));
    const base = unwrapData(await versionInfoApi({ resourceId: identity.resourceId, version: source }));
    if (typeof base.fileSha1 !== 'string' || !base.fileSha1) {
      throw new CliError('没有这个版本', 'DRAFT_VERSION_MISSING');
    }
    if (base.resourceId !== identity.resourceId || base.version !== source) {
      throw new CliError('来源版本身份或文件信息无效，未更新工作稿', 'VERSION_INFO_INVALID');
    }
    assertSupportedVersionAuthConfig(base);
  }

  let draft = existingDraft;
  let candidateDraft: VersionDraft | undefined;
  if (input.reset && existingDraft) {
    if (!input.confirmReset) {
      throw new CliError('请先确认丢弃工作稿', 'RESET_CONFIRMATION_REQUIRED');
    }
    if (!(await input.confirmReset(draftSummary(existingDraft)))) {
      return { resourceId: identity.resourceId!, outcome: 'cancelled', version: null, draftRetained: true };
    }
    const confirmed = unwrapData(await infoApi({ resourceIdOrName: identity.resourceId, isLoadLatestVersionInfo: 1 }));
    assertRemoteResourceWritable({ info: confirmed, resourceId: identity.resourceId!, authUserId: auth.userId });
    assertSupportedResourceVersionAuthConfig(confirmed);
    assertPreparationUnchanged?.();
    draft = undefined;
  }

  if (!draft) {
    if (!native && info.subjectType !== 1)
      throw new CliError('该资源不是普通资源，请使用对应的资源管理命令', 'VERSION_SUBJECT_INVALID');
    const versionInfo = unwrapData(
      await (input.apis?.resourceVersionInfo1 ?? ((p) => FServiceAPI.Resource.resourceVersionInfo1(p as never)))({
        resourceId: identity.resourceId,
        version: source,
      }),
    );
    if (!native && !versionInfo.fileSha1) throw new CliError('没有这个版本', 'DRAFT_VERSION_MISSING');
    if (versionInfo.resourceId !== identity.resourceId || versionInfo.version !== source || !versionInfo.fileSha1)
      throw new CliError('线上底版本身份无效', 'VERSION_INFO_INVALID');
    assertSupportedVersionAuthConfig(versionInfo);
    // 文件与存储来源使用同一严格投影；缺范围不能扩成*，也不能先清稿/上传后才报坏DTO。
    candidateDraft = versionDraftFromInfo(
      native
        ? {
            ...versionInfo,
            filename: typeof versionInfo.filename === 'string' ? versionInfo.filename : undefined,
            description: typeof versionInfo.description === 'string' ? versionInfo.description : undefined,
            customPropertyDescriptors: Array.isArray(versionInfo.customPropertyDescriptors)
              ? versionInfo.customPropertyDescriptors
              : [],
          }
        : versionInfo,
      source!,
      identity.resourceId!,
      info,
    );
    if (!native) {
      // 自动取底也必须在上传前复查归属、主体和冻结，不能把先前读版本成功当作当前写权限。
      const current = unwrapData(await infoApi({ resourceIdOrName: identity.resourceId, isLoadLatestVersionInfo: 1 }));
      assertPreparationUnchanged();
      assertRemoteResourceWritable({
        info: current,
        resourceId: identity.resourceId!,
        authUserId: auth.userId,
        codes: { invalid: 'VERSION_INFO_INVALID' },
      });
      if (current.subjectType !== 1)
        throw new CliError('该资源不是普通资源，请使用对应的资源管理命令', 'VERSION_SUBJECT_INVALID');
      assertSupportedResourceVersionAuthConfig(current);
    }
  } else if (input.yes && draft.fromVersion && source && draft.fromVersion !== source) {
    // i18n: cli.update_version.mismatch
    throw new CliError(
      `稿来自 ${draft.fromVersion}、底是 ${source}。请 version draft pull 或 --reuse-version`,
      'UPDATE_VERSION_MISMATCH',
    );
  }

  // 按磁盘重新解析上传（S39/S42）：同文件秒传无开销，换文件/换路径则更新稿的 sha1 与 filename。
  // 本地文件不存在必须在这里失败——禁止续用sha1发新号；存储来源由独立身份复核代替本地检查。
  const preparedFile = await uploadAndAnalyze({
    cwd: input.cwd,
    identity,
    file: artifact,
    prompts: input.prompts,
    assertPreparationUnchanged,
    storageObject: input.storageObject,
    homeDir: input.homeDir,
    draftOverride: candidateDraft,
    yes: input.yes,
    apis: input.apis,
  });
  readDraft(input.cwd, identity.n);

  const preparedIdentity = resolveBoundIdentity(input.cwd, `file:${identity.n}.json`);

  const again = unwrapData(
    await infoApi({
      resourceIdOrName: identity.resourceId,
      isLoadLatestVersionInfo: 1,
    }),
  );
  // 上传分析可能耗时；提交前重新读取的资源信息也必须是同一资源、本人且未冻结。
  assertRemoteResourceWritable({ info: again, resourceId: identity.resourceId!, authUserId: auth.userId });
  assertSupportedResourceVersionAuthConfig(again);
  const currentLatest = String(again.latestVersion ?? latestVersion);
  if (!semver.gt(next, currentLatest)) {
    // i18n: cli.update_version.not_greater
    throw new CliError(`线上已经是 ${currentLatest}，不能发 ${next}`, 'UPDATE_VERSION_NOT_GREATER');
  }

  const submission = await submitVersion({
    preparation: preparedFile.preparation,
    cwd: input.cwd,
    identity: preparedIdentity,
    version: next,
    homeDir: input.homeDir,
    apis: input.apis,
  });
  return {
    resourceId: preparedIdentity.resourceId!,
    outcome: 'published',
    version: next,
    draftRetained: submission.draftRetained,
  };
}

function resolveNextVersion(latest: string, version?: string, bump?: string): string {
  if (version && bump) {
    // i18n: cli.version.flags_conflict
    throw new CliError('--version 与 --bump 不能一起用', 'VERSION_FLAGS_CONFLICT');
  }
  if (!version && !bump) {
    // i18n: cli.version.need_target
    throw new CliError('请指定 --version 或 --bump', 'VERSION_NEED_TARGET');
  }
  if (version) {
    if (!semver.valid(version)) {
      // i18n: cli.version.invalid
      throw new CliError('版本号无效', 'VERSION_INVALID');
    }
    return version;
  }
  if (bump === 'major' || bump === 'minor' || bump === 'patch') {
    return semver.inc(latest, bump) ?? latest;
  }
  // i18n: cli.version.bump_invalid
  throw new CliError('--bump 只能是 patch、minor 或 major', 'VERSION_BUMP_INVALID');
}

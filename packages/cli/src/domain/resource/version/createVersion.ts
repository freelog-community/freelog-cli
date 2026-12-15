import type { InteractionOptions } from '../../../ports/interaction';
/**
 * 普通资源首版用例：核本人且无已发版本 → 准备本地或存储文件 → 提交固定的 1.0.0。
 * --prepare 只完成备稿；真实提交也会重新准备文件，不因已有稿而跳过当前产物检查。
 * 本模块持有工程锁并编排；file.ts负责准备/落稿，submit.ts独占版本POST及提交结果分类。
 * 上传后的门禁失败可能已留下可继续编辑的稿；结果未知时按resource recover核验，不再发首版。
 * 规则入口：engineering/产品设计/PHASE/单资源/创建/02-Step2-发行版本.md。
 */

import { CliError } from '../../../core/errors';
import { assertSupportedResourceVersionAuthConfig, draftSummary, emptyDraft, readDraft } from '../../../local/draft';
import { withProjectLock } from '../../../local/lock';
import { FServiceAPI } from '../../../platform/api';
import { unwrapData } from '../../../platform/unwrap';
import { requireAuth } from '../../account/requireAuth';
import { getEnv } from '../../env';
import { resolveArtifactPath } from './artifact';
import { capturePreparationState, confirmLocalPath, uploadAndAnalyze, type FileApis } from './file';
import { assertRemoteResourceWritable, evaluateGates, resolveBoundIdentity } from './gates';
import type { VersionReleaseResult } from './releaseResult';
import { submitVersion, type SubmitApis } from './submit';
import { assertUploadArtifactReady } from './zip';

export type CreateVersionApis = SubmitApis &
  FileApis & {
    info?: (params: Record<string, unknown>) => Promise<unknown>;
  };

/** 持工程锁准备首版；--prepare到此留稿，提交分支再次核线上latest后委托submitVersion。 */
export async function runCreateVersion(
  input: {
    cwd: string;
    file?: string;
    artifact?: string;
    storageObject?: string;
    prepare?: boolean;
    reset?: boolean;
    /** 公开命令层在完成 TTY/非 TTY 确认后提供；领域层不接受裸 reset 删除。 */
    confirmReset?: (summary: string) => Promise<boolean>;
    yes?: boolean;
    homeDir?: string;
    apis?: CreateVersionApis;
  } & InteractionOptions,
): Promise<VersionReleaseResult> {
  return withProjectLock(input.cwd, () => runCreateVersionLocked(input), 'create-version');
}

/** 整次读稿、上传、复查、提交和删稿必须在同一个工作区临界区内。 */
async function runCreateVersionLocked(
  input: {
    cwd: string;
    file?: string;
    artifact?: string;
    storageObject?: string;
    prepare?: boolean;
    reset?: boolean;
    confirmReset?: (summary: string) => Promise<boolean>;
    yes?: boolean;
    homeDir?: string;
    apis?: CreateVersionApis;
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
  // reset 的目标是重建首版稿，因此门禁不应先因旧 update 稿阻断；但已有线上版本仍必须先失败。
  evaluateGates({ latestVersion, draft: input.reset ? undefined : existingDraft }, 'create-version');
  const artifact = resolveArtifactPath(input.cwd, identity, input.file, input.artifact);
  const native = Boolean(input.storageObject || (!artifact && identity.storageSource));
  if (!input.prepare && !input.yes) {
    throw new CliError('提交请加 --yes', 'CREATE_VERSION_NEED_YES');
  }
  // reset 是有损操作；必须在确认前验证最终会上传的本地路径，不让缺文件清掉旧稿。
  if (input.reset && !native) {
    const localPath = confirmLocalPath(identity, artifact, input.yes, input.cwd);
    assertUploadArtifactReady(identity.typeCode, localPath, input.cwd);
  }
  // 纯本地路由、版本与产物错误应先于网络权限报出；确认/删稿/上传之前仍必须核验 owner 与冻结。
  assertRemoteResourceWritable({ info, resourceId: identity.resourceId!, authUserId: auth.userId });
  assertSupportedResourceVersionAuthConfig(info);
  const initialDraft = input.reset ? emptyDraft() : undefined;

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
    if (confirmed.latestVersion) throw new CliError('资源已有发行版本，请使用 update-version', 'GATE_USE_UPDATE');
    assertPreparationUnchanged?.();
  }

  if (input.prepare) {
    await uploadAndAnalyze({
      cwd: input.cwd,
      identity,
      file: artifact,
      prompts: input.prompts,
      assertPreparationUnchanged,
      storageObject: input.storageObject,
      homeDir: input.homeDir,
      draftOverride: initialDraft,
      yes: input.yes,
      apis: input.apis,
    });
    return { resourceId: identity.resourceId!, outcome: 'prepared', version: null, draftRetained: true };
  }
  // 每一次真实提交都从当前磁盘重算 sha，绝不复用工作稿里的旧文件引用。
  const preparedFile = await uploadAndAnalyze({
    cwd: input.cwd,
    identity,
    file: artifact,
    prompts: input.prompts,
    assertPreparationUnchanged,
    storageObject: input.storageObject,
    homeDir: input.homeDir,
    draftOverride: initialDraft,
    yes: input.yes,
    apis: input.apis,
  });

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
  if (again.latestVersion) {
    // i18n: cli.gates.create_has_latest
    throw new CliError(
      `这个资源已经有发行版本。线上 latest 是 ${again.latestVersion}，请用 update-version。`,
      'GATE_USE_UPDATE',
    );
  }

  const submission = await submitVersion({
    preparation: preparedFile.preparation,
    cwd: input.cwd,
    identity: preparedIdentity,
    version: '1.0.0',
    homeDir: input.homeDir,
    apis: input.apis,
  });
  return {
    resourceId: preparedIdentity.resourceId!,
    outcome: 'published',
    version: '1.0.0',
    draftRetained: submission.draftRetained,
  };
}

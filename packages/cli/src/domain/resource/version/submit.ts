/**
 * 普通资源首版/新版本共用的最终提交边界，不负责合集publish或编辑平台版本描述。
 * submitVersion自身持工程锁，并接收file.ts生成的本次文件准备证明；本模块不替代文件准备。
 * buildVersionPayload只组装写DTO；submitVersion在全部异步校验后再次核身份/稿/latest，再登记并POST。
 * 保留已有依赖数据；非空授权配置仍受控拒绝，不执行依赖合同预检或配置选择消费。
 * 成功只清发送时未变稿，后来变稿保留并提示；失败留稿，未知结果留marker核验。
 * 人工排障先看.pending-operation.json及resource recover，不手工删除marker或重复提交同一版本。
 */

import semver from 'semver';
import { CliError } from '../../../core/errors';
import { platformFailureMessage } from '../../../core/platformError';
import {
  assertSupportedResourceVersionAuthConfig,
  assertSupportedVersionAuthConfig,
  draftFilePath,
  readDraftSha256,
  readDraftSnapshot,
} from '../../../local/draft';
import { readIdentity } from '../../../local/identity';
import { withProjectLock } from '../../../local/lock';
import {
  assertNoPendingOperation,
  createPendingVersionSubmit,
  markPendingVersionSubmitSending,
  pendingOperationFilePath,
} from '../../../local/pendingOperation';
import { commitLocalTransaction } from '../../../local/transaction';
import type { IdentityRecord, VersionDraft } from '../../../local/types';
import { ApiResponseError, classifyApiResponse, FServiceAPI } from '../../../platform/api';
import { unwrapData } from '../../../platform/unwrap';
import { requireAuth } from '../../account/requireAuth';
import { getEnv } from '../../env';
import {
  assertNoSystemAttributeConflict,
  assertSystemAttributeValue,
  loadAttributeNamespace,
  type SystemAttributeApis,
} from '../../resourceProperties/systemAttributes';
import type { TypeApis } from '../../resourceTypes/service';
import { assertFileRules, type FilePreparation } from './fileRules';
import { readFileUsage } from './fileUsage';
import { assertCustomPropertyDescriptors } from './form/customProperties';
import { assertDraftOptionsAllowed } from './form/option';
import { assertRemoteResourceWritable, evaluateGates } from './gates';
import { assertStorageSourceCurrent, type StorageSourceApis } from './storageSource';

export type SubmitApis = StorageSourceApis &
  TypeApis &
  SystemAttributeApis & {
    createVersion?: (params: Record<string, unknown>) => Promise<unknown>;
    info?: (params: Record<string, unknown>) => Promise<unknown>;
    resourceVersionInfo1?: (params: Record<string, unknown>) => Promise<unknown>;
  };
export type SubmitVersionResult = { draftRetained: boolean };

/** 组完整POST体；非空授权配置仍拒绝，不加入签约或支付字段。 */
export function buildVersionPayload(input: {
  resourceId: string;
  version: string;
  draft: VersionDraft;
  description?: string;
}): Record<string, unknown> {
  assertSupportedVersionAuthConfig(input.draft as unknown as Record<string, unknown>);
  return {
    resourceId: input.resourceId,
    version: input.version,
    fileSha1: input.draft.fileSha1,
    filename: input.draft.filename,
    description: input.description ?? input.draft.description ?? '',
    customPropertyDescriptors: input.draft.customPropertyDescriptors ?? [],
    dependencies: input.draft.dependencies ?? [],
    inputAttrs: input.draft.inputAttrs ?? [],
    baseUpcastResources: input.draft.baseUpcastResources ?? [],
    authExcludedItems: input.draft.authExcludedItems ?? [],
  };
}

/** 提交版本：快照校验→武装→POST；只清本次未变稿，返回留稿事实供编排提示。 */
export async function submitVersion(input: {
  preparation?: FilePreparation;
  cwd: string;
  identity: IdentityRecord;
  version: string;
  homeDir?: string;
  apis?: SubmitApis;
}): Promise<SubmitVersionResult> {
  return withProjectLock(input.cwd, () => submitVersionLocked(input), 'submit-version');
}

async function submitVersionLocked(input: {
  preparation?: FilePreparation;
  cwd: string;
  identity: IdentityRecord;
  version: string;
  homeDir?: string;
  apis?: SubmitApis;
}): Promise<SubmitVersionResult> {
  if (!input.identity.resourceId) {
    // i18n: cli.submit.no_resource
    throw new CliError('请先 create 或 bind', 'SUBMIT_NO_RESOURCE');
  }
  const snapshot = readDraftSnapshot(input.cwd, input.identity.n);
  const draft = snapshot?.draft;
  if (!snapshot || !draft?.fileSha1) {
    // i18n: cli.submit.no_file
    throw new CliError('缺少文件', 'SUBMIT_FILE');
  }
  assertSelectedIdentity(input.cwd, input.identity, draft);
  if ((draft.orphanedInputAttrs ?? []).length > 0) {
    throw new CliError('字段定义变化待处理，请先人工复核附加属性', 'SUBMIT_ORPHANED_INPUT_ATTRS');
  }
  const initialEnv = getEnv();
  const initialAuth = requireAuth({ cwd: input.cwd, homeDir: input.homeDir });
  let typeInfo: Promise<unknown> | undefined;
  const apis: SubmitApis = {
    ...input.apis,
    getByCode: (params) =>
      (typeInfo ??= Promise.resolve().then(() =>
        input.apis?.getByCode ? input.apis.getByCode(params) : FServiceAPI.Resource.getResourceTypeInfoByCode(params),
      )),
  };
  await assertDraftOptionsAllowed({
    cwd: input.cwd,
    typeCode: input.identity.typeCode,
    customPropertyDescriptors: draft.customPropertyDescriptors,
    homeDir: input.homeDir,
    apis,
  });
  assertCustomPropertyDescriptors(draft.customPropertyDescriptors ?? []);
  // 手工编辑 JSON 不能绕过表单。始终以当前平台定义检查，不信旧缓存格式。
  if ((draft.inputAttrs ?? []).length || (draft.customPropertyDescriptors ?? []).length) {
    const system = await loadAttributeNamespace({
      typeCode: input.identity.typeCode,
      metadataSource: 'type',
      apis,
      includeDefinitions: (draft.inputAttrs ?? []).length > 0,
    });
    for (const item of draft.customPropertyDescriptors ?? []) {
      assertNoSystemAttributeConflict(system, { key: String(item.key ?? ''), name: String(item.name ?? '') });
    }
    const seen = new Set<string>();
    for (const item of draft.inputAttrs ?? []) {
      const definition = system.find((field) => field.key === item.key);
      if (!definition || typeof item.value !== 'string' || seen.has(String(item.key))) {
        throw new CliError(`系统附加属性 ${String(item.key)} 无效；请 version attr list 后复核`, 'ATTR_SYSTEM_VALUE');
      }
      assertSystemAttributeValue(definition, item.value);
      seen.add(String(item.key));
    }
  }
  assertDraftDependenciesValid(draft);
  const payload = buildVersionPayload({
    resourceId: input.identity.resourceId,
    version: input.version,
    draft,
  });
  const createVersion = input.apis?.createVersion ?? ((params) => FServiceAPI.Resource.createVersion(params as never));
  const preparation = input.preparation;
  if (
    !preparation ||
    !Array.isArray(preparation.confirmedResourceIds) ||
    preparation.confirmedResourceIds.some((id) => typeof id !== 'string' || !id || id.trim() !== id) ||
    preparation.sha1 !== draft.fileSha1 ||
    preparation.resourceId !== input.identity.resourceId ||
    preparation.typeCode !== input.identity.typeCode ||
    preparation.env !== initialEnv ||
    preparation.userId !== initialAuth.userId ||
    preparation.source !== (input.identity.storageSource ? 'storage' : 'local')
  )
    throw new CliError('缺少本次文件准备证明，请重新执行发行准备', 'SUBMIT_FILE_PREPARATION_REQUIRED');
  // 文件规则可能在准备后变化，必须新查类型；不能复用前面的表单校验Promise充当这次复核。
  await assertFileRules({
    typeCode: input.identity.typeCode,
    source: preparation.source,
    bytes: preparation.bytes,
    apis: input.apis,
  });
  const currentUsage = await readFileUsage({
    sha1: draft.fileSha1,
    userId: initialAuth.userId,
    resourceId: input.identity.resourceId,
    query: input.apis?.getResourceBySha1,
  });
  if (currentUsage.some((id) => !preparation.confirmedResourceIds.includes(id)))
    throw new CliError('准备后出现新的本人文件占用，请重新准备并确认', 'FILE_USAGE_CHANGED');
  // 上面的表单、类型及文件规则检查会等待网络；只有全部结束后才能做最后一轮提交门禁。
  // 最后的资源读取返回后，到登记精确请求和POST之间不再插入异步校验，缩短过期观察窗口。
  const infoApi = input.apis?.info ?? ((params) => FServiceAPI.Resource.info(params as never));
  if (input.identity.storageSource) {
    if (draft.fileSha1 !== input.identity.storageSource.sha1)
      throw new CliError('工作稿文件与已选存储来源不一致', 'STORAGE_SOURCE_DRAFT_MISMATCH');
    await assertStorageSourceCurrent(input, input.identity.storageSource);
  }
  const current = unwrapData(
    await infoApi({ resourceIdOrName: input.identity.resourceId, isLoadLatestVersionInfo: 1 }),
  );
  let sameActor = false;
  try {
    sameActor =
      getEnv() === initialEnv && requireAuth({ cwd: input.cwd, homeDir: input.homeDir }).userId === initialAuth.userId;
  } catch {
    /* 凭据消失或变化也是上下文变化，不能把读取失败当作可继续提交。 */
  }
  if (!sameActor) throw new CliError('账号或环境在校验期间变化，未提交版本', 'SUBMIT_CONTEXT_CHANGED');
  assertRemoteResourceWritable({
    info: current,
    resourceId: input.identity.resourceId,
    authUserId: initialAuth.userId,
  });
  assertSupportedResourceVersionAuthConfig(current);
  // 这是全部异步预检后的最终远端观察；编排入口早先检查过新号，不代表此时仍可提交。
  const latest = current.latestVersion;
  if (
    (latest !== undefined && latest !== null && typeof latest !== 'string') ||
    (typeof latest === 'string' && latest !== '' && !semver.valid(latest)) ||
    (draft.draftKind === 'update' && !latest)
  ) {
    throw new CliError('平台最新版本信息无效，未提交版本；工作稿已保留', 'VERSION_INFO_INVALID');
  }
  if (draft.draftKind === 'initial') {
    evaluateGates({ latestVersion: typeof latest === 'string' ? latest : undefined }, 'create-version');
  } else if (typeof latest === 'string' && (!semver.valid(input.version) || !semver.gt(input.version, latest))) {
    throw new CliError(`线上已经是 ${latest}，不能发 ${input.version}`, 'UPDATE_VERSION_NOT_GREATER');
  }
  assertNoPendingOperation(input.cwd);
  if (readDraftSha256(input.cwd, input.identity.n) !== snapshot.sha256) {
    throw new CliError('工作稿在提交校验期间已变化，未提交版本；请检查当前稿后重新提交', 'SUBMIT_DRAFT_CHANGED');
  }
  assertSelectedIdentity(input.cwd, input.identity, draft);
  const prepared = createPendingVersionSubmit({
    cwd: input.cwd,
    resourceN: input.identity.n,
    resourceId: input.identity.resourceId,
    env: getEnv(),
    version: input.version,
    fileSha1: draft.fileSha1,
    draftSha256: snapshot.sha256,
  });
  // 先持久化sending再发送；此后即使超时或进程退出，也不能用“没有成功输出”推断远端未执行。
  const marker = markPendingVersionSubmitSending(input.cwd, prepared.sha256);
  try {
    const ack = await createVersion(payload);
    const acknowledgement = classifyApiResponse(ack);
    if (acknowledgement.kind === 'invalid') {
      throw new Error('Invalid version acknowledgement');
    }
    if (acknowledgement.kind === 'rejected')
      throw new ApiResponseError('Version rejected', ack, acknowledgement.errCode);
  } catch (error) {
    if (!isDefinitivePlatformRejection(error)) {
      const reason = platformFailureMessage(error, '');
      throw new CliError(
        `版本提交请求结果未知；${reason ? `平台返回：${reason}；` : ''}请运行 resource recover 核验，切勿重复提交或重新 bump`,
        'SUBMIT_RESULT_UNKNOWN',
      );
    }
    commitLocalTransaction(input.cwd, [
      { path: pendingOperationFilePath(input.cwd), content: null, expectedBeforeSha256: marker.sha256 },
    ]);
    // i18n: cli.submit.failed
    throw new CliError(`提交失败：${platformFailureMessage(error, '平台拒绝本次版本提交')}`, 'SUBMIT_FAILED');
  }
  assertSelectedIdentity(input.cwd, input.identity, draft);
  const currentSha256 = readDraftSha256(input.cwd, input.identity.n);
  const draftRetained = currentSha256 !== undefined && currentSha256 !== snapshot.sha256;
  commitLocalTransaction(input.cwd, [
    ...(currentSha256 === snapshot.sha256
      ? [{ path: draftFilePath(input.cwd, input.identity.n), content: null, expectedBeforeSha256: snapshot.sha256 }]
      : []),
    { path: pendingOperationFilePath(input.cwd), content: null, expectedBeforeSha256: marker.sha256 },
  ]);
  return { draftRetained };
}

/** 磁盘身份与稿即使自洽，也不能替代本次编排已经选中的不可变主体。 */
function assertSelectedIdentity(cwd: string, selected: IdentityRecord, draft: VersionDraft): void {
  const current = readIdentity(cwd, selected.n);
  if (
    JSON.stringify(current.storageSource) !== JSON.stringify(selected.storageSource) ||
    draft.resourceId !== selected.resourceId ||
    draft.resourceTypeCode !== selected.typeCode ||
    current.resourceId !== selected.resourceId ||
    current.typeCode !== selected.typeCode ||
    (current.env ?? 'prod') !== (selected.env ?? 'prod')
  ) {
    throw new CliError(
      '工作稿或本地身份与本次选中主体不一致；如请求已发出请 resource recover 核对，勿重发',
      'DRAFT_IDENTITY_MISMATCH',
    );
  }
}

function assertDraftDependenciesValid(draft: VersionDraft): void {
  for (const item of draft.dependencies ?? []) {
    const resourceId = typeof item.resourceId === 'string' ? item.resourceId.trim() : '';
    if (!resourceId) {
      throw new CliError('工作稿依赖缺少有效 resourceId，未提交版本', 'SUBMIT_DEP_INVALID');
    }
  }
}

/** 只信SDK确认的业务拒绝；传输诊断不能证明POST未生效。 */
function isDefinitivePlatformRejection(error: unknown): boolean {
  return error instanceof ApiResponseError && error.rejection !== undefined;
}

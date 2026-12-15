/** 已发号说明独立修改：不改文件、版本结构或本地稿；一次提交后精确读回。 */
import { isDeepStrictEqual } from 'node:util';
import semver from 'semver';
import { CliError } from '../../../core/errors';
import { headlessPrompts } from '../../../core/headlessInteraction';
import type { PromptPort } from '../../../ports/interaction';
import { FServiceAPI } from '../../../platform/api';
import { unwrapData } from '../../../platform/unwrap';
import { requireAuth } from '../../account/requireAuth';
import { assertRemoteResourceWritable, resolveBoundIdentity } from './gates';
import { readPublishedVersionList, selectPublishedVersion } from './publishedVersions';
import { readResourceInfo, resourceWriteContext } from '../readInfo';
import { readPlatformResult } from '../../../platform/readRequest';
import { platformFailureMessage, platformRejectionDescription, safePlatformMessage } from '../../../core/platformError';
import { ApiResponseError, classifyApiResponse } from '../../../platform/api';

export type DescriptionApis = {
  info?: (params: Record<string, unknown>) => Promise<unknown>;
  getVersionListByResourceID?: (params: Record<string, unknown>) => Promise<unknown>;
  resourceVersionInfo1?: (params: Record<string, unknown>) => Promise<unknown>;
  updateResourceVersionInfo?: (params: Record<string, unknown>) => Promise<unknown>;
};
export type DescriptionResult = { version: string; description: string; changed: boolean };
const unknownResult = (cause?: unknown) => {
  const reason =
    cause instanceof CliError && cause.code !== 'DESCRIPTION_RESULT_UNKNOWN'
      ? safePlatformMessage(cause.message)
      : platformFailureMessage(cause, '');
  return new CliError(
    `版本说明结果尚未确认；${reason ? `原因：${reason}；` : ''}请先查询该版本，不要重复提交。`,
    'DESCRIPTION_RESULT_UNKNOWN',
  );
};
const cancelled = () => new CliError('已取消修改版本说明', 'DESCRIPTION_CANCELLED');

/** 核对已发版本的业务字段，不将服务器更新时间等元数据误认成内容修改。 */
function immutableFields(value: Record<string, unknown>): unknown[] {
  return [
    'fileSha1',
    'filename',
    'resourceTypeCode',
    'systemPropertyDescriptors',
    'customPropertyDescriptors',
    'dependencies',
    'versionProperty',
    'inputAttrs',
  ].map((key) => value[key]);
}

/** 选择已发版本并确认说明，仅在一次提交及精确读回成功后返回 changed=true。 */
export async function updateOnlineDescription(input: {
  cwd: string;
  prompts?: PromptPort;
  file?: string;
  version?: string;
  description?: string;
  yes?: boolean;
  json?: boolean;
  homeDir?: string;
  apis?: DescriptionApis;
}): Promise<DescriptionResult> {
  const interactive = (input.prompts ?? headlessPrompts).isInteractive() && !input.yes;
  if (input.description === undefined && !interactive) {
    throw new CliError('请提供 --description；显式空串表示清空', 'DESCRIPTION_REQUIRED');
  }
  if (input.version !== undefined && !semver.valid(input.version)) {
    throw new CliError('版本号无效', 'DESCRIPTION_VERSION_INVALID');
  }
  const auth = requireAuth({ cwd: input.cwd, homeDir: input.homeDir });
  const identity = resolveBoundIdentity(input.cwd, input.file);
  const resourceId = identity.resourceId!;
  const assertContext = resourceWriteContext(input, identity, auth.userId);
  const output = input.json ? ('stderr' as const) : undefined;
  const infoApi = input.apis?.info ?? ((params) => FServiceAPI.Resource.info(params as never));
  const listApi =
    input.apis?.getVersionListByResourceID ??
    ((params) => FServiceAPI.Resource.getVersionListByResourceID(params as never));
  const detailApi =
    input.apis?.resourceVersionInfo1 ?? ((params) => FServiceAPI.Resource.resourceVersionInfo1(params as never));
  const updateApi =
    input.apis?.updateResourceVersionInfo ??
    ((params) => FServiceAPI.Resource.updateResourceVersionInfo(params as never));
  const writableInfo = async () => {
    assertContext();
    const info = await readResourceInfo(infoApi, resourceId, { isLoadLatestVersionInfo: 1 });
    assertContext();
    assertRemoteResourceWritable({ info, resourceId, authUserId: auth.userId });
    if (info.subjectType === 4)
      throw new CliError('合集没有普通资源版本，请使用合集命令', 'DESCRIPTION_SUBJECT_INVALID');
    return info;
  };
  const info = await writableInfo();
  if (typeof info.latestVersion !== 'string' || !info.latestVersion) {
    throw new CliError('还没有发行版本，请先 create-version', 'DESCRIPTION_NO_VERSION');
  }
  const response = await readPlatformResult(listApi, { resourceId });
  const versions = readPublishedVersionList(response, info.latestVersion, {
    invalid: () => new CliError('版本列表无效', 'DESCRIPTION_VERSION_LIST_INVALID'),
    empty: () => new CliError('还没有发行版本，请先 create-version', 'DESCRIPTION_NO_VERSION'),
    inconsistent: () => new CliError('版本列表与最新版本不一致', 'DESCRIPTION_VERSION_LIST_INVALID'),
  });
  const version = await selectPublishedVersion({
    versions,
    latestVersion: info.latestVersion,
    version: input.version,
    interactive,
    output,
    prompts: input.prompts,
    cancelled,
    missing: () => new CliError('没有这个已发行版本', 'DESCRIPTION_VERSION_MISSING'),
  });
  const target = { resourceId, version };
  const readVersion = async () => {
    const detail = unwrapData(
      await readPlatformResult(detailApi, target, {
        code: 'DESCRIPTION_VERSION_MISSING',
        message: '没有这个已发行版本',
      }),
    );
    if (detail.resourceId !== resourceId || detail.version !== version || typeof detail.description !== 'string') {
      throw new CliError('平台版本信息与请求不一致', 'DESCRIPTION_VERSION_INVALID');
    }
    return detail;
  };
  const before = await readVersion();
  const current = before.description as string;
  let description = input.description;
  if (description === undefined) {
    try {
      description = await (input.prompts ?? headlessPrompts).askInput(
        `版本描述（当前：${current || '无描述'}；回车不改，清空请使用 --description 空串）`,
        output,
      );
    } catch {
      throw cancelled();
    }
    if (description === '') return { version, description: current, changed: false };
  }
  if (description === current) return { version, description, changed: false };
  if (interactive) {
    let confirmed: boolean;
    try {
      confirmed = await (input.prompts ?? headlessPrompts).confirmQuestion(
        `${version}\n${description || '（无描述）'}\n保存描述？`,
        true,
        output,
      );
    } catch {
      throw cancelled();
    }
    if (!confirmed) throw cancelled();
  }
  // 菜单停留期间可能冻结、换owner或被并发修改；写前再确认，避免覆盖新值。
  await writableInfo();
  const latest = await readVersion();
  assertContext();
  if (!isDeepStrictEqual(immutableFields(before), immutableFields(latest)) || latest.description !== current) {
    throw new CliError('版本信息已变化，请重新查询后修改', 'DESCRIPTION_VERIFY_FAILED');
  }
  try {
    const ack = await updateApi({ ...target, description });
    const rejection = new ApiResponseError('平台拒绝版本说明更新', ack);
    if (rejection.rejection) throw rejection;
    if (classifyApiResponse(ack).kind !== 'success') throw unknownResult();
    // 保留版本说明接口原有回执门槛；公共状态分类不能替代该接口的data证明。
    if (!Object.hasOwn(ack as object, 'data') || (ack as { data?: unknown }).data === undefined) throw unknownResult();
  } catch (error) {
    const rejection = platformRejectionDescription(error);
    if (rejection) throw new CliError(rejection.message, rejection.code);
    throw unknownResult(error);
  }
  let after: Record<string, unknown>;
  try {
    after = unwrapData(await detailApi(target));
  } catch (error) {
    throw unknownResult(error);
  }
  if (
    after.resourceId !== resourceId ||
    after.version !== version ||
    after.description !== description ||
    !isDeepStrictEqual(immutableFields(before), immutableFields(after))
  ) {
    throw new CliError('版本说明或其它已发字段读回不一致，请先核对，不要重复提交', 'DESCRIPTION_VERIFY_FAILED');
  }
  return { version, description, changed: true };
}

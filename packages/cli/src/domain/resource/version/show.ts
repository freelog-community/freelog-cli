/** version show 领域层：线上号详情 / 本地稿打印，只读。 */

import { CliError } from '../../../core/errors';
import { headlessPrompts } from '../../../core/headlessInteraction';
import type { PromptPort } from '../../../ports/interaction';
import { readDraft } from '../../../local/draft';
import { resolveIdentity } from '../../../local/resolve';
import { FServiceAPI } from '../../../platform/api';
import { requireAuth } from '../../account/requireAuth';
import { unwrapData } from '../../../platform/unwrap';
import { assertRemoteResourceWritable, resolveBoundIdentity } from './gates';
import { readPublishedVersionList, selectPublishedVersion } from './publishedVersions';
import { getTypeInfo, supportsOptionalConfig } from '../../resourceTypes/service';

export type ShowApis = {
  info?: (params: Record<string, unknown>) => Promise<unknown>;
  getVersionListByResourceID?: (params: Record<string, unknown>) => Promise<unknown>;
  resourceVersionInfo1?: (params: Record<string, unknown>) => Promise<unknown>;
  getResourceTypeInfoByCode?: (params: { code: string }) => Promise<unknown>;
};

/** 只读工作稿；机器模式完整返回原稿，人类模式说明来源及尚未处理的附加值。 */
export function showLocal(cwd: string, file?: string, options: { json?: boolean } = {}): string {
  const identity = resolveIdentity(cwd, file);
  const draft = readDraft(cwd, identity.n);
  if (!draft) {
    // i18n: cli.show.no_draft
    throw new CliError('没有本地版本工作稿', 'DRAFT_MISSING');
  }
  if (options.json) return JSON.stringify(draft, null, 2);
  const source = draft.fromVersion ? `从 ${draft.fromVersion} 回显` : '首版';
  const orphans = records(draft.orphanedInputAttrs);
  return [
    `这是本地未提交的版本工作稿（来源：${source}）。不是线上已发号。`,
    ...(orphans.length
      ? ['字段定义变化待处理，不能提交', ...orphans.map((item) => propertyLine(item, item.value))]
      : []),
    formatVersionFacts(draft, { local: true, optional: true }),
  ].join('\n');
}

/** 线上号详情：完整 JSON 不混提示；人类展示按类型能力呈现，最后提示本地未提交稿。 */
export async function showOnline(input: {
  cwd: string;
  prompts?: PromptPort;
  file?: string;
  version?: string;
  yes?: boolean;
  json?: boolean;
  homeDir?: string;
  apis?: ShowApis;
}): Promise<string> {
  const auth = requireAuth({ cwd: input.cwd, homeDir: input.homeDir });
  const local = resolveIdentity(input.cwd, input.file);
  if (!local.resourceId) {
    throw new CliError('请先 create 或 bind，再查看线上版本', 'SHOW_RESOURCE_REQUIRED');
  }
  const identity = resolveBoundIdentity(input.cwd, input.file);
  const draft = readDraft(input.cwd, identity.n);
  const infoApi = input.apis?.info ?? ((params) => FServiceAPI.Resource.info(params as never));
  const info = unwrapData(
    await infoApi({
      resourceIdOrName: identity.resourceId,
      isLoadLatestVersionInfo: 1,
    }),
  );
  // This management query has the same owner/frozen boundary as the Console
  // version page; a cached identity is not current remote authorization.
  assertRemoteResourceWritable({
    info,
    resourceId: identity.resourceId!,
    authUserId: auth.userId,
    codes: { invalid: 'VERSION_INFO_INVALID' },
  });
  if (info.subjectType !== 1) {
    throw new CliError('该资源不是普通资源，请使用对应的资源管理命令', 'VERSION_SUBJECT_INVALID');
  }
  if (typeof info.latestVersion !== 'string' || !info.latestVersion) {
    throw new CliError('线上还没有版本，请先 create-version', 'VERSION_NOT_FOUND');
  }
  const listApi =
    input.apis?.getVersionListByResourceID ??
    ((params) => FServiceAPI.Resource.getVersionListByResourceID(params as never));
  const versions = readPublishedVersionList(await listApi({ resourceId: identity.resourceId }), info.latestVersion, {
    invalid: () => new CliError('版本列表无效', 'VERSION_LIST_INVALID'),
    empty: () => new CliError('线上还没有版本，请先 create-version', 'VERSION_NOT_FOUND'),
    inconsistent: () => new CliError('版本列表与最新版本不一致', 'VERSION_LIST_INVALID'),
  });
  const version = await selectPublishedVersion({
    versions,
    latestVersion: info.latestVersion,
    version: input.version,
    prompts: input.prompts,
    interactive: (input.prompts ?? headlessPrompts).isInteractive() && !input.yes,
    output: input.json ? ('stderr' as const) : undefined,
    cancelled: () => new CliError('已取消查看版本', 'SHOW_CANCELLED'),
    missing: () => new CliError('没有这个版本', 'VERSION_NOT_FOUND'),
  });
  const versionInfoApi =
    input.apis?.resourceVersionInfo1 ?? ((params) => FServiceAPI.Resource.resourceVersionInfo1(params as never));
  const versionResponse = await versionInfoApi({
    resourceId: identity.resourceId,
    version,
  });
  const versionInfo = unwrapData(versionResponse);
  // 平台对不存在的版本可能返回成功信封但 data=null；绝不能把它打印成
  // `{ version }` 并以 0 退出，否则脚本会把不存在版本误判为已读回。
  if (Object.keys(versionInfo).length === 0) {
    throw new CliError(`找不到线上版本 ${version}`, 'VERSION_NOT_FOUND');
  }
  if (String(versionInfo.resourceId ?? '') !== identity.resourceId || String(versionInfo.version ?? '') !== version) {
    throw new CliError('平台返回的版本身份与请求不一致', 'VERSION_INFO_INVALID');
  }
  if (input.json) return JSON.stringify({ version, ...versionInfo }, null, 2);
  const type = await getTypeInfo(identity.typeCode, { getByCode: input.apis?.getResourceTypeInfoByCode });
  return [
    `版本：${version}`,
    formatVersionFacts(versionInfo, { local: false, optional: supportsOptionalConfig(type) }),
    ...(draft ? ['本地有未提交的版本工作稿，查看请 version show --local'] : []),
  ].join('\n');
}

/** Show DTO collections without mutating them or treating absent arrays as generated platform values. */
function records(value: unknown): Record<string, unknown>[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((item) => item === null || typeof item !== 'object' || Array.isArray(item))) {
    // i18n: cli.show.invalid_collection
    throw new CliError('版本属性或依赖列表格式无效，不能当作空列表展示', 'VERSION_INFO_INVALID');
  }
  return value as Record<string, unknown>[];
}

/** Escape control characters in data while keeping empty, zero and false visibly distinct. */
function displayValue(value: unknown, empty = '（空）'): string {
  if (value === undefined || value === null || value === '') return empty;
  if (typeof value === 'string') return JSON.stringify(value).slice(1, -1);
  return JSON.stringify(value) ?? empty;
}

/** Property rows retain the key even when the local additional value has no platform label. */
function propertyLine(item: Record<string, unknown>, value: unknown): string {
  const key = displayValue(item.key, '无键');
  const name = displayValue(item.name, key);
  const remark = item.remark ? `；说明：${displayValue(item.remark)}` : '';
  return `  ${name} (${key}) = ${displayValue(value)}${remark}`;
}

/** Same human sections for local and published data; raw platform values never come from local inference. */
function formatVersionFacts(info: Record<string, unknown>, options: { local: boolean; optional: boolean }): string {
  const properties = records(info.customPropertyDescriptors);
  const custom = properties.filter((item) => item.type === 'readonlyText');
  const system = records(info.systemPropertyDescriptors);
  const raw = options.local
    ? []
    : system.filter(
        (item) =>
          item.insertMode === 1 &&
          item.valueDisplay !== '' &&
          item.valueDisplay !== null &&
          item.valueDisplay !== undefined,
      );
  const additional = options.local ? records(info.inputAttrs) : system.filter((item) => item.insertMode === 2);
  const optional = options.optional
    ? properties.filter((item) => item.type === 'editableText' || item.type === 'select')
    : [];
  const dependencies = records(info.dependencies);
  return [
    `文件名：${displayValue(info.filename, '无文件名')}`,
    `sha1：${displayValue(info.fileSha1, '无 sha1')}`,
    ...(options.local ? [`历史解析 sha1（非发行门禁）：${displayValue(info.analyzedSha1, '无')}`] : []),
    '资源属性主要用于存储一些资源相关信息。已发行版本上的属性不能改；要改请 update-version。',
    ...(options.local
      ? ['系统只读属性由平台解析；提交仅校验当前类型字段定义，不等待解析完成']
      : ['系统 raw：', ...raw.map((item) => propertyLine(item, item.valueDisplay))]),
    '系统附加属性：',
    ...additional.map((item) => propertyLine(item, options.local ? item.value : item.valueDisplay)),
    '自定义属性：',
    ...custom.map((item) => propertyLine(item, item.defaultValue)),
    ...(raw.length + additional.length + custom.length === 0 ? ['没有基础属性'] : []),
    '可选配置：',
    ...(optional.length
      ? [
          '可选配置是作品在节点展示/运行时，允许节点管理者更改的设置。已发行版本上不能改；要改请 update-version。',
          ...optional.map(
            (item) =>
              `${propertyLine(item, item.defaultValue)}；${item.type === 'select' ? `下拉；选项：${displayValue(item.candidateItems)}` : '文本'}`,
          ),
        ]
      : ['没有可选配置']),
    '版本描述：',
    displayValue(info.description, '无描述'),
    '依赖：',
    ...(dependencies.length
      ? dependencies.map((item) => {
          const name = item.resourceName ?? item.name ?? item.resourceId;
          return `  ${displayValue(name, '无资源标识')} ${displayValue(item.versionRange, '无版本范围')}`;
        })
      : ['没有依赖']),
  ].join('\n');
}

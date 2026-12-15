/**
 * create 建壳：查重（别人的名 → CREATE_NAME_TAKEN；自己的壳 → 指路 bind/update-version）
 * → 平台建资源 → 写 N.json。只建壳，不上传文件；产物路径只作默认记录。
 */

import { CliError } from '../../core/errors';
import { normalizePlatformName } from '../../core/platformName';
import { headlessPrompts, silentReporter } from '../../core/headlessInteraction';
import type { InteractionOptions } from '../../ports/interaction';
import path from 'node:path';
import { createIdentity, updateIdentity } from '../../local/identity';
import { assertResourceSelectorValue, resolveIdentity, validateLocalState } from '../../local/resolve';
import { loadStorageSource, assertStorageSourceCurrent, type StorageSourceApis } from './version/storageSource';
import type { StorageSource } from '../../local/types';
import type { IdentityRecord } from '../../local/types';
import { requireAuth } from '../account/requireAuth';
import { getEnv, type FreelogEnv } from '../env';
import { ApiResponseError, FServiceAPI, classifyApiResponse } from '../../platform/api';
import { platformFailureMessage, platformRejectionDescription } from '../../core/platformError';
import { assertSuccessfulResponse } from '../../platform/unwrap';
import { object } from '../../platform/response';
import { getTypeHierarchy, getTypeInfo, type TypeApis } from '../resourceTypes/service';
import { withProjectLock } from '../../local/lock';
import { normalizeArtifactPath } from '../../local/projectPath';
import { assertArtifactAnchor } from './version/zip';
import { throwPlatformReadError } from '../../platform/readRequest';

export type ResourceApis = StorageSourceApis & {
  create?: (params: Record<string, unknown>) => Promise<unknown>;
  info?: (params: Record<string, unknown>) => Promise<unknown>;
};

function validResourceId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value === value.trim() &&
    /^[a-z\d_-]+$/iu.test(value) &&
    !/^(?:undefined|null)$/iu.test(value)
  );
}

async function lookupResource(
  infoApi: (params: Record<string, unknown>) => Promise<unknown>,
  params: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  const code = 'CREATE_LOOKUP_FAILED';
  const message = '无法确认该资源标识是否可用，未提交创建';
  try {
    const response = await infoApi(params);
    assertSuccessfulResponse(response, code, message);
    const data = (response as Record<string, unknown>).data;
    if (data === null || (object(data) && validResourceId(data.resourceId))) return data;
    throw new CliError(message, code);
  } catch (error) {
    const rejection = platformRejectionDescription(error);
    if (rejection?.code === 'PLATFORM_REQUEST_REJECTED') {
      // 此处仅执行查重 GET。SDK 抛出的业务拒绝与原样失败信封使用同一个领域错误。
      throw new CliError(platformFailureMessage(error, message), code);
    }
    throwPlatformReadError(error, { code, message });
  }
}

/** Apply shared platform character rules; length and trimming belong to the creation flow. */
export function normalizeResourceName(raw: string): string {
  return normalizePlatformName(raw);
}

function assertNameLength(raw: string): void {
  if (raw.length > 60) {
    // i18n: cli.create.name_too_long
    throw new CliError('资源授权标识不超过60个字符', 'CREATE_NAME_TOO_LONG');
  }
}

function resolveTypeCode(inputType: string | undefined, target: IdentityRecord | undefined): string {
  const typeCode = inputType ?? target?.typeCode;
  if (!typeCode) {
    // i18n: cli.create.type_required
    throw new CliError('请选择资源类型', 'CREATE_TYPE_REQUIRED');
  }
  return typeCode;
}

function validateCreateFlags(input: { title?: string; name?: string; yes?: boolean }): { title: string; name: string } {
  if (input.yes && (!input.title || !input.name)) {
    // i18n: cli.create.yes_requires_flags
    throw new CliError('--yes 必须同时提供 --title / --name', 'CREATE_YES_FLAGS');
  }

  const title = input.title?.trim();
  // --name只接受短段；规范化会替换斜杠，因此先拒绝全名输入。
  if (input.name?.includes('/')) {
    throw new CliError('授权标识只传短段，不要带 username/', 'CREATE_NAME_SLASH');
  }
  const name = normalizeResourceName(input.name?.trim() ?? '');

  if (!title) {
    // i18n: cli.create.title_required
    throw new CliError('请输入资源标题', 'CREATE_TITLE_REQUIRED');
  }
  if (title.length > 100) {
    // i18n: cli.create.title_too_long
    throw new CliError('不超过100个字符', 'CREATE_TITLE_TOO_LONG');
  }
  if (!name) {
    // i18n: cli.create.name_required
    throw new CliError('请提供 --name', 'CREATE_NAME_REQUIRED');
  }
  return { title, name };
}

function resolveTargetIdentity(input: {
  cwd: string;
  selector?: string;
  artifact?: string;
  identities: readonly IdentityRecord[];
}): IdentityRecord | undefined {
  if (input.selector !== undefined) return resolveIdentity(input.cwd, input.selector);
  const unbound = input.identities.filter((identity) => !identity.resourceId);
  if (input.artifact !== undefined) {
    return unbound.find((identity) => identity.filePath === input.artifact);
  }
  if (unbound.length === 1) return unbound[0];
  if (unbound.length > 1)
    throw new CliError('当前工程有多份未绑定资源状态；请使用 --resource 指定资源', 'IDENTITY_RESOURCE_REQUIRED');
  return undefined;
}

async function assertOwnShellAvailable(input: {
  authLoginName: string;
  authUserId: number;
  name: string;
  target?: IdentityRecord;
  infoApi?: (params: Record<string, unknown>) => Promise<unknown>;
}): Promise<void> {
  const infoApi = input.infoApi ?? ((params) => FServiceAPI.Resource.info(params as never));
  const existing = await lookupResource(infoApi, {
    resourceIdOrName: `${input.authLoginName}/${input.name}`,
    isLoadLatestVersionInfo: 1,
  });

  if (existing === null) return;
  const ownerId = existing.userId ?? existing.ownerId ?? existing.creatorId;
  if (ownerId !== input.authUserId) {
    // i18n: naming_convention_resource_name
    throw new CliError(`资源授权标识 ${input.name} 已被使用，请重新输入。`, 'CREATE_NAME_TAKEN');
  }
  // i18n: cli.create.own_shell
  throw new CliError(
    existing.latestVersion ? '这个标识已经有发行版本。' : '这个标识已经创建过授权条目，还没有发行版本。',
    'CREATE_OWN_SHELL',
  );
}

/** Only a trusted business acknowledgement can distinguish rejection and confirmed creation after a POST. */
async function submitResourceCreation(
  params: { name: string; resourceTitle: string; resourceTypeCode: string },
  resourceName: string,
  userId: number,
  create?: ResourceApis['create'],
): Promise<string> {
  const unknownResult = (error?: unknown) => {
    const reason = platformFailureMessage(error, '');
    return new CliError(
      `无法确认资源 ${resourceName} 是否已创建。${reason ? `平台返回：${reason}。` : ''}请先用 resource show ${resourceName} 核实，确认后用 bind 接入，请勿重复创建。`,
      'CREATE_RESULT_UNKNOWN',
    );
  };
  let response: unknown;
  try {
    response = await (create ?? FServiceAPI.Resource.create)(params);
    if (classifyApiResponse(response).kind === 'rejected') throw new ApiResponseError('平台拒绝创建资源', response);
  } catch (error) {
    const rejection = platformRejectionDescription(error);
    if (rejection)
      throw new CliError(
        rejection.message,
        rejection.code === 'PLATFORM_UNAUTHORIZED' ? rejection.code : 'CREATE_REJECTED',
      );
    throw unknownResult(error);
  }
  if (classifyApiResponse(response).kind !== 'success' || !object(response) || !Object.hasOwn(response, 'data'))
    throw unknownResult();
  const data = response.data;
  if (
    !object(data) ||
    !validResourceId(data.resourceId) ||
    (Object.hasOwn(data, 'resourceName') && data.resourceName !== resourceName) ||
    (Object.hasOwn(data, 'resourceTypeCode') && data.resourceTypeCode !== params.resourceTypeCode) ||
    (Object.hasOwn(data, 'subjectType') && data.subjectType !== 1) ||
    (Object.hasOwn(data, 'userId') && data.userId !== userId)
  )
    throw unknownResult();
  return data.resourceId;
}

function writeCreatedIdentity(input: {
  cwd: string;
  env: FreelogEnv;
  name: string;
  resourceName: string;
  typeCode: string;
  resourceId: string;
  title: string;
  file?: string;
  storageSource?: StorageSource;
  target?: IdentityRecord;
}): IdentityRecord {
  const filePath = input.file ?? input.target?.filePath;
  if (!filePath && !input.storageSource && !input.target?.storageSource)
    throw new CliError('新资源必须通过 --artifact 关联本地产物', 'CREATE_ARTIFACT_REQUIRED');
  const patch = {
    resourceId: input.resourceId,
    resourceName: input.resourceName,
    name: input.name,
    title: input.title,
    typeCode: input.typeCode,
    ...(input.storageSource
      ? { storageSource: input.storageSource }
      : input.target?.storageSource && !input.file
        ? { storageSource: input.target.storageSource }
        : { filePath }),
    env: input.env,
  };
  return input.target
    ? updateIdentity(input.cwd, input.target.n, patch)
    : createIdentity(input.cwd, {
        subject: 'resource',
        ...patch,
      });
}

/** 建资源壳：只 POST /v2/resources（title+类型+授权标识），不传文件；本地只落 N.json，不建稿。 */
export async function createResource(
  input: {
    cwd: string;
    title?: string;
    type?: string;
    name?: string;
    file?: string;
    storageObject?: string;
    selector?: string;
    yes?: boolean;
    homeDir?: string;
    apis?: ResourceApis & TypeApis;
    chooseType?: () => Promise<string>;
  } & InteractionOptions,
): Promise<IdentityRecord> {
  const env = getEnv();
  if (input.file !== undefined && input.storageObject !== undefined)
    throw new CliError('--artifact 与 --storage-object 互斥', 'ARTIFACT_SOURCE_CONFLICT');
  assertResourceSelectorValue(input.selector);
  const auth = requireAuth({ cwd: input.cwd, homeDir: input.homeDir });
  const assertOriginalAccount = () => {
    const current = requireAuth(input);
    if (getEnv() !== env || current.userId !== auth.userId || current.loginName !== auth.loginName)
      throw new CliError('创建期间账号或环境已变化', 'RESOURCE_CONTEXT_CHANGED');
  };
  const prompts = input.prompts ?? headlessPrompts;
  const reporter = input.reporter ?? silentReporter;
  const interactive = !input.yes && prompts.isInteractive();
  // 显式全名必须在任何类型请求或交互之前拒绝。
  if (interactive && input.name?.includes('/')) {
    throw new CliError('授权标识只传短段，不要带 username/', 'CREATE_NAME_SLASH');
  }
  // Reject explicit input before acquiring a project lock or requesting a resource type, including TTY.
  if (input.name !== undefined) assertNameLength(input.name.trim());
  const flags = interactive ? undefined : validateCreateFlags(input);

  const file =
    input.file !== undefined
      ? normalizeArtifactPath(input.cwd, input.file, {
          code: 'CREATE_FILE_OUTSIDE',
          message: '--artifact 必须落在当前工程里',
        })
      : undefined;

  let submissionError: CliError | undefined;
  return withProjectLock(input.cwd, async () => {
    const identities = validateLocalState(input.cwd);
    const target = resolveTargetIdentity({
      cwd: input.cwd,
      selector: input.selector,
      artifact: file,
      identities,
    });

    const occupant = file
      ? identities.find((identity) => identity.filePath === file && identity.n !== target?.n)
      : undefined;
    if (occupant) {
      throw new CliError(`产物路径 ${file} 已被 ${occupant.n}.json 占用`, 'CREATE_FILE_OCCUPIED');
    }

    if (target?.resourceId) {
      // i18n: cli.create.already_shell
      throw new CliError('这个资源已经创建过授权条目，还没有发行版本。', 'CREATE_ALREADY_SHELL');
    }

    if (input.yes && !input.type && !target?.typeCode) {
      throw new CliError('--yes 在没有工程类型时必须提供 --type', 'CREATE_YES_FLAGS');
    }
    const artifact = input.storageObject ? undefined : (file ?? target?.filePath);
    if (!artifact && !input.storageObject && !target?.storageSource) {
      throw new CliError('新资源必须通过 --artifact 关联本地产物', 'CREATE_ARTIFACT_REQUIRED');
    }
    const targetTypeCode = target?.typeCode;
    if ((targetTypeCode === 'RT001' || targetTypeCode === 'RT002') && input.type && input.type !== targetTypeCode) {
      throw new CliError('主题/插件工程的资源类型固定，不能用 --type 改写', 'CREATE_FIXED_TYPE');
    }
    const selected =
      interactive && input.type === undefined && !target?.typeCode
        ? await getTypeInfo(input.chooseType ? await input.chooseType() : '', input.apis)
        : await getTypeInfo(resolveTypeCode(input.type, target), input.apis);
    const typeCode = selected.code;
    // 即使接续 init 留下的未绑定身份、没有再次传 --artifact，也必须确认
    // 记录的锚点仍真实存在；不能把已删除的文件/构建目录带进新的线上资源壳。
    if (artifact) assertArtifactAnchor(typeCode, path.resolve(input.cwd, artifact), input.cwd);
    const storageSource = input.storageObject
      ? (await loadStorageSource({ ...input, objectId: input.storageObject })).source
      : !file
        ? target?.storageSource
        : undefined;
    if (storageSource) await assertStorageSourceCurrent(input, storageSource);
    const checkName = (name: string) =>
      assertOwnShellAvailable({
        authLoginName: auth.loginName,
        authUserId: auth.userId,
        name,
        infoApi: input.apis?.info,
      });
    let title = flags?.title ?? input.title?.trim() ?? '';
    let name = flags?.name ?? '';
    if (interactive) {
      const typePath = (await getTypeHierarchy(typeCode, input.apis)).join(' / ');
      if (targetTypeCode && !input.type) reporter.log(`已使用工程类型：${typePath}（${typeCode}）`);
      if (targetTypeCode && input.type && targetTypeCode !== typeCode) {
        if (
          !(await prompts.confirmQuestion(
            `工程类型将从 ${targetTypeCode} 改为 ${typePath}（${typeCode}），确认继续？`,
            false,
          ))
        ) {
          throw new CliError('已取消创建', 'CREATE_CANCELLED');
        }
      }
      if (!title) {
        reporter.log('资源标题\n标题直接影响资源的搜索曝光机会，建议加入品牌/内容主旨；不可为空，最多100个字符。');
        while (!title || title.length > 100) {
          title = (await prompts.askInput('资源标题（展示名）')).trim();
          if (!title) reporter.log('请输入资源标题');
          else if (title.length > 100) reporter.log('不超过100个字符');
        }
      }
      if (title.length > 100) throw new CliError('不超过100个字符', 'CREATE_TITLE_TOO_LONG');
      let rawName = input.name?.trim() ? input.name : undefined;
      const defaultName = title.slice(0, 60);
      reporter.log('资源授权标识\n此标识创建后不能更改；填写1-60字符的短段，非法字符将转换为下划线。');
      while (true) {
        if (rawName === undefined) {
          const answer = await prompts.askInput(
            `资源授权标识（${auth.loginName}/，默认：${defaultName}；回车接受默认）`,
          );
          rawName = answer === '' ? defaultName : answer;
        }
        const raw = rawName.trim();
        if (raw.length > 60) {
          // i18n: cli.create.name_too_long
          reporter.log('资源授权标识不超过60个字符');
          rawName = undefined;
          continue;
        }
        name = normalizeResourceName(raw);
        if (!name) {
          reporter.log('请输入资源授权标识');
          rawName = undefined;
          continue;
        }
        if (raw !== name) reporter.log(`您的资源授权标识将自动转换为${name}`);
        try {
          await checkName(name);
          break;
        } catch (error) {
          if (!(error instanceof CliError) || error.code !== 'CREATE_NAME_TAKEN') throw error;
          reporter.log(error.message);
          rawName = undefined;
        }
      }
      reporter.log(`类型：${typePath}（${typeCode}）\n标题：${title}\n标识：${auth.loginName}/${name}`);
      if (!(await prompts.confirmQuestion('立即创建', true))) throw new CliError('已取消创建', 'CREATE_CANCELLED');
      // 终端确认可能持续很久；不能拿确认前的类型或名称快照执行 POST。
      await getTypeInfo(typeCode, input.apis);
      if (artifact) assertArtifactAnchor(typeCode, path.resolve(input.cwd, artifact), input.cwd);
      if (storageSource) await assertStorageSourceCurrent(input, storageSource);
      await checkName(name);
    } else {
      await checkName(name);
    }

    if (storageSource) await assertStorageSourceCurrent(input, storageSource);
    // 工程锁不阻止外部编辑器；最后一次异步 GET 后重新核对原目标。
    const currentIdentities = validateLocalState(input.cwd);
    if (JSON.stringify(currentIdentities) !== JSON.stringify(identities)) {
      throw new CliError('创建期间本地资源状态已变化，请核对后重新执行', 'CREATE_LOCAL_STATE_CHANGED');
    }
    if (artifact) assertArtifactAnchor(typeCode, path.resolve(input.cwd, artifact), input.cwd);
    assertOriginalAccount();
    const resourceName = `${auth.loginName}/${name}`;
    const resourceId = await submitResourceCreation(
      { name, resourceTitle: title, resourceTypeCode: typeCode },
      resourceName,
      auth.userId,
      input.apis?.create,
    ).catch((error: unknown) => {
      if (error instanceof CliError) submissionError = error;
      throw error;
    });
    // The remote result must survive any local identity or lock-cleanup error.
    submissionError = new CliError(
      `资源 ${resourceName}（ID：${resourceId}）已创建，但本地状态未能正常收尾。请先核对本地身份，尚未接入时在原账号和环境用 bind 接入。`,
      'CREATE_LOCAL_STATE_FAILED',
    );
    assertOriginalAccount();
    if (JSON.stringify(validateLocalState(input.cwd)) !== JSON.stringify(identities)) throw submissionError;
    return writeCreatedIdentity({
      cwd: input.cwd,
      env,
      name,
      resourceName,
      typeCode,
      resourceId,
      title,
      file,
      storageSource,
      target,
    });
  }).catch((error: unknown) => {
    throw submissionError ?? error;
  });
}

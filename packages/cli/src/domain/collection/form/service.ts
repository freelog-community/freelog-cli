/**
 * 合集表单用例：读取已发布快照、pull/edit/show及展示编辑。
 * 类型/系统字段核验、确认和锁内落稿保持原次序；不接触Console服务端草稿，不发布合集。
 * model拥有纯协议与转换，store拥有文件；真正发行及未知恢复仍由collection/publish负责。
 */
import { CliError } from '../../../core/errors';
import { headlessPrompts } from '../../../core/headlessInteraction';
import { withProjectLock } from '../../../local/lock';
import { FServiceAPI } from '../../../platform/api';
import { responseData } from '../../../platform/response';
import type { InteractionOptions } from '../../../ports/interaction';
import { getEnv } from '../../env';
import { normalizeOptionKey } from '../../resourceProperties/optionKey';
import { getCollectionTypeInfo, type CollectionTypeApis } from '../resourceTypes';
import {
  assertCollectionSystemForm,
  initialCollectionInputs,
  loadCollectionSystemRules,
  type CollectionSystemApis,
} from '../systemAttributes';
import { resolveCollectionTarget, type CollectionTargetApis } from '../target';
import {
  collectionFormFingerprint,
  emptyForm,
  formSchema,
  fromPublished,
  parseAuthExcludedItems,
  validateForm,
  type AuthExcludedItem,
  type CollectionForm,
  type FormDraft,
} from './model';
import { mutateCollectionFormDraft, readCollectionFormDraft, readExternalForm, writeDraft } from './store';

export type CollectionFormApis = CollectionTargetApis &
  CollectionTypeApis &
  CollectionSystemApis & {
    versionInfo?: (params: Record<string, unknown>) => Promise<unknown>;
  };

function unwrapData(result: unknown): Record<string, unknown> {
  const data = responseData(result, 'COLLECTION_FORM_RESPONSE_INVALID');
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw new CliError('平台合集表单响应格式无法识别', 'COLLECTION_FORM_RESPONSE_INVALID');
  return data as Record<string, unknown>;
}

/** 只读当前已发布基线；不创建/覆盖本地操作稿，也不触碰服务端草稿。 */
export async function readPublishedCollectionForm(
  input: InteractionOptions & {
    resourceId: string;
    latestVersion?: unknown;
    apis?: CollectionFormApis;
  },
): Promise<{ form: CollectionForm; authExcludedItems?: AuthExcludedItem[] }> {
  if (typeof input.latestVersion !== 'string')
    throw new CliError('合集最新快照字段缺失或无效', 'COLLECTION_FORM_RESPONSE_INVALID');
  const latest = input.latestVersion;
  if (latest === '') {
    // 尚无发布版本是稳定事实；当前字段仅补到工作稿，不能改变恢复用基线。
    return { form: emptyForm(), authExcludedItems: [] };
  }
  if (!latest.trim()) throw new CliError('合集最新快照字段无效', 'COLLECTION_FORM_RESPONSE_INVALID');
  const versionInfo =
    input.apis?.versionInfo ?? ((params) => FServiceAPI.Resource.resourceVersionInfo1(params as never));
  const version = unwrapData(await versionInfo({ resourceId: input.resourceId, version: latest }));
  if (version.resourceId !== input.resourceId || version.version !== latest)
    throw new CliError('已发布合集快照身份或版本不匹配', 'COLLECTION_FORM_RESPONSE_INVALID');
  return {
    form: fromPublished(version),
    ...(parseAuthExcludedItems(version.authExcludedItems)
      ? { authExcludedItems: parseAuthExcludedItems(version.authExcludedItems) }
      : {}),
  };
}

function supportsOptions(type: { resourceConfig?: { supportOptionalConfig?: number | string } }): boolean {
  return type.resourceConfig?.supportOptionalConfig === 2;
}

function writable(target: Awaited<ReturnType<typeof resolveCollectionTarget>>): void {
  if (Number(target.info.status) === 2) throw new CliError('冻结合集不能修改表单', 'COLLECTION_FROZEN');
  if (target.info.rssSource === 'yes' || (typeof target.info.feedUrl === 'string' && target.info.feedUrl.trim()))
    throw new CliError('RSS 合集当前不支持 CLI 表单维护', 'COLLECTION_RSS_READONLY');
}

/** 从唯一可信的已发布快照初始化/刷新本地操作稿，不接触 Console 草稿。 */
export async function pullCollectionForm(
  input: InteractionOptions & {
    cwd: string;
    selector?: string;
    yes?: boolean;
    homeDir?: string;
    apis?: CollectionFormApis;
  },
): Promise<CollectionForm> {
  const target = await resolveCollectionTarget(input);
  writable(target);
  const apis = input.apis ?? {};
  const type = await getCollectionTypeInfo(target.typeCode, apis);
  const rules = await loadCollectionSystemRules(type, apis);
  const published = await readPublishedCollectionForm({
    resourceId: target.resourceId,
    latestVersion: target.info.latestVersion,
    apis,
  });
  const authState: FormDraft['authState'] = published.authExcludedItems === undefined ? 'unknown' : 'known-empty';
  const authExcludedItems = published.authExcludedItems ?? [];
  const baseline = validateForm(published.form, true, supportsOptions(type));
  // 历史基线保持原始事实；只在待编辑稿中为当前新字段补显式空值，不删旧字段。
  const inputKeys = new Set(baseline.inputs.map((item) => item.key));
  const form = {
    ...baseline,
    inputs: [...baseline.inputs, ...initialCollectionInputs(rules).filter((item) => !inputKeys.has(item.key))],
  };
  const now = new Date().toISOString();
  const existing = readCollectionFormDraft(input.cwd, target.resourceId);
  if (existing)
    await (input.prompts ?? headlessPrompts).confirmWrite(
      `刷新合集本地表单操作稿\n目标：${target.resourceName}\n这会覆盖未发布的本地表单修改。`,
      input.yes,
    );
  withProjectLock(
    input.cwd,
    () =>
      writeDraft(input.cwd, {
        schemaVersion: 1,
        resourceId: target.resourceId,
        resourceTypeCode: target.typeCode,
        env: getEnv(),
        publishedBaselineFingerprint: collectionFormFingerprint(baseline),
        baseline,
        form,
        authExcludedItems,
        authState,
        createdAt: now,
        updatedAt: now,
      }),
    'collection-form-pull',
  );
  return form;
}

/** 用完整外部 JSON 覆盖本地操作稿；不会触发 updateCollection。 */
export async function editCollectionForm(
  input: InteractionOptions & {
    cwd: string;
    selector?: string;
    from: string;
    homeDir?: string;
    apis?: CollectionFormApis;
  },
): Promise<CollectionForm> {
  const target = await resolveCollectionTarget(input);
  writable(target);
  const type = await getCollectionTypeInfo(target.typeCode, input.apis ?? {});
  const parsed = formSchema.safeParse(readExternalForm(input.cwd, input.from));
  if (!parsed.success)
    throw new CliError('合集表单 JSON 不符合 freelog-cli.collection-form.v1', 'COLLECTION_FORM_INVALID');
  // 完整 JSON 明确替换配置；读取、基线及其它局部编辑保留原键。
  const options = parsed.data.options.map((option) => {
    try {
      return { ...option, key: normalizeOptionKey(option.key) };
    } catch (error) {
      if (error instanceof CliError && (error.code === 'FORM_KEY_INVALID' || error.code === 'OPTION_KEY_EMPTY')) {
        throw new CliError(
          '可选配置完整 key 必须含 options_ 前缀及非空尾键，且总长不超过30字符',
          'COLLECTION_FORM_KEY_INVALID',
        );
      }
      throw error;
    }
  });
  const form = validateForm({ ...parsed.data, options }, true, supportsOptions(type));
  assertCollectionSystemForm(form, await loadCollectionSystemRules(type, input.apis));
  return withProjectLock(
    input.cwd,
    () => {
      const draft = readCollectionFormDraft(input.cwd, target.resourceId);
      if (!draft)
        throw new CliError('没有本地合集表单草稿，请先 collection form pull', 'COLLECTION_FORM_DRAFT_MISSING');
      if (JSON.stringify(form.dependencies) !== JSON.stringify(draft.form.dependencies))
        throw new CliError(
          '依赖声明由 auth-cli 维护；编辑合集表单时请原样保留 dependencies',
          'COLLECTION_FORM_INVALID',
        );
      writeDraft(input.cwd, { ...draft, form, updatedAt: new Date().toISOString() });
      return form;
    },
    'collection-form-edit',
  );
}

/** 查看本地待发布表单；不可用本地标题或浏览器草稿猜测目标。 */
export async function showCollectionForm(
  input: InteractionOptions & { cwd: string; selector?: string; homeDir?: string; apis?: CollectionFormApis },
): Promise<CollectionForm> {
  const target = await resolveCollectionTarget(input);
  const draft = readCollectionFormDraft(input.cwd, target.resourceId);
  if (!draft) throw new CliError('没有本地合集表单草稿，请先 collection form pull', 'COLLECTION_FORM_DRAFT_MISSING');
  return draft.form;
}

/** 展示配置的参数化便捷入口；与 form edit 一样只写本地操作稿。 */
export async function setCollectionDisplay(
  input: InteractionOptions & {
    cwd: string;
    selector?: string;
    sort?: 'ascending' | 'descending';
    title?: 'resource-title' | 'serial-number' | 'custom' | 'hidden';
    number?: boolean;
    image?: boolean;
    description?: boolean;
    view?: 'list' | 'card';
    homeDir?: string;
    apis?: CollectionFormApis;
  },
): Promise<CollectionForm> {
  if (
    input.sort === undefined &&
    input.title === undefined &&
    input.number === undefined &&
    input.image === undefined &&
    input.description === undefined &&
    input.view === undefined
  ) {
    throw new CliError('至少提供一个 display 修改项', 'COLLECTION_DISPLAY_EMPTY');
  }
  const target = await resolveCollectionTarget(input);
  writable(target);
  return mutateCollectionFormDraft(input.cwd, target.resourceId, (form) => ({
    ...form,
    display: {
      ...form.display,
      ...(input.sort === undefined ? {} : { sort: input.sort }),
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(input.number === undefined ? {} : { number: input.number }),
      ...(input.image === undefined ? {} : { image: input.image }),
      ...(input.description === undefined ? {} : { description: input.description }),
      ...(input.view === undefined ? {} : { view: input.view }),
    },
  }));
}

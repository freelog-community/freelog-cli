/**
 * 合集收录模式与完结状态的远端管理；不写本地表单稿，也不自行发布目录或上架。
 * 开启自动前必须证明手工目录草稿已发布；完结关闭自动，恢复连载不隐式重新开启。
 * 保存要同时有成功信封和完整读回，未知响应不能因读回“恰好相同”而算成功；先 get 核实，不自动重发。
 * 此入口不创建发布 intent/签约日志，人工排查不能套用 publish resume 来重发规则。
 * 业务依据：engineering/产品设计/PHASE/合集/单品/02-自动收录与手动目录.md。
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { CliError } from '../../core/errors';
import { headlessPrompts } from '../../core/headlessInteraction';
import type { InteractionOptions } from '../../ports/interaction';
import { getTypeInfo, type TypeApis } from '../resourceTypes/service';
import { normalizeProjectPath, resolveExistingProjectPath } from '../../local/projectPath';
import { FServiceAPI, classifyApiResponse } from '../../platform/api';
import {
  platformResponseMessage,
  platformRejectionDescription,
  platformFailureMessage,
  safePlatformMessage,
} from '../../core/platformError';
import { responseData } from '../../platform/response';
import { requireAuth } from '../account/requireAuth';
import { getEnv } from '../env';
import { resolveCollectionTarget, type CollectionTargetApis } from './target';
import { collectionCatalogueFingerprint, readCollectionCatalogue } from './catalogue';
import { assertCollectionWriteTarget, captureCollectionWriteTarget, recheckCollectionWriteTarget } from './writeTarget';
import { assertNoCollectionOperationsPending, collectionOperationScope } from './operations';
import { withProjectLock } from '../../local/lock';
import { withRemoteOperationsLock } from '../../local/remoteOperations';

type RuleOperator = 'INCLUDES' | 'NOT_INCLUDES' | 'STARTS_WITH' | 'ENDS_WITH' | 'EQUAL' | 'NOT_EQUAL';
type RuleField = 'title' | 'authIdentity' | 'type';
export type CollectionRule = { field: RuleField; operator: RuleOperator; value: string };
type PlatformRule = {
  key: 'resourceTitle' | 'authIdentity' | 'resourceTypeCode';
  limitOperatorType: RuleOperator;
  value: string;
};
export type CollectionRulesState = {
  serializeStatus: 0 | 1;
  status: 0 | 1;
  conditionType: 1 | 2;
  filterConditions: PlatformRule[];
};

export type CollectionCollectRulesApis = CollectionTargetApis &
  TypeApis & {
    getRules?: (params: Record<string, unknown>) => Promise<unknown>;
    setRules?: (params: Record<string, unknown>) => Promise<unknown>;
    getPublishedItems?: (params: Record<string, unknown>) => Promise<unknown>;
    getDraftItems?: (params: Record<string, unknown>) => Promise<unknown>;
  };

/** Decode the same successful automatic-rule DTO for manual writes, publication and rule management. */
export function parseCollectionCollectRules(
  result: unknown,
): Omit<CollectionRulesState, 'serializeStatus'> & { serializeStatus?: 0 | 1 } {
  const raw = responseData(result, 'COLLECTION_RULES_RESPONSE_INVALID');
  // 新合集/尚未保存过规则时平台返回 null；这不是接口异常，而是关闭自动、无条件的初始状态。
  if (raw === null) return { status: 0, conditionType: 1, filterConditions: [] };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new CliError('平台收录规则响应格式无法识别', 'COLLECTION_RULES_RESPONSE_INVALID');
  }
  const value = raw as Record<string, unknown>;
  // collectRules 响应只含自动收录字段；完结状态属于 resource info，部分环境不会回 serializeStatus。
  const { serializeStatus, status, conditionType, filterConditions: conditions } = value;
  if (
    ('serializeStatus' in value && serializeStatus !== 0 && serializeStatus !== 1) ||
    (status !== 0 && status !== 1) ||
    (conditionType !== 1 && conditionType !== 2) ||
    !Array.isArray(conditions)
  ) {
    throw new CliError('平台收录规则缺少有效状态或完整条件数组', 'COLLECTION_RULES_RESPONSE_INVALID');
  }
  return {
    ...(serializeStatus === undefined ? {} : { serializeStatus: serializeStatus as 0 | 1 }),
    status,
    conditionType,
    filterConditions: conditions.map((condition): PlatformRule => {
      if (!condition || typeof condition !== 'object' || Array.isArray(condition))
        throw new CliError('平台收录规则包含无效条件', 'COLLECTION_RULES_RESPONSE_INVALID');
      const item = condition as Record<string, unknown>;
      const key = item.key;
      const operator = item.limitOperatorType;
      const ruleValue = item.value;
      if (
        (key !== 'resourceTitle' && key !== 'authIdentity' && key !== 'resourceTypeCode') ||
        typeof operator !== 'string' ||
        !['INCLUDES', 'NOT_INCLUDES', 'STARTS_WITH', 'ENDS_WITH', 'EQUAL', 'NOT_EQUAL'].includes(operator) ||
        typeof ruleValue !== 'string'
      ) {
        throw new CliError('平台收录规则包含未知条件', 'COLLECTION_RULES_RESPONSE_INVALID');
      }
      return { key, limitOperatorType: operator as RuleOperator, value: ruleValue };
    }),
  };
}

function asState(result: unknown, fallbackSerializeStatus: unknown): CollectionRulesState {
  const parsed = parseCollectionCollectRules(result),
    serializeStatus = parsed.serializeStatus ?? fallbackSerializeStatus;
  if (serializeStatus !== 0 && serializeStatus !== 1)
    throw new CliError('平台未明确返回有效完结状态，不能猜测或覆盖', 'COLLECTION_RULES_RESPONSE_INVALID');
  return { ...parsed, serializeStatus };
}

function assertWritable(target: Awaited<ReturnType<typeof resolveCollectionTarget>>): void {
  if (Number(target.info.status) === 2) throw new CliError('冻结合集不能修改收录规则', 'COLLECTION_FROZEN');
  if (target.info.rssSource === 'yes' || (typeof target.info.feedUrl === 'string' && target.info.feedUrl.trim())) {
    throw new CliError('RSS 合集当前不支持 CLI 收录规则维护', 'COLLECTION_RSS_READONLY');
  }
}

function readRulesFile(cwd: string, source: string): CollectionRule[] {
  const normalized = normalizeProjectPath(cwd, source, {
    code: 'COLLECTION_RULES_OUTSIDE',
    message: '规则文件必须位于当前工程内',
  });
  const resolved = resolveExistingProjectPath(cwd, path.resolve(cwd, normalized), {
    code: 'COLLECTION_RULES_OUTSIDE',
    message: '规则文件必须位于当前工程内',
  });
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(resolved, 'utf8'));
  } catch {
    throw new CliError('规则文件必须是有效 JSON 数组', 'COLLECTION_RULES_JSON_INVALID');
  }
  if (!Array.isArray(value)) throw new CliError('规则文件顶层必须是数组', 'COLLECTION_RULES_JSON_INVALID');
  return value.map((item): CollectionRule => {
    if (!item || typeof item !== 'object' || Array.isArray(item))
      throw new CliError('每条规则必须是对象', 'COLLECTION_RULES_JSON_INVALID');
    const value = item as Record<string, unknown>;
    if (
      (value.field !== 'title' && value.field !== 'authIdentity' && value.field !== 'type') ||
      !['INCLUDES', 'NOT_INCLUDES', 'STARTS_WITH', 'ENDS_WITH', 'EQUAL', 'NOT_EQUAL'].includes(
        String(value.operator),
      ) ||
      typeof value.value !== 'string'
    ) {
      throw new CliError(
        '规则仅支持 title/authIdentity/type、合法操作符和字符串 value',
        'COLLECTION_RULES_JSON_INVALID',
      );
    }
    return { field: value.field, operator: value.operator as RuleOperator, value: value.value };
  });
}

async function compileRules(
  rules: CollectionRule[],
  loginName: string,
  apis: CollectionCollectRulesApis,
): Promise<PlatformRule[]> {
  const typeApis: TypeApis = { getByCode: apis.getByCode };
  return Promise.all(
    rules.map(async (rule): Promise<PlatformRule> => {
      const value = rule.value.trim();
      if (!value) throw new CliError('收录规则 value 不能为空', 'COLLECTION_RULE_VALUE_REQUIRED');
      if (rule.field === 'title') {
        if (!['INCLUDES', 'NOT_INCLUDES', 'STARTS_WITH', 'ENDS_WITH'].includes(rule.operator) || value.length > 100) {
          throw new CliError(
            '标题规则仅支持 includes/not-includes/starts-with/ends-with，且不超过100字符',
            'COLLECTION_RULE_TITLE_INVALID',
          );
        }
        return { key: 'resourceTitle', limitOperatorType: rule.operator, value };
      }
      if (rule.field === 'authIdentity') {
        if (!['INCLUDES', 'NOT_INCLUDES', 'STARTS_WITH', 'ENDS_WITH'].includes(rule.operator) || value.length > 60) {
          throw new CliError(
            '授权标识规则仅支持 includes/not-includes/starts-with/ends-with，且不超过60字符',
            'COLLECTION_RULE_AUTH_IDENTITY_INVALID',
          );
        }
        return {
          key: 'authIdentity',
          limitOperatorType: rule.operator,
          value: rule.operator === 'STARTS_WITH' ? `${loginName}/${value}` : value,
        };
      }
      if (rule.operator !== 'EQUAL') throw new CliError('资源类型规则只支持 EQUAL', 'COLLECTION_RULE_TYPE_OPERATOR');
      await getTypeInfo(value, typeApis);
      return { key: 'resourceTypeCode', limitOperatorType: 'EQUAL', value };
    }),
  );
}

async function assertNoManualDraftDifference(resourceId: string, apis: CollectionCollectRulesApis): Promise<void> {
  const published = apis.getPublishedItems ?? ((params) => FServiceAPI.Resource.getCollectionItems(params as never));
  const draft = apis.getDraftItems ?? ((params) => FServiceAPI.Resource.getCollectionItems_Draft(params as never));
  const [publishedItems, draftItems] = await Promise.all([
    readCollectionCatalogue(resourceId, published),
    readCollectionCatalogue(resourceId, draft),
  ]);
  if (collectionCatalogueFingerprint(publishedItems) !== collectionCatalogueFingerprint(draftItems)) {
    throw new CliError('目录草稿与已发布目录不同；请先发布手工目录后再开启自动收录', 'COLLECTION_AUTO_DRAFT_DIRTY');
  }
}

function sameState(left: CollectionRulesState, right: CollectionRulesState): boolean {
  return (
    left.serializeStatus === right.serializeStatus &&
    left.status === right.status &&
    left.conditionType === right.conditionType &&
    JSON.stringify(left.filterConditions) === JSON.stringify(right.filterConditions)
  );
}

/** 获取平台规则的原始状态，便于 JSON 输出和 set 的合并基线。 */
export async function getCollectionCollectRules(
  input: InteractionOptions & { cwd: string; selector?: string; homeDir?: string; apis?: CollectionCollectRulesApis },
): Promise<CollectionRulesState> {
  const target = await resolveCollectionTarget(input);
  const getRules =
    input.apis?.getRules ?? ((params) => FServiceAPI.Resource.getCollectionCollectRules(params as never));
  return asState(await getRules({ resourceId: target.resourceId }), target.info.serializeStatus);
}

/** 更新显式给出的规则字段；开启自动前确认不会吞掉未发布的手工目录。 */
async function setCollectionCollectRulesUnlocked(
  input: InteractionOptions & {
    cwd: string;
    selector?: string;
    serialize?: 'completed' | 'serial';
    auto?: 'off' | 'all' | 'any';
    rulesFile?: string;
    yes?: boolean;
    homeDir?: string;
    apis?: CollectionCollectRulesApis;
  },
): Promise<CollectionRulesState> {
  const env = getEnv();
  if (!input.serialize && !input.auto && !input.rulesFile)
    throw new CliError('至少提供 --serialize、--auto 或 --rules', 'COLLECTION_RULES_EMPTY');
  // Completion stops automatic intake; contradictory explicit intents must not be silently ignored.
  // i18n: cli.collection.completed_auto_conflict
  if (input.serialize === 'completed' && (input.auto === 'all' || input.auto === 'any'))
    throw new CliError('已完结的合集不能开启自动收录；请显式恢复连载后开启', 'COLLECTION_COMPLETED_AUTO_CONFLICT');
  if ((input.auto === 'all' || input.auto === 'any') && !input.rulesFile) {
    throw new CliError('开启自动收录必须同时提供非空 --rules', 'COLLECTION_AUTO_RULES_REQUIRED');
  }
  const target = await resolveCollectionTarget(input);
  assertWritable(target);
  assertNoCollectionOperationsPending(input, target.resourceId);
  const anchor = captureCollectionWriteTarget(target, env);
  assertCollectionWriteTarget(input, anchor);
  const auth = requireAuth({ cwd: input.cwd, homeDir: input.homeDir });
  const apis = input.apis ?? {};
  const getRules = apis.getRules ?? ((params) => FServiceAPI.Resource.getCollectionCollectRules(params as never));
  const current = asState(await getRules({ resourceId: target.resourceId }), target.info.serializeStatus);
  if (current.serializeStatus === 1 && input.serialize !== 'serial' && (input.auto === 'all' || input.auto === 'any'))
    throw new CliError('已完结的合集不能开启自动收录；请显式恢复连载后开启', 'COLLECTION_COMPLETED_AUTO_CONFLICT');
  const serializeStatus =
    input.serialize === undefined ? current.serializeStatus : input.serialize === 'completed' ? 1 : 0;
  const next: CollectionRulesState = {
    serializeStatus,
    // Neither a completed collection nor resuming it without explicit --auto may collect automatically.
    status:
      serializeStatus === 1
        ? 0
        : input.auto === undefined
          ? current.serializeStatus === 1
            ? 0
            : current.status
          : input.auto === 'off'
            ? 0
            : 1,
    conditionType: input.auto === 'all' ? 1 : input.auto === 'any' ? 2 : current.conditionType,
    filterConditions: input.rulesFile
      ? await compileRules(readRulesFile(input.cwd, input.rulesFile), auth.loginName, apis)
      : current.filterConditions,
  };
  if (next.status === 1 && next.filterConditions.length === 0)
    throw new CliError('自动收录必须至少有一条规则', 'COLLECTION_AUTO_RULES_REQUIRED');
  const enablingAuto = next.status === 1 && (current.status === 0 || current.serializeStatus === 1);
  if (enablingAuto) await assertNoManualDraftDifference(target.resourceId, apis);
  await (input.prompts ?? headlessPrompts).confirmWrite(
    `修改合集收录规则\n更新状态：${next.serializeStatus === 1 ? '已完结' : '连载中'}\n自动收录：${next.status === 1 ? (next.conditionType === 1 ? '全部条件' : '任一条件') : '关闭'}\n规则数：${next.filterConditions.length}`,
    input.yes,
  );
  // 确认与目录读取都可能等待；固定原主体并核完整规则，不能用旧隐式字段覆盖新状态。
  const freshTarget = await recheckCollectionWriteTarget(input, anchor);
  assertWritable(freshTarget);
  const freshState = asState(await getRules({ resourceId: target.resourceId }), freshTarget.info.serializeStatus);
  if (!sameState(current, freshState)) {
    // i18n: cli.collection.rules_changed
    throw new CliError('收录规则在确认期间已变化，请重新读取后修改', 'COLLECTION_RULES_CHANGED');
  }
  if (enablingAuto) await assertNoManualDraftDifference(target.resourceId, apis);
  // 规则与目录仍有 await；可写状态必须在这些读取之后重核，不能沿用旧详情。
  const finalTarget = await recheckCollectionWriteTarget(input, anchor);
  assertWritable(finalTarget);
  if (finalTarget.info.serializeStatus !== freshTarget.info.serializeStatus) {
    // i18n: cli.collection.rules_changed
    throw new CliError('合集完结状态在确认期间已变化，请重新读取后修改', 'COLLECTION_RULES_CHANGED');
  }
  assertCollectionWriteTarget(input, anchor);
  const setRules = apis.setRules ?? ((params) => FServiceAPI.Resource.setCollectRules(params as never));
  const unconfirmed = (error?: unknown) => {
    const reason = platformFailureMessage(error, '');
    return new CliError(
      `收录规则写入未获明确成功确认；${reason ? `平台返回：${reason}；` : ''}请先运行 collection collect-rules get 核对实际结果，勿直接重发。`,
      'COLLECTION_RULES_WRITE_UNCONFIRMED',
    );
  };
  assertNoCollectionOperationsPending(input, target.resourceId);
  let result: unknown;
  try {
    result = await setRules({ resourceId: target.resourceId, ...next });
  } catch (error) {
    const rejection = platformRejectionDescription(error);
    if (rejection) throw new CliError(rejection.message, 'COLLECTION_RULES_WRITE_REJECTED');
    // 请求可能已到达平台；不透传HTTP诊断，也不以相同读回值冒充本次写入成功。
    throw unconfirmed(error);
  }
  const outcome = classifyApiResponse(result);
  if (outcome.kind === 'rejected')
    throw new CliError(
      platformResponseMessage(result) ?? '平台明确拒绝收录规则修改',
      'COLLECTION_RULES_WRITE_REJECTED',
    );
  if (outcome.kind !== 'success') {
    throw unconfirmed();
  }
  let verified: CollectionRulesState;
  try {
    const verifiedTarget = await resolveCollectionTarget({ ...input, selector: `id:${target.resourceId}` });
    verified = asState(await getRules({ resourceId: target.resourceId }), verifiedTarget.info.serializeStatus);
  } catch (error) {
    const reason = error instanceof CliError ? safePlatformMessage(error.message) : platformFailureMessage(error, '');
    throw new CliError(
      `收录规则写入已发送，但读回无法核验${reason ? `：${reason}` : ''}；请先 collection collect-rules get 核对结果，勿直接重发。`,
      'COLLECTION_RULES_VERIFY_FAILED',
    );
  }
  if (!sameState(next, verified))
    throw new CliError('收录规则写入后复核不一致；请重新读取后再继续', 'COLLECTION_RULES_VERIFY_FAILED');
  return verified;
}

/** Keep the entire rule write under the same project→account order as catalogue writes. */
export function setCollectionCollectRules(
  input: Parameters<typeof setCollectionCollectRulesUnlocked>[0],
): Promise<CollectionRulesState> {
  return withProjectLock(
    input.cwd,
    () => withRemoteOperationsLock(collectionOperationScope(input), () => setCollectionCollectRulesUnlocked(input)),
    'collection-rules',
  );
}

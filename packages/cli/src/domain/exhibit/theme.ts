/**
 * node theme use 与主题 exhibit online 的共同激活编排；真实当前主题只认节点 nodeThemeId。
 * 一次写目标主题上线，成功须同时读回节点指针和目标状态；不主动下架旧主题或清它的配置。
 * 旧主题的后端副作用只作观察，不纳入假定的成功目标；恢复按日志中的原主题ID重建核验投影。
 * 写前确认/账号锁/未知日志由 mutation.ts 提供，exhibit recover 只核验，不再次激活。
 * 业务依据：engineering/产品设计/节点与展品/发行后编辑与主题管理.md。
 */
import { CliError } from '../../core/errors';
import { pageNumber } from '../../core/pagination';
import type { RemoteOperationSnapshot } from '../../local/remoteOperations';
import { FServiceAPI } from '../../platform/api';
import { pageData } from '../../platform/pagination';
import { object, request } from '../../platform/response';
import { readNodeInfo, type NodeInfo } from '../node/details';
import { assertNoNodePending } from '../node/pending';
import { assertNodeAccount } from '../node/service';
import { digest, exactId, operationScope, parseExhibit, type ExhibitFact, type ExhibitInput } from './access';
import { readExhibitAuthResult } from './authResult';
import { runExhibitMutation } from './mutation';

type ThemeFact = ExhibitFact & {
  resourceType: string[];
  autoUpdateStatus: 0 | 1;
  presentableRewriteProperty: unknown[];
  resourceCustomPropertyDescriptors: unknown[];
};
type ThemeProjection = { node: NodeInfo; target: ThemeFact; previousTheme?: ThemeFact | null };

/** Unknown type data must never fall through to ordinary exhibit shelf behavior. */
export function isThemeExhibit(fact: ExhibitFact): boolean {
  if (!fact.resourceType?.length)
    throw new CliError('展品缺少真实来源类型，不能判断主题上下架', 'EXHIBIT_TYPE_UNKNOWN');
  return fact.resourceType.includes('主题');
}

/** An absent pointer is unknown; only an explicit empty string means that no theme is active. */
function currentId(node: NodeInfo): string | null {
  if (node.nodeThemeId === null) throw new CliError('节点没有返回可信的当前主题指向', 'NODE_THEME_UNKNOWN');
  return node.nodeThemeId === '' ? null : exactId(node.nodeThemeId, 'NODE_THEME_UNKNOWN');
}

async function readTheme(input: ExhibitInput, id: string, node: number): Promise<ThemeFact> {
  const raw = await request(
    input.apis?.presentableDetails ?? ((params) => FServiceAPI.Exhibit.presentableDetails(params as never)),
    {
      presentableId: exactId(id),
      isLoadPolicyInfo: 1,
      isLoadAuthContract: 1,
      isLoadResourceDetailInfo: 1,
      isLoadCustomPropertyDescriptors: 1,
      isLoadVersionProperty: 1,
    },
    'EXHIBIT_THEME_INVALID',
  );
  const fact = parseExhibit(raw, id);
  if (
    fact.nodeId !== node ||
    fact.subjectType !== 1 ||
    !isThemeExhibit(fact) ||
    !fact.resourceId ||
    !fact.resourceTypeCode
  )
    throw new CliError('目标不是本节点的可信主题展品', 'EXHIBIT_THEME_INVALID');
  if (
    !object(raw) ||
    ![0, 1].includes(fact.autoUpdateStatus as number) ||
    !fact.version ||
    !Array.isArray(raw.presentableRewriteProperty) ||
    !Array.isArray(raw.resourceCustomPropertyDescriptors) ||
    [...raw.presentableRewriteProperty, ...raw.resourceCustomPropertyDescriptors].some(
      (row) => !object(row) || typeof row.key !== 'string' || !row.key,
    )
  )
    throw new CliError('主题版本或默认/覆盖配置不完整，不能切换', 'EXHIBIT_THEME_INVALID');
  return {
    presentableId: fact.presentableId,
    nodeId: fact.nodeId,
    presentableName: fact.presentableName,
    presentableTitle: fact.presentableTitle,
    subjectType: fact.subjectType,
    resourceId: fact.resourceId,
    resourceTypeCode: fact.resourceTypeCode,
    version: fact.version,
    onlineStatus: fact.onlineStatus,
    policies: fact.policies,
    ...(fact.authExcludedItems ? { authExcludedItems: fact.authExcludedItems } : {}),
    resourceType: fact.resourceType!,
    autoUpdateStatus: fact.autoUpdateStatus as 0 | 1,
    presentableRewriteProperty: raw.presentableRewriteProperty,
    resourceCustomPropertyDescriptors: raw.resourceCustomPropertyDescriptors,
  };
}

async function assertThemeAuthorization(input: ExhibitInput, node: number, id: string): Promise<void> {
  const result = await readExhibitAuthResult(input, node, id, 'EXHIBIT_THEME_AUTH_INVALID');
  if (!result.isAuth)
    throw new CliError(
      `节点尚未获得主题授权，请先到 Console 核对展品 ${id} 的合同和履约情况`,
      'EXHIBIT_THEME_AUTH_REQUIRED',
    );
}

function assertEnabledPolicy(theme: ThemeFact): void {
  if (!theme.policies.some((policy) => policy.status === 1))
    throw new CliError(
      `主题缺少启用的消费策略，请先 exhibit policy template list ${theme.presentableId} 或启用已有策略`,
      'EXHIBIT_ENABLED_POLICY_REQUIRED',
    );
}

/** Read all pre-write facts, always using the persisted original theme ID for recovery. */
async function beforeProjection(input: ExhibitInput, id: string, node: number, previousId: string | null) {
  const nodeFact = await readNodeInfo({ ...input, node });
  currentId(nodeFact);
  const target = await readTheme(input, id, node);
  const previousTheme = previousId ? await readTheme(input, previousId, node) : null;
  return { node: nodeFact, target, previousTheme } satisfies ThemeProjection;
}

/** Old-theme side effects are observed, never guessed into the expected success hash. */
async function afterProjection(input: ExhibitInput, id: string, node: number, previousId: string | null) {
  const nodeFact = await readNodeInfo({ ...input, node });
  currentId(nodeFact);
  const target = await readTheme(input, id, node);
  const previousTheme = previousId ? await readTheme(input, previousId, node) : null;
  return { state: { node: nodeFact, target } satisfies ThemeProjection, previousTheme };
}

/** Page through actual node theme instances, marking the authoritative current pointer. */
export async function listNodeThemes(input: ExhibitInput & { node: number; page?: number }) {
  const scope = operationScope(input);
  const node = await readNodeInfo(input);
  const active = currentId(node);
  const page = pageNumber(input.page);
  const raw = await request(
    input.apis?.presentableList ?? ((params) => FServiceAPI.Exhibit.presentables(params as never)),
    {
      nodeId: node.nodeId,
      skip: (page - 1) * 50,
      limit: 50,
      resourceType: '主题',
      onlineStatus: 2,
      isLoadPolicyInfo: 1,
      isLoadVersionProperty: 1,
      isLoadResourceDetailInfo: 1,
    },
    'NODE_THEME_LIST_INVALID',
  );
  assertNodeAccount(input, scope.userId, scope.env);
  const { rows, total } = pageData(raw, page, 'NODE_THEME_LIST_INVALID');
  const data = rows.map((row) => parseExhibit(row));
  if (
    data.some(
      (row) =>
        row.nodeId !== node.nodeId ||
        row.subjectType !== 1 ||
        !row.resourceId ||
        !row.resourceTypeCode ||
        !isThemeExhibit(row),
    ) ||
    new Set(data.map((row) => row.presentableId)).size !== data.length
  )
    throw new CliError('主题列表包含其他节点、类型或重复身份', 'NODE_THEME_LIST_INVALID');
  return {
    nodeId: node.nodeId,
    nodeThemeId: active,
    page,
    pageSize: 50,
    total,
    hasPrevious: page > 1,
    hasNext: page * 50 < total,
    data: data.map((row) => ({ ...row, current: row.presentableId === active })),
  };
}

/** Resolve the node pointer directly; an arbitrary online/list-first theme is never current. */
export async function currentNodeTheme(input: ExhibitInput & { node: number }) {
  const scope = operationScope(input);
  const node = await readNodeInfo(input);
  const id = currentId(node);
  const theme = id ? await readTheme(input, id, node.nodeId) : null;
  assertNodeAccount(input, scope.userId, scope.env);
  return { nodeId: node.nodeId, nodeThemeId: id, theme };
}

/** Shared by node theme use and exhibit online; no branch turns off the old theme. */
export async function useNodeTheme(input: ExhibitInput & { exhibitId: string }) {
  const scope = operationScope(input);
  const raw = await request(
    input.apis?.presentableDetails ?? ((params) => FServiceAPI.Exhibit.presentableDetails(params as never)),
    { presentableId: exactId(input.exhibitId), isLoadPolicyInfo: 1, isLoadResourceDetailInfo: 1 },
    'EXHIBIT_THEME_INVALID',
  );
  const initial = parseExhibit(raw, input.exhibitId);
  if (!isThemeExhibit(initial)) throw new CliError('目标不是主题展品', 'EXHIBIT_THEME_INVALID');
  const node = await readNodeInfo({ ...input, node: initial.nodeId });
  const oldId = currentId(node);
  assertNoNodePending(scope, node.nodeId);
  const before = await beforeProjection(input, input.exhibitId, node.nodeId, oldId);
  if (digest(before.node) !== digest(node))
    throw new CliError('读取期间节点或当前主题发生变化，请重新核对', 'EXHIBIT_CHANGED');
  assertEnabledPolicy(before.target);
  await assertThemeAuthorization(input, node.nodeId, input.exhibitId);
  assertNodeAccount(input, scope.userId, scope.env);
  if (oldId === input.exhibitId && before.target.onlineStatus === 1) {
    const fresh = await beforeProjection(input, input.exhibitId, node.nodeId, oldId);
    assertNodeAccount(input, scope.userId, scope.env);
    assertNoNodePending(scope, node.nodeId);
    if (digest(fresh) !== digest(before))
      throw new CliError('核验期间主题或节点发生变化，请重新查询', 'EXHIBIT_CHANGED');
    return { exhibitId: input.exhibitId, nodeId: node.nodeId, onlineStatus: 1, reused: true };
  }
  const expected: ThemeProjection = {
    node: { ...before.node, nodeThemeId: input.exhibitId },
    target: { ...before.target, onlineStatus: 1 },
  };
  let oldObservation: ThemeFact | null = null;
  const after = await runExhibitMutation<ThemeProjection>(input, {
    exhibitId: input.exhibitId,
    node: node.nodeId,
    action: 'theme-use',
    previousIds: oldId ? [oldId] : [],
    before,
    expected,
    body: { presentableId: input.exhibitId, onlineStatus: 1 },
    preview: {
      action: 'theme-use',
      nodeId: node.nodeId,
      current: before.previousTheme,
      target: before.target,
      impact: '目标将成为当前主题，原主题设置不再作为当前主题生效；不主动下架或清空原配置',
    },
    read: async () => {
      const fresh = await beforeProjection(input, input.exhibitId, node.nodeId, oldId);
      assertEnabledPolicy(fresh.target);
      await assertThemeAuthorization(input, node.nodeId, input.exhibitId);
      return fresh;
    },
    readAfter: async () => {
      const result = await afterProjection(input, input.exhibitId, node.nodeId, oldId);
      oldObservation = result.previousTheme;
      return result.state;
    },
    send: input.apis?.shelf ?? ((params) => FServiceAPI.Exhibit.presentablesOnlineStatus(params as never)),
  });
  return {
    exhibitId: input.exhibitId,
    nodeId: node.nodeId,
    nodeThemeId: after.node.nodeThemeId,
    onlineStatus: after.target.onlineStatus,
    reused: false,
    previousTheme: oldObservation,
  };
}

/** Recovery selects an explicit old or success projection; it never repeats activation. */
export async function verifyThemeOperation(input: ExhibitInput, record: RemoteOperationSnapshot) {
  const op = record.operation;
  const node = Number(op.sourceId);
  const previousId = op.previousIds[0] ?? null;
  if (op.state === 'prepared') {
    await readNodeInfo({ ...input, node });
    return { confirmed: true, exhibitId: op.targetId };
  }
  if (op.state === 'rejected') {
    const before = await beforeProjection(input, op.targetId, node, previousId);
    return { confirmed: digest(before) === op.previousStateSha256, exhibitId: op.targetId };
  }
  const after = await afterProjection(input, op.targetId, node, previousId);
  return {
    confirmed: digest(after.state) === op.desiredStateSha256,
    exhibitId: op.targetId,
    previousTheme: after.previousTheme,
  };
}

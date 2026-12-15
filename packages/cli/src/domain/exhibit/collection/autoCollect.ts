/**
 * 节点合集的自动收录意图：完整校验后一次保存；停用保留原条件，不回溯移除已有成员。
 * 这里只管理规则，实际新展品调度和授权由平台负责，不承诺本地模拟调度结果。
 */
import { closeSync, constants, fstatSync, openSync, readSync, statSync } from 'node:fs';
import path from 'node:path';
import { TextDecoder } from 'node:util';
import { CliError } from '../../../core/errors';
import { FServiceAPI } from '../../../platform/api';
import { object, request } from '../../../platform/response';
import { getTypeInfo } from '../../resourceTypes/service';
import { operationScope } from '../access';
import { assertNodeAccount } from '../../node/service';
import { readCollection, withCollectionActor, type CollectionInput } from './access';
import { collectionMutation } from './mutation';

type TextOperator = 'INCLUDES' | 'NOT_INCLUDES' | 'STARTS_WITH' | 'ENDS_WITH';
export type AutoCollectCondition = {
  key: 'presentableTitle' | 'authIdentity' | 'resourceTypeCode';
  limitOperatorType: TextOperator | 'EQUAL';
  value: string;
};
export type AutoCollectRule = { status: 0 | 1; conditionType: 1 | 2; filterConditions: AutoCollectCondition[] };
const INVALID = 'EXHIBIT_COLLECTION_RULE_INVALID';
const textOperators = ['INCLUDES', 'NOT_INCLUDES', 'STARTS_WITH', 'ENDS_WITH'];

function invalid(): never {
  throw new CliError('收录规则须有全部/任意条件，标题或标识使用包含类条件，资源类型仅支持等于有效叶子', INVALID);
}
function fields(value: unknown, names: string[]): value is Record<string, unknown> {
  return (
    object(value) && names.every((name) => Object.hasOwn(value, name)) && Object.keys(value).length === names.length
  );
}
function parseRule(value: unknown, withStatus: boolean): AutoCollectRule {
  const keys = [...(withStatus ? ['status'] : []), 'conditionType', 'filterConditions'];
  if (
    !fields(value, keys) ||
    ![1, 2].includes(value.conditionType as number) ||
    (withStatus && ![0, 1].includes(value.status as number)) ||
    !Array.isArray(value.filterConditions) ||
    !value.filterConditions.length
  )
    invalid();
  const filterConditions = value.filterConditions.map((raw) => {
    // 平台读DTO可添加ID等元数据；文件写意图仍严格拒绝未约定字段。
    const row =
      withStatus && object(raw) ? { key: raw.key, limitOperatorType: raw.limitOperatorType, value: raw.value } : raw;
    if (!fields(row, ['key', 'limitOperatorType', 'value']) || typeof row.value !== 'string' || !row.value.trim())
      invalid();
    const key = row.key;
    if (key === 'resourceTypeCode') {
      if (row.limitOperatorType !== 'EQUAL' || row.value !== row.value.trim()) invalid();
    } else if (key === 'presentableTitle' || key === 'authIdentity') {
      if (
        !textOperators.includes(row.limitOperatorType as string) ||
        row.value.length > (key === 'presentableTitle' ? 100 : 60)
      )
        invalid();
    } else invalid();
    return { key, limitOperatorType: row.limitOperatorType, value: row.value } as AutoCollectCondition;
  });
  return {
    status: withStatus ? (value.status as 0 | 1) : 1,
    conditionType: value.conditionType as 1 | 2,
    filterConditions,
  };
}

function readRuleFile(cwd: string, file: string): AutoCollectRule {
  if (!file?.trim() || (/^[a-z][a-z0-9+.-]*:/iu.test(file) && !/^[a-z]:[\\/]/iu.test(file))) invalid();
  let fd: number | undefined;
  try {
    const target = path.resolve(cwd, file);
    if (!statSync(target).isFile()) invalid();
    fd = openSync(target, constants.O_RDONLY | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 1024 * 1024) invalid();
    const bytes = Buffer.alloc(1024 * 1024 + 1);
    let size = 0;
    while (size < bytes.length) {
      const read = readSync(fd, bytes, size, bytes.length - size, null);
      if (!read) break;
      size += read;
    }
    if (size > 1024 * 1024) invalid();
    return parseRule(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size))), false);
  } catch (error) {
    if (error instanceof CliError) throw error;
    return invalid();
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

async function validateTypes(input: CollectionInput, rule: AutoCollectRule): Promise<void> {
  const codes = [
    ...new Set(
      rule.filterConditions
        .filter((condition) => condition.key === 'resourceTypeCode')
        .map((condition) => condition.value),
    ),
  ];
  for (const code of codes) {
    await getTypeInfo(code, { getByCode: input.apis?.getTypeInfo });
  }
}

/** 读取真实null未配置状态；线上DTO可包含平台元数据，业务字段严格投影而不回传整对象。 */
export async function readCollectionRuleState(input: CollectionInput, collectionId: string) {
  const scope = operationScope(input);
  try {
    const { exhibit } = await readCollection(input, collectionId);
    const raw = await request(
      input.apis?.getCollectRule ?? ((params) => FServiceAPI.Exhibit.getItemsAutoCollectRule(params as never)),
      { presentableId: collectionId },
      INVALID,
    );
    if (raw !== null && !object(raw)) invalid();
    const rule =
      raw === null
        ? null
        : parseRule(
            { status: raw.status, conditionType: raw.conditionType, filterConditions: raw.filterConditions },
            true,
          );
    return { collectionId, nodeId: exhibit.nodeId, rule };
  } finally {
    assertNodeAccount(input, scope.userId, scope.env);
  }
}

/** 供人和AI查看完整可编辑规则，无规则明确返回configured:false，不伪造空条件。 */
export async function readAutoCollectRule(input: CollectionInput & { collectionId: string }) {
  const state = await readCollectionRuleState(input, input.collectionId);
  return { ...state, configured: state.rule !== null };
}

async function saveRule(
  input: CollectionInput & { collectionId: string },
  rule: AutoCollectRule,
  original?: Awaited<ReturnType<typeof readCollectionRuleState>>,
  assertActor?: () => void,
) {
  // 旧类型被停用时仍须能关掉旧规则；开启才重新检查可运行的类型资格。
  if (rule.status === 1) await validateTypes(input, rule);
  const before = original ?? (await readCollectionRuleState(input, input.collectionId));
  assertActor?.();
  return collectionMutation(input, {
    collectionId: input.collectionId,
    action: 'rules',
    before,
    expected: { ...before, rule },
    read: async () => {
      if (rule.status === 1) await validateTypes(input, rule);
      return readCollectionRuleState(input, input.collectionId);
    },
    send: input.apis?.setCollectRule ?? ((params) => FServiceAPI.Exhibit.setItemsAutoCollectRule(params as never)),
    body: { presentableId: input.collectionId, ...rule },
  });
}

/** 文件是一次完整规则意图；保存并启用，未知请求由exhibit recover只读核验而不重发。 */
export async function setAutoCollectRule(input: CollectionInput & { collectionId: string; file: string }) {
  return withCollectionActor(input, (assertActor) =>
    saveRule(input, readRuleFile(input.cwd, input.file), undefined, assertActor),
  );
}

/** 开关只改变status并保留原条件；未配置时先set，不提交臆造的空规则。 */
export async function toggleAutoCollectRule(input: CollectionInput & { collectionId: string; enabled: boolean }) {
  return withCollectionActor(input, async (assertActor) => {
    if (typeof input.enabled !== 'boolean') invalid();
    const before = await readCollectionRuleState(input, input.collectionId);
    if (!before.rule)
      throw new CliError('尚未配置自动收录规则，请先 auto set --file', 'EXHIBIT_COLLECTION_RULE_REQUIRED');
    return saveRule(input, { ...before.rule, status: input.enabled ? 1 : 0 }, before, assertActor);
  });
}

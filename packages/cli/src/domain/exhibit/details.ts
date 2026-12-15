/**
 * 展品资料/覆盖编辑专用的可信完整投影，供info、properties写入及其恢复共同使用。
 * 依据“节点与展品/发行后编辑与主题管理”；不扩大旧ExhibitFact或版本/策略日志摘要。
 * 远端拥有资料和来源定义，本模块不读写作者身份稿，也不把读DTO原封回传为写体。
 */
import { CliError } from '../../core/errors';
import { FServiceAPI } from '../../platform/api';
import { object, request } from '../../platform/response';
import { assertNodeAccount, loadOwnedNode, type OwnedNode } from '../node/service';
import { exactId, operationScope, parseExhibit, type ExhibitInput, type ExhibitPolicy } from './access';

export type SourcePropertyDescriptor = {
  key: string;
  name: string;
  remark: string;
  type: 'readonlyText' | 'editableText' | 'select';
  defaultValue: string;
  candidateItems: string[];
};
export type SystemPropertyDescriptor = {
  key: string;
  name: string;
  remark?: string | null;
  defaultValue: string | number;
  valueDisplay: string;
  valueUnit?: string | null;
  insertMode?: number;
};
export type ExhibitRewriteProperty = { key: string; name: string; value: string; remark: string };
export type ExhibitEditFacts = {
  node: OwnedNode;
  exhibit: {
    presentableId: string;
    nodeId: number;
    presentableName: string;
    presentableTitle: string;
    version: string;
    onlineStatus: 0 | 1;
    subjectType: 1 | 4 | 5;
    resourceId: string | null;
    resourceTypeCode: string | null;
    resourceType: string[] | null;
    autoUpdateStatus: 0 | 1 | null;
    policies: ExhibitPolicy[];
  };
  presentableIntro: string;
  tags: string[];
  coverImages: string[];
  resourceSystemPropertyDescriptors: SystemPropertyDescriptor[];
  resourceCustomPropertyDescriptors: SourcePropertyDescriptor[];
  presentableRewriteProperty: ExhibitRewriteProperty[];
};

function invalid(): never {
  throw new CliError('展品资料、来源定义或覆盖信息不完整，不能确认修改', 'EXHIBIT_EDIT_RESPONSE_INVALID');
}
function text(raw: Record<string, unknown>, key: string, nonempty = false): string {
  const value = raw[key];
  if (typeof value !== 'string' || (nonempty && !value)) invalid();
  return value;
}
function strings(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) invalid();
  return [...value] as string[];
}
function rows(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value) || value.some((row) => !object(row))) invalid();
  return value as Record<string, unknown>[];
}
function uniqueKeys<T extends { key: string }>(value: T[]): T[] {
  if (new Set(value.map((row) => row.key)).size !== value.length) invalid();
  return value.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}
function systemDescriptors(value: unknown): SystemPropertyDescriptor[] {
  return uniqueKeys(
    rows(value).map((row) => {
      if (
        typeof row.defaultValue !== 'string' &&
        !(typeof row.defaultValue === 'number' && Number.isFinite(row.defaultValue))
      )
        invalid();
      if (row.insertMode !== undefined && !Number.isInteger(row.insertMode)) invalid();
      // 平台只读展示元数据可缺省或为null；保留区别，不补空串，也不放宽可写配置定义。
      for (const field of ['remark', 'valueUnit']) {
        if (row[field] !== undefined && row[field] !== null && typeof row[field] !== 'string') invalid();
      }
      return {
        key: text(row, 'key', true),
        name: text(row, 'name', true),
        ...(row.remark === undefined ? {} : { remark: row.remark as string | null }),
        defaultValue: row.defaultValue as string | number,
        valueDisplay: text(row, 'valueDisplay'),
        ...(row.valueUnit === undefined ? {} : { valueUnit: row.valueUnit as string | null }),
        ...(row.insertMode === undefined ? {} : { insertMode: row.insertMode as number }),
      };
    }),
  );
}
function customDescriptors(value: unknown): SourcePropertyDescriptor[] {
  return uniqueKeys(
    rows(value).map((row) => {
      if (!['readonlyText', 'editableText', 'select'].includes(row.type as string)) invalid();
      const candidates = strings(row.candidateItems);
      if (new Set(candidates).size !== candidates.length) invalid();
      return {
        key: text(row, 'key', true),
        name: text(row, 'name', true),
        remark: text(row, 'remark'),
        type: row.type as SourcePropertyDescriptor['type'],
        defaultValue: text(row, 'defaultValue'),
        candidateItems: candidates,
      };
    }),
  );
}
function rewriteProperties(value: unknown): ExhibitRewriteProperty[] {
  return uniqueKeys(
    rows(value).map((row) => ({
      key: text(row, 'key', true),
      name: text(row, 'name'),
      value: text(row, 'value'),
      remark: text(row, 'remark'),
    })),
  );
}

/** 精确读展品和可管理节点，最后一次await失败也复验发起账号/环境。缺失或null不冒充空值。 */
export async function readExhibitEditFacts(input: ExhibitInput & { exhibitId: string }): Promise<ExhibitEditFacts> {
  const scope = operationScope(input);
  const id = exactId(input.exhibitId);
  try {
    const raw = await request(
      input.apis?.presentableDetails ?? ((params) => FServiceAPI.Exhibit.presentableDetails(params as never)),
      {
        presentableId: id,
        isLoadPolicyInfo: 1,
        isLoadResourceDetailInfo: 1,
        isLoadCustomPropertyDescriptors: 1,
        isLoadVersionProperty: 1,
      },
      'EXHIBIT_EDIT_RESPONSE_INVALID',
    );
    assertNodeAccount(input, scope.userId, scope.env);
    const base = parseExhibit(raw, id);
    if (!object(raw)) invalid();
    if (base.subjectType !== 5 && (!base.resourceId || !base.resourceTypeCode || !base.resourceType?.length)) invalid();
    if (raw.autoUpdateStatus !== undefined && ![0, 1].includes(raw.autoUpdateStatus as number)) invalid();
    const result: Omit<ExhibitEditFacts, 'node'> = {
      exhibit: {
        presentableId: base.presentableId,
        nodeId: base.nodeId,
        presentableName: base.presentableName,
        presentableTitle: base.presentableTitle,
        version: base.version,
        onlineStatus: base.onlineStatus,
        subjectType: base.subjectType,
        resourceId: base.subjectType === 5 ? null : base.resourceId,
        resourceTypeCode: base.subjectType === 5 ? null : base.resourceTypeCode,
        resourceType: base.resourceType ?? null,
        autoUpdateStatus: base.autoUpdateStatus === undefined ? null : (base.autoUpdateStatus as 0 | 1),
        policies: base.policies.sort((a, b) => (a.policyId < b.policyId ? -1 : a.policyId > b.policyId ? 1 : 0)),
      },
      presentableIntro: text(raw, 'presentableIntro'),
      tags: strings(raw.tags),
      coverImages: strings(raw.coverImages),
      resourceSystemPropertyDescriptors: systemDescriptors(raw.resourceSystemPropertyDescriptors),
      resourceCustomPropertyDescriptors: customDescriptors(raw.resourceCustomPropertyDescriptors),
      presentableRewriteProperty: rewriteProperties(raw.presentableRewriteProperty),
    };
    const node = await loadOwnedNode({ ...input, node: base.nodeId });
    return { node, ...result };
  } finally {
    assertNodeAccount(input, scope.userId, scope.env);
  }
}

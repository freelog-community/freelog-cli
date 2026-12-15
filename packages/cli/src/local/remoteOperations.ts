/**
 * 账号/环境级远端写意图：签约、展品及节点操作跨cwd共用 ~/.freelog/operations/<env>/<userId>。
 * 本层只负责严格形状、串行写盘和字节摘要比较，不发请求、不判断平台业务是否完成。
 * prepared是发送前事实；sending含结果未知的请求；rejected必须有可信的明确拒绝回执。
 * 领域层先核远端再调用close；删除日志不会撤销平台动作，也不能作为重发请求的恢复办法。
 * 工程版本提交的记录另见 pendingOperation.ts；具体业务恢复见 domain/node/recover.ts 等用例。
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { atomicWriteFile } from '../core/atomicWrite';
import { CliError } from '../core/errors';
import {
  collectionActionSchema,
  collectionRemovalProofSchema,
  exhibitCollectionCreatePlanSchema,
  exhibitCollectionOutcomeSchema,
  validateExhibitCollectionOperation,
  type ExhibitCollectionOutcome,
} from './exhibitCollectionOperationPlans';
import { dependencySynchronizationSchema } from './legacyOperationBindings';
import { isLocalFileLockHeld, withLocalFileLock } from './lock';
import { nodeAccessPlanSchema, nodeDeletePlanSchema, validateNodeOperation } from './nodeOperationPlans';
import {
  authPlanSchema,
  contractPlanSchema,
  itemAddOutcomeSchema,
  itemAddPlanSchema,
  validateAuthorizationOperation,
  type ItemAddOutcome,
} from './remoteOperationPlans';
import type { RemoteOperationIntent } from './remoteOperationTypes';
export type { RemoteOperationIntent, RemoteOperationIntentWithout } from './remoteOperationTypes';

const id = z
  .string()
  .regex(/^[A-Za-z0-9_.-]+$/u)
  .refine((value) => value !== '.' && value !== '..');
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const scopeSchema = z.object({ env: z.enum(['prod', 'dev', 'test']), userId: z.number().int().positive() });
const shelfId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/u);
const shelfTemporaryFile = /^\.[a-f0-9-]{36}\.json\.\d+\.[a-f0-9]{12}\.tmp$/u;

/** 恢复输入与持久化共享同一资源标识约束。 */
export function isShelfResourceId(resourceId: string): boolean {
  return shelfId.safeParse(resourceId).success;
}
const intentSchema = z
  .object({
    kind: z.enum([
      'resource-shelf',
      'dependency-sign',
      'exhibit-create',
      'exhibit-collection-create',
      'exhibit-collection-edit',
      'exhibit-policy',
      'exhibit-shelf',
      'exhibit-edit',
      'node-source-sign',
      'node-create',
      'node-info',
      'node-access',
      'node-delete',
      'exhibit-source-sign',
      'collection-item-sign',
      'collection-item-auth',
      'collection-item-add',
    ]),
    targetId: id,
    targetType: z.union([z.literal(1), z.literal(2), z.literal(4)]),
    sourceId: id,
    policyIds: z.array(id),
    previousIds: z.array(id),
    requestSha256: digest,
    contractPlan: contractPlanSchema.optional(),
    authPlan: authPlanSchema.optional(),
    itemAddPlan: itemAddPlanSchema.optional(),
    itemAddOutcome: itemAddOutcomeSchema.optional(),
    collectionCreatePlan: exhibitCollectionCreatePlanSchema.optional(),
    collectionAction: collectionActionSchema.optional(),
    collectionProof: collectionRemovalProofSchema.optional(),
    collectionSelectionIds: z.array(id).optional(),
    nodeAccessPlan: nodeAccessPlanSchema.optional(),
    nodeDeletePlan: nodeDeletePlanSchema.optional(),
    version: z.string().min(1).optional(),
    name: z.string().min(1).optional(),
    policyTextSha256: digest.optional(),
    policyTextComparison: z.literal('exact').optional(),
    onlineStatus: z.union([z.literal(0), z.literal(1)]).optional(),
    shelfStatus: z.union([z.literal(1), z.literal(4), z.literal(8)]).optional(),
    policyAction: z.enum(['add', 'set']).optional(),
    policyStatus: z.union([z.literal(0), z.literal(1)]).optional(),
    previousStateSha256: digest.optional(),
    desiredStateSha256: digest.optional(),
    editAction: z.enum(['info', 'rewrite', 'version', 'auto-update', 'theme-use', 'auth-scope']).optional(),
    licensorSubjectType: z.union([z.literal(1), z.literal(4)]).optional(),
    nodePlan: z
      .object({
        nodeTitle: z.string().min(1).max(100),
        nodeName: z.string().min(2).max(24),
        nodeDomain: z.string().min(4).max(24),
      })
      .strict()
      .optional(),
    exhibitPlan: z
      .object({
        presentableTitle: z.string().min(1),
        autoUpdateStatus: z.union([z.literal(0), z.literal(1)]),
        sources: z
          .array(
            z
              .object({
                resourceId: id,
                subjectType: z.union([z.literal(1), z.literal(4)]),
                policyIds: z.array(id),
                contractIds: z.array(id),
              })
              .strict(),
          )
          .min(1),
      })
      .strict()
      .optional(),
  })
  .strict();
const operationSchema = intentSchema
  .extend({
    schemaVersion: z.literal(1),
    operationId: z.string().uuid(),
    userId: scopeSchema.shape.userId,
    env: scopeSchema.shape.env,
    state: z.enum(['prepared', 'sending', 'rejected']),
    rejection: z.object({ ret: z.number().int(), errCode: z.number().int() }).strict().optional(),
    createdAt: z.string().datetime(),
    dependencySynchronization: dependencySynchronizationSchema.optional(),
    collectionOutcome: exhibitCollectionOutcomeSchema.optional(),
  })
  .strict()
  .superRefine((record, ctx) => {
    // 同步事实不是原写意图字段；原业务白名单仍只核原字段，不能因加metadata而放开旧接受域。
    const { dependencySynchronization, ...value } = record;
    const unique = (values: string[]) => new Set(values).size === values.length;
    const positiveNode = (raw: string) => /^[1-9]\d*$/u.test(raw) && Number.isSafeInteger(Number(raw));
    const editFields = new Set([
      'kind',
      'targetId',
      'targetType',
      'sourceId',
      'policyIds',
      'previousIds',
      'requestSha256',
      'previousStateSha256',
      'desiredStateSha256',
      'schemaVersion',
      'operationId',
      'userId',
      'env',
      'state',
      'rejection',
      'createdAt',
    ]);
    const nodeInfoValid =
      value.kind !== 'node-info' ||
      (value.targetType === 2 &&
        value.targetId === value.sourceId &&
        positiveNode(value.targetId) &&
        value.policyIds.length === 0 &&
        value.previousIds.length === 0 &&
        Boolean(value.previousStateSha256 && value.desiredStateSha256) &&
        Object.keys(value).every((key) => editFields.has(key)));
    const themeUseValid =
      value.kind !== 'exhibit-edit' ||
      value.editAction !== 'theme-use' ||
      (positiveNode(value.sourceId) &&
        value.policyIds.length === 0 &&
        value.previousIds.length <= 1 &&
        Object.keys(value).every((key) => key === 'editAction' || editFields.has(key)));
    const nodePlanned = validateNodeOperation(value);
    const exhibitCollectionPlanned = validateExhibitCollectionOperation(value);
    const receivedContractValid = value.contractPlan?.contractId === undefined || value.state === 'sending';
    const itemOutcomeValid =
      value.itemAddOutcome === undefined || (value.kind === 'collection-item-add' && value.state === 'sending');
    const shelfValid =
      value.kind !== 'resource-shelf'
        ? value.shelfStatus === undefined
        : isShelfResourceId(value.targetId) &&
          value.sourceId === value.targetId &&
          value.targetType === 1 &&
          value.shelfStatus !== undefined &&
          value.requestSha256 === hash(JSON.stringify({ resourceId: value.targetId, status: value.shelfStatus })) &&
          value.policyIds.length === 0 &&
          value.previousIds.length === 0 &&
          dependencySynchronization === undefined &&
          Object.keys(value).every(
            (key) =>
              key === 'shelfStatus' ||
              (editFields.has(key) && key !== 'previousStateSha256' && key !== 'desiredStateSha256'),
          );
    const planned = value.kind === 'resource-shelf' ? shelfValid : validateAuthorizationOperation(value);
    const valid =
      unique(value.policyIds) &&
      unique(value.previousIds) &&
      (exhibitCollectionPlanned !== null
        ? exhibitCollectionPlanned
        : nodePlanned !== null
          ? nodePlanned
          : planned !== null
            ? planned
            : value.kind === 'node-info'
              ? nodeInfoValid
              : value.kind === 'node-create'
                ? value.targetType === 2 &&
                  value.targetId === 'node-create' &&
                  value.sourceId === String(value.userId) &&
                  value.policyIds.length === 0 &&
                  Boolean(value.nodePlan) &&
                  value.previousIds.every((id) => /^[1-9]\d*$/u.test(id) && Number.isSafeInteger(Number(id))) &&
                  value.requestSha256 === hash(JSON.stringify(value.nodePlan))
                : value.kind === 'dependency-sign'
                  ? value.policyIds.length === 1 && value.targetType !== 2
                  : value.kind === 'exhibit-create'
                    ? value.targetType === 2 &&
                      Boolean(value.version && value.name && value.exhibitPlan) &&
                      value.exhibitPlan!.sources.some((source) => source.resourceId === value.sourceId) &&
                      unique(value.exhibitPlan!.sources.map((source) => source.resourceId)) &&
                      value.exhibitPlan!.sources.every(
                        (source) => unique(source.policyIds) && unique(source.contractIds),
                      )
                    : value.kind === 'node-source-sign'
                      ? value.targetType === 2 &&
                        value.policyIds.length === 1 &&
                        value.licensorSubjectType !== undefined &&
                        Boolean(value.name)
                      : value.kind === 'exhibit-edit'
                        ? value.targetType === 2 &&
                          Boolean(value.editAction && value.desiredStateSha256 && value.previousStateSha256)
                        : value.kind === 'exhibit-policy'
                          ? value.targetType === 2 &&
                            (value.policyAction === 'set'
                              ? value.policyIds.length === 1 && value.policyStatus !== undefined
                              : Boolean(value.name && value.policyTextSha256))
                          : value.targetType === 2 && value.onlineStatus !== undefined);
    const rejectionValid =
      value.state === 'rejected'
        ? Boolean(value.rejection && (value.rejection.ret !== 0 || value.rejection.errCode !== 0))
        : value.rejection === undefined;
    const textComparisonValid =
      value.policyTextComparison === undefined || (value.kind === 'exhibit-policy' && value.policyAction === 'add');
    const synchronizationValid =
      dependencySynchronization === undefined ||
      (value.targetId === dependencySynchronization.binding.licensee.resourceId &&
        value.targetType === dependencySynchronization.binding.licensee.subjectType &&
        dependencySynchronization.binding.dependencyIds.includes(value.sourceId) &&
        (value.state === 'sending' || dependencySynchronization.changes.length === 0));
    if (
      !valid ||
      !shelfValid ||
      !rejectionValid ||
      !textComparisonValid ||
      !themeUseValid ||
      !receivedContractValid ||
      !itemOutcomeValid ||
      !synchronizationValid
    )
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid operation intent' });
  });

export type RemoteOperationScope = z.infer<typeof scopeSchema> & { homeDir?: string };
export type ResourceShelfScope = RemoteOperationScope & { resourceShelfId: string };
type OperationLocation = RemoteOperationScope & { resourceShelfId?: string };
// 读模型有意保留原宽schema类型；写入类型的收窄不能隐式迁移或拒绝已有磁盘记录。
export type RemoteOperation = z.infer<typeof operationSchema>;
export type RemoteOperationSnapshot = { operation: RemoteOperation; sha256: string };

function invalid(): never {
  throw new CliError('远端操作记录无效，已保留；请核对账号、环境及记录', 'REMOTE_OPERATION_INVALID');
}
function hash(bytes: string | Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function operationPathParts(scope: OperationLocation): string[] {
  if (!scopeSchema.safeParse(scope).success) return invalid();
  return scope.resourceShelfId === undefined
    ? ['.freelog', 'operations', scope.env, String(scope.userId)]
    : [...shelfAccountPathParts(scope), shelfDirectoryName(scope.resourceShelfId)];
}

function shelfAccountPathParts(scope: RemoteOperationScope): string[] {
  if (!scopeSchema.safeParse(scope).success) return invalid();
  return ['.freelog', 'resource-shelf-operations', scope.env, String(scope.userId)];
}

function shelfDirectoryName(resourceId: string): string {
  if (!isShelfResourceId(resourceId)) return invalid();
  // 十六进制编码同时避开 Windows 保留名称和大小写不敏感导致的目标碰撞。
  return Buffer.from(resourceId, 'ascii').toString('hex');
}

function operationDirectoryPath(scope: OperationLocation): string {
  return path.join(path.resolve(scope.homeDir ?? os.homedir()), ...operationPathParts(scope));
}

/** 由账号/环境构造日志目录并拒绝链接或非目录；不把业务ID解释为任意文件路径。 */
export function remoteOperationsDirectory(scope: OperationLocation): string {
  return checkedDirectory(scope, operationPathParts(scope));
}

function checkedDirectory(scope: RemoteOperationScope, parts: string[]): string {
  let current = path.resolve(scope.homeDir ?? os.homedir());
  for (const part of parts) {
    current = path.join(current, part);
    if (existsSync(current) && (lstatSync(current).isSymbolicLink() || !lstatSync(current).isDirectory()))
      return invalid();
  }
  return current;
}

/** 纯ALS检查供宿主避免操作锁→工程锁倒置；不读取或创建磁盘目录。 */
export function isRemoteOperationLockHeld(scope: RemoteOperationScope): boolean {
  return isLocalFileLockHeld(path.join(operationDirectoryPath(scope), '.lock'));
}

/** 同一账号/环境跨工程串行修改日志；不锁远端平台，也不替领域层校验账号是否中途改变。 */
export function withRemoteOperationsLock<T>(scope: OperationLocation, fn: () => T): T {
  return withLocalFileLock(path.join(remoteOperationsDirectory(scope), '.lock'), 'remote-operation', fn);
}

function operationPath(scope: OperationLocation, operationId: string): string {
  if (!z.string().uuid().safeParse(operationId).success) return invalid();
  return path.join(remoteOperationsDirectory(scope), `${operationId}.json`);
}

function inScope(scope: OperationLocation, operation: RemoteOperation): boolean {
  return operation.kind === 'resource-shelf'
    ? scope.resourceShelfId === operation.targetId
    : scope.resourceShelfId === undefined;
}

function snapshot(scope: OperationLocation, operationId: string): RemoteOperationSnapshot {
  const file = operationPath(scope, operationId);
  try {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) return invalid();
    const bytes = readFileSync(file);
    const parsed = operationSchema.safeParse(JSON.parse(bytes.toString('utf8')));
    if (
      !parsed.success ||
      parsed.data.operationId !== operationId ||
      parsed.data.userId !== scope.userId ||
      parsed.data.env !== scope.env ||
      !inScope(scope, parsed.data)
    )
      return invalid();
    return { operation: parsed.data, sha256: hash(bytes) };
  } catch {
    return invalid();
  }
}

/** 坏记录使读取失败并保留；不能过滤掉坏行而误称“没有未决操作”。 */
export function listRemoteOperations(scope: OperationLocation): RemoteOperationSnapshot[] {
  const directory = remoteOperationsDirectory(scope);
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter(
      (name) =>
        name !== '.lock' &&
        (scope.resourceShelfId === undefined || (name !== '.lock.reclaim' && !shelfTemporaryFile.test(name))),
    )
    .sort()
    .map((name) => {
      if (!name.endsWith('.json')) return invalid();
      return snapshot(scope, name.slice(0, -5));
    });
}

/** 枚举目标分区，供批量清理逐个加锁，避免一个资源的坏记录影响其他资源。 */
export function listResourceShelfScopes(scope: RemoteOperationScope): ResourceShelfScope[] {
  const directory = checkedDirectory(scope, shelfAccountPathParts(scope));
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .sort()
    .map((name) => {
      const resourceShelfId = Buffer.from(name, 'hex').toString('ascii');
      if (shelfDirectoryName(resourceShelfId) !== name) return invalid();
      return { ...scope, resourceShelfId };
    });
}

/** 读取此账号与环境下所有资源的上下架记录。 */
export function listResourceShelfOperations(scope: RemoteOperationScope): RemoteOperationSnapshot[] {
  return listResourceShelfScopes(scope).flatMap(listRemoteOperations);
}

/** 请求发送前持久化prepared；上下架按各次尝试独立记账。 */
export function createRemoteOperation(
  scope: OperationLocation,
  intent: RemoteOperationIntent,
): RemoteOperationSnapshot {
  return withRemoteOperationsLock(scope, () => createLocked(scope, intent));
}

/** 内置模块提交未知形状意图时仍走同一严格schema；不开放新kind或跳过串行/重复保护。 */
export function createModuleRemoteOperation(scope: RemoteOperationScope, intent: unknown): RemoteOperationSnapshot {
  return withRemoteOperationsLock(scope, () => createLocked(scope, intent));
}

/** 旧单品计划缺少甲方类型时仍可读，但不能推进、追加回执或清理，避免靠猜类型完成恢复。 */
function itemContractSubjectsKnown(operation: RemoteOperation): boolean {
  return (
    operation.kind !== 'collection-item-add' ||
    Boolean(
      operation.itemAddPlan?.items.every((item) =>
        item.requiredContracts.every((contract) => contract.subjectType === 1 || contract.subjectType === 4),
      ),
    )
  );
}

function createLocked(scope: OperationLocation, intent: unknown): RemoteOperationSnapshot {
  if (!intent || typeof intent !== 'object' || Array.isArray(intent)) return invalid();
  if (Object.prototype.hasOwnProperty.call(intent, 'dependencySynchronization')) return invalid();
  const parsed = operationSchema.safeParse({
    ...intent,
    env: scope.env,
    userId: scope.userId,
    schemaVersion: 1,
    operationId: randomUUID(),
    state: 'prepared',
    createdAt: new Date().toISOString(),
  });
  if (!parsed.success || !inScope(scope, parsed.data)) return invalid();
  const operation = parsed.data;
  if (!itemContractSubjectsKnown(operation)) return invalid();
  const signingKinds = new Set(['dependency-sign', 'exhibit-source-sign', 'collection-item-sign', 'node-source-sign']);
  if (
    operation.kind !== 'resource-shelf' &&
    listRemoteOperations(scope).some(
      ({ operation: existing }) =>
        (existing.kind === operation.kind || (signingKinds.has(existing.kind) && signingKinds.has(operation.kind))) &&
        existing.targetId === operation.targetId &&
        existing.sourceId === operation.sourceId &&
        existing.targetType === operation.targetType,
    )
  ) {
    throw new CliError('此目标已有未决操作，请先只读恢复核验，不能重复发送', 'REMOTE_OPERATION_PENDING');
  }
  mkdirSync(remoteOperationsDirectory(scope), { recursive: true });
  atomicWriteFile(operationPath(scope, operation.operationId), `${JSON.stringify(operation, null, 2)}\n`);
  return snapshot(scope, operation.operationId);
}

function assertSame(scope: OperationLocation, previous: RemoteOperationSnapshot): RemoteOperationSnapshot {
  // 领域层的远端核验可能很慢；收尾时只接受核验前的那份字节，不能清掉后来替换的新记录。
  const current = snapshot(scope, previous.operation.operationId);
  if (current.sha256 !== previous.sha256) {
    throw new CliError('核验期间远端操作记录已变化，已保留新记录', 'REMOTE_OPERATION_CHANGED');
  }
  return current;
}

/** 先将prepared变为sending再允许调用者发请求；崩溃窗口仍按可能已发处理，不自动重试。 */
export function markRemoteOperationSending(
  scope: OperationLocation,
  previous: RemoteOperationSnapshot,
): RemoteOperationSnapshot {
  return withRemoteOperationsLock(scope, () => {
    const current = assertSame(scope, previous);
    if (!itemContractSubjectsKnown(current.operation)) return invalid();
    if (current.operation.state !== 'prepared')
      throw new CliError('此操作已经发送，不能重复发送', 'REMOTE_OPERATION_ALREADY_SENT');
    const next: RemoteOperation = { ...current.operation, state: 'sending' };
    atomicWriteFile(operationPath(scope, next.operationId), `${JSON.stringify(next, null, 2)}\n`);
    return snapshot(scope, next.operationId);
  });
}

/** 仅保存调用者确认来源的数字拒绝回执；网络异常不能伪装成明确拒绝，也不保存异常原文。 */
export function markRemoteOperationRejected(
  scope: OperationLocation,
  previous: RemoteOperationSnapshot,
  rejection: { ret: number; errCode: number },
): RemoteOperationSnapshot {
  return withRemoteOperationsLock(scope, () => {
    const current = assertSame(scope, previous);
    const next = operationSchema.safeParse({ ...current.operation, state: 'rejected', rejection });
    if (current.operation.state !== 'sending' || !next.success) return invalid();
    atomicWriteFile(operationPath(scope, next.data.operationId), `${JSON.stringify(next.data, null, 2)}\n`);
    return snapshot(scope, next.data.operationId);
  });
}

/** 收到合同ID后先落盘再做应用/读回；后续失败时保留这份合同，不能诱导再次签约。 */
export function recordRemoteOperationContract(
  scope: RemoteOperationScope,
  previous: RemoteOperationSnapshot,
  contractId: string,
): RemoteOperationSnapshot {
  return withRemoteOperationsLock(scope, () => {
    const current = assertSame(scope, previous);
    const operation = current.operation;
    if (
      operation.state !== 'sending' ||
      !['exhibit-source-sign', 'collection-item-sign'].includes(operation.kind) ||
      !operation.contractPlan ||
      operation.contractPlan.contractId !== undefined
    )
      return invalid();
    const next = operationSchema.safeParse({ ...operation, contractPlan: { ...operation.contractPlan, contractId } });
    if (!next.success) return invalid();
    atomicWriteFile(operationPath(scope, next.data.operationId), `${JSON.stringify(next.data, null, 2)}\n`);
    return snapshot(scope, next.data.operationId);
  });
}

/** 单品批量响应的完整成功/失败分区只追加一次；不借回执改写原始请求及目标计划。 */
export function recordRemoteOperationItemAddOutcome(
  scope: RemoteOperationScope,
  previous: RemoteOperationSnapshot,
  outcome: ItemAddOutcome,
): RemoteOperationSnapshot {
  return withRemoteOperationsLock(scope, () => {
    const current = assertSame(scope, previous);
    if (
      current.operation.kind !== 'collection-item-add' ||
      current.operation.state !== 'sending' ||
      current.operation.itemAddOutcome !== undefined ||
      !itemContractSubjectsKnown(current.operation)
    )
      return invalid();
    const next = operationSchema.safeParse({ ...current.operation, itemAddOutcome: outcome });
    if (!next.success) return invalid();
    atomicWriteFile(operationPath(scope, next.data.operationId), `${JSON.stringify(next.data, null, 2)}\n`);
    return snapshot(scope, next.data.operationId);
  });
}

/** 合集编辑的可信ACK结果只追加一次；回执绑定原请求摘要，不改写原意图。 */
export function recordExhibitCollectionOutcome(
  scope: RemoteOperationScope,
  previous: RemoteOperationSnapshot,
  outcome: ExhibitCollectionOutcome,
): RemoteOperationSnapshot {
  return withRemoteOperationsLock(scope, () => {
    const current = assertSame(scope, previous);
    if (
      current.operation.kind !== 'exhibit-collection-edit' ||
      current.operation.state !== 'sending' ||
      current.operation.collectionOutcome !== undefined
    )
      return invalid();
    const next = operationSchema.safeParse({ ...current.operation, collectionOutcome: outcome });
    if (!next.success) return invalid();
    atomicWriteFile(operationPath(scope, next.data.operationId), `${JSON.stringify(next.data, null, 2)}\n`);
    return snapshot(scope, next.data.operationId);
  });
}

/** 领域核验后仅删除本次字节匹配的日志；此函数不自行证明远端成功，也不删稿或产物。 */
export function closeRemoteOperation(scope: OperationLocation, previous: RemoteOperationSnapshot): void {
  withRemoteOperationsLock(scope, () => {
    const current = assertSame(scope, previous);
    if (!itemContractSubjectsKnown(current.operation)) return invalid();
    if (current.operation.dependencySynchronization?.changes.some((change) => change.status === 'pending'))
      throw new CliError('远端阶段已确认，但本地依赖授权尚未同步；原记录已保留', 'REMOTE_OPERATION_LOCAL_SYNC_PENDING');
    unlinkSync(operationPath(scope, current.operation.operationId));
  });
}

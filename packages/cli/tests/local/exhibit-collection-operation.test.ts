import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import {
  createModuleRemoteOperation,
  listRemoteOperations,
  markRemoteOperationSending,
  recordExhibitCollectionOutcome,
  remoteOperationsDirectory,
} from '../../src/local/remoteOperations';

const homes: string[] = [];
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function owner() {
  const homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-exhibit-collection-log-'));
  homes.push(homeDir);
  return { homeDir, env: 'test' as const, userId: 7 };
}
afterEach(() => homes.splice(0).forEach((home) => rmSync(home, { recursive: true, force: true })));

describe('节点自建展品合集专用日志', () => {
  it.each([undefined, 'item-relations-v1'])('移除日志proof为%s时保持原字段并可读回', (proof) => {
    const scope = owner();
    const saved = createModuleRemoteOperation(scope, {
      kind: 'exhibit-collection-edit',
      targetType: 2,
      targetId: 'collection',
      sourceId: '12',
      policyIds: [],
      previousIds: [],
      requestSha256: 'a'.repeat(64),
      previousStateSha256: 'b'.repeat(64),
      desiredStateSha256: 'c'.repeat(64),
      collectionAction: 'remove',
      collectionSelectionIds: [],
      ...(proof === undefined ? {} : { collectionProof: proof }),
    });
    expect(listRemoteOperations(scope)).toEqual([saved]);
    expect(Object.hasOwn(saved.operation, 'collectionProof')).toBe(proof !== undefined);
    expect(saved.operation.collectionProof).toBe(proof);
  });

  it.each(['add', 'move', 'quick', 'direction', 'rules'])('非移除动作%s不得携带关系证明标记', (action) => {
    const scope = owner();
    expect(() =>
      createModuleRemoteOperation(scope, {
        kind: 'exhibit-collection-edit',
        targetType: 2,
        targetId: 'collection',
        sourceId: '12',
        policyIds: [],
        previousIds: [],
        requestSha256: 'a'.repeat(64),
        previousStateSha256: 'b'.repeat(64),
        desiredStateSha256: 'c'.repeat(64),
        collectionAction: action,
        collectionSelectionIds: action === 'add' ? ['member'] : [],
        collectionProof: 'item-relations-v1',
      }),
    ).toThrowError(expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }));
    expect(listRemoteOperations(scope)).toEqual([]);
  });

  it.each(['dependency-sign', 'node-info', 'exhibit-edit'])('旧kind %s不得借关系标记扩大接受域', (kind) => {
    const scope = owner();
    const intent = {
      kind,
      targetType: kind === 'dependency-sign' ? 1 : 2,
      targetId: kind === 'node-info' ? '12' : 'target',
      sourceId: '12',
      policyIds: kind === 'dependency-sign' ? ['policy'] : [],
      previousIds: [],
      requestSha256: 'a'.repeat(64),
      ...(kind === 'dependency-sign'
        ? {}
        : { previousStateSha256: 'b'.repeat(64), desiredStateSha256: 'c'.repeat(64) }),
      ...(kind === 'exhibit-edit' ? { editAction: 'info' } : {}),
    };
    // 对照先证明旧形状本身合法，防止其它缺字段掩盖标记越界。
    expect(createModuleRemoteOperation(scope, intent).operation.kind).toBe(kind);
    expect(() =>
      createModuleRemoteOperation(scope, {
        ...intent,
        ...(kind === 'node-info' ? { targetId: '13', sourceId: '13' } : { targetId: 'other-target' }),
        collectionProof: 'item-relations-v1',
      }),
    ).toThrowError(expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }));
    expect(listRemoteOperations(scope)).toHaveLength(1);
  });

  it.each(['item-relations-v2', '', null])('移除不得接受未知proof %s', (proof) => {
    const scope = owner();
    expect(() =>
      createModuleRemoteOperation(scope, {
        kind: 'exhibit-collection-edit',
        targetType: 2,
        targetId: 'collection',
        sourceId: '12',
        policyIds: [],
        previousIds: [],
        requestSha256: 'a'.repeat(64),
        previousStateSha256: 'b'.repeat(64),
        desiredStateSha256: 'c'.repeat(64),
        collectionAction: 'remove',
        collectionSelectionIds: [],
        collectionProof: proof,
      }),
    ).toThrowError(expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }));
    expect(listRemoteOperations(scope)).toEqual([]);
  });

  it('创建意图独立于授权创建，节点范围和完整白名单写体可持久化', () => {
    const scope = owner();
    const plan = {
      nodeId: 12,
      presentableName: 'my-collection',
      presentableTitle: '节点合集',
      resourceTypeCode: 'RTC',
    };
    const result = createModuleRemoteOperation(scope, {
      kind: 'exhibit-collection-create',
      targetType: 2,
      targetId: '12',
      sourceId: '12',
      policyIds: [],
      previousIds: [],
      requestSha256: hash(plan),
      collectionCreatePlan: plan,
    });
    expect(result.operation.kind).toBe('exhibit-collection-create');
    const otherPlan = { ...plan, nodeId: 13 };
    expect(() =>
      createModuleRemoteOperation(scope, {
        kind: 'exhibit-collection-create',
        targetType: 2,
        targetId: '13',
        sourceId: '13',
        policyIds: [],
        previousIds: [],
        requestSha256: hash(otherPlan),
        collectionCreatePlan: otherPlan,
        collectionProof: 'item-relations-v1',
      }),
    ).toThrowError(expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }));
    expect(listRemoteOperations(scope)).toEqual([result]);
  });

  it('ACK只能追加到对应sending编辑记录，原请求和预期不可被改写', () => {
    const scope = owner();
    const prepared = createModuleRemoteOperation(scope, {
      kind: 'exhibit-collection-edit',
      targetType: 2,
      targetId: 'my-collection',
      sourceId: '12',
      policyIds: [],
      previousIds: [],
      requestSha256: 'a'.repeat(64),
      previousStateSha256: 'b'.repeat(64),
      desiredStateSha256: 'c'.repeat(64),
      collectionAction: 'add',
      collectionSelectionIds: ['new-a', 'new-b'],
    });
    const outcome = { requestSha256: 'a'.repeat(64), expectedStateSha256: 'd'.repeat(64), failedIds: ['new-b'] };
    expect(() => recordExhibitCollectionOutcome(scope, prepared, outcome)).toThrow();
    const sending = markRemoteOperationSending(scope, prepared);
    expect(() =>
      recordExhibitCollectionOutcome(scope, sending, { ...outcome, requestSha256: 'f'.repeat(64) }),
    ).toThrow();
    expect(() => recordExhibitCollectionOutcome(scope, sending, { ...outcome, failedIds: ['not-selected'] })).toThrow();
    const saved = recordExhibitCollectionOutcome(scope, sending, outcome);
    expect(saved.operation).toMatchObject({
      requestSha256: 'a'.repeat(64),
      desiredStateSha256: 'c'.repeat(64),
      collectionOutcome: outcome,
    });
    expect(() => recordExhibitCollectionOutcome(scope, saved, outcome)).toThrow();
    expect(() => recordExhibitCollectionOutcome(scope, sending, outcome)).toThrowError(
      expect.objectContaining({ code: 'REMOTE_OPERATION_CHANGED' }),
    );
    const file = path.join(remoteOperationsDirectory(scope), `${saved.operation.operationId}.json`);
    expect(JSON.parse(readFileSync(file, 'utf8')).collectionOutcome).toEqual(outcome);
  });

  it.each(['dependency-sign', 'exhibit-edit', 'exhibit-create'])('旧kind %s不能携带自建合集计划扩大接受域', (kind) => {
    const scope = owner();
    expect(() =>
      createModuleRemoteOperation(scope, {
        kind,
        targetType: 2,
        targetId: '12',
        sourceId: '12',
        policyIds: [],
        previousIds: [],
        requestSha256: 'a'.repeat(64),
        previousStateSha256: 'b'.repeat(64),
        desiredStateSha256: 'c'.repeat(64),
        collectionAction: 'quick',
        collectionSelectionIds: [],
      }),
    ).toThrowError(expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }));
    expect(listRemoteOperations(scope)).toEqual([]);
  });
});

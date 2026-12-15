import { describe, expect, it } from 'vitest';
import { isExhibitRecoveryOperation, isNodeRecoveryKind, operationNodeId } from '../../src/domain/node/pending';
import type { RemoteOperation } from '../../src/local/remoteOperations';

// 分类只消费既有磁盘读模型；不把用于分类的合成对象当成通过日志校验的完整记录。
const operation = (kind: RemoteOperation['kind'], targetType: 1 | 2 | 4, targetId = '12', sourceId = '13') =>
  ({ kind, targetType, targetId, sourceId }) as RemoteOperation;

describe('节点整体操作的恢复归属', () => {
  it.each(['node-create', 'node-info', 'node-access', 'node-delete'] as const)('%s只属于节点恢复', (kind) => {
    expect(isNodeRecoveryKind(kind)).toBe(true);
    expect(isExhibitRecoveryOperation(operation(kind, 2))).toBe(false);
  });

  it.each(['exhibit-policy', 'exhibit-shelf', 'exhibit-edit', 'node-source-sign', 'exhibit-source-sign'] as const)(
    '%s保留原展品恢复范围',
    (kind) => {
      expect(isNodeRecoveryKind(kind)).toBe(false);
      expect(isExhibitRecoveryOperation(operation(kind, 2))).toBe(true);
    },
  );

  it('作者依赖和合集操作不进入节点展品恢复，节点创建尚无节点范围', () => {
    expect(isExhibitRecoveryOperation(operation('exhibit-create', 2))).toBe(false);
    expect(operationNodeId(operation('exhibit-create', 2))).toBeNull();
    expect(isExhibitRecoveryOperation(operation('dependency-sign', 2))).toBe(false);
    expect(isExhibitRecoveryOperation(operation('collection-item-auth', 4))).toBe(false);
    expect(operationNodeId(operation('node-create', 2))).toBeNull();
    expect(operationNodeId(operation('dependency-sign', 1))).toBeNull();
  });

  it('创建/来源签约取target节点，其它节点及展品操作取source节点', () => {
    for (const kind of ['node-source-sign', 'exhibit-source-sign'] as const)
      expect(operationNodeId(operation(kind, 2))).toBe(12);
    for (const kind of [
      'node-info',
      'node-access',
      'node-delete',
      'exhibit-edit',
      'exhibit-policy',
      'exhibit-shelf',
    ] as const)
      expect(operationNodeId(operation(kind, 2))).toBe(13);
    expect(() => operationNodeId(operation('exhibit-edit', 2, 'exhibit', 'not-a-node'))).toThrowError(
      expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }),
    );
  });
});

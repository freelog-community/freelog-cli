import { describe, it, expect } from 'vitest';
import { operationNodeId } from '../../../src/domain/node/pending';
import type { RemoteOperation } from '../../../src/local/remoteOperations';

describe('node-wide exhibit pending scope', () => {
  const intent = (kind: string, targetId: string, sourceId: string) =>
    ({ kind, targetId, sourceId, targetType: 2 }) as RemoteOperation;
  it('creation and node signing pin the node in targetId', () => {
    expect(operationNodeId(intent('exhibit-create', '12', 'resource'))).toBeNull();
    expect(operationNodeId(intent('node-source-sign', '12', 'resource'))).toBe(12);
    expect(operationNodeId(intent('exhibit-source-sign', '12', 'resource'))).toBe(12);
  });
  it('old policy/shelf and new edit records use their persisted node sourceId', () => {
    for (const kind of ['exhibit-policy', 'exhibit-shelf', 'exhibit-edit', 'node-info'])
      expect(operationNodeId(intent(kind, 'exhibit-b', '12'))).toBe(12);
  });
  it('unreliable node scope fails closed, author operations do not collide', () => {
    expect(() => operationNodeId(intent('exhibit-edit', 'exhibit', 'not-node'))).toThrow();
    expect(operationNodeId({ ...intent('dependency-sign', 'resource', 'dependency'), targetType: 1 })).toBeNull();
  });
});

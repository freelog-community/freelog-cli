import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  closeRemoteOperation,
  createRemoteOperation,
  listRemoteOperations,
  markRemoteOperationSending,
  remoteOperationsDirectory,
  withRemoteOperationsLock,
  type RemoteOperationIntent,
} from '../../src/local/remoteOperations';

const homes: string[] = [];
function owner() {
  const homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-remote-operation-'));
  homes.push(homeDir);
  return { homeDir, env: 'dev' as const, userId: 17 };
}
const intent = {
  kind: 'dependency-sign' as const,
  targetId: 'resource-owner',
  targetType: 1 as const,
  sourceId: 'source',
  policyIds: ['policy'],
  previousIds: ['old-contract'],
  requestSha256: 'a'.repeat(64),
};
afterEach(() => homes.splice(0).forEach((home) => rmSync(home, { recursive: true, force: true })));

describe('账号级远端操作记录', () => {
  const policyAdd = {
    kind: 'exhibit-policy' as const,
    targetId: 'exhibit',
    targetType: 2 as const,
    sourceId: '12',
    policyIds: [],
    previousIds: [],
    requestSha256: 'a'.repeat(64),
    policyAction: 'add' as const,
    name: '原文策略',
    policyTextSha256: 'b'.repeat(64),
  };

  it('原文比较标记仅扩展展品新增策略，旧记录无标记仍可按原样读取', () => {
    const scope = owner();
    const exact = createRemoteOperation(scope, { ...policyAdd, policyTextComparison: 'exact' });
    expect(listRemoteOperations(scope)).toEqual([exact]);
    expect(exact.operation).toMatchObject({ policyTextComparison: 'exact', schemaVersion: 1 });
    const legacy = createRemoteOperation(scope, { ...policyAdd, targetId: 'legacy-exhibit' });
    expect(listRemoteOperations(scope)).toContainEqual(legacy);
    expect(legacy.operation).not.toHaveProperty('policyTextComparison');
  });

  it.each([
    { ...intent },
    { ...policyAdd, policyAction: 'set' as const, policyIds: ['policy'], policyStatus: 0 as const },
    { ...policyAdd, kind: 'exhibit-shelf' as const, onlineStatus: 0 as const },
    { ...policyAdd, policyAction: undefined },
  ])('其他意图不能携带原文比较模式 %#', (otherIntent) => {
    const scope = owner();
    // 故意损坏的输入进入原运行期边界；新写入类型不再允许构造这些跨kind组合。
    expect(() =>
      createRemoteOperation(scope, {
        ...otherIntent,
        policyTextComparison: 'exact',
      } as unknown as RemoteOperationIntent),
    ).toThrowError(expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }));
    expect(listRemoteOperations(scope)).toEqual([]);
  });

  it('未知正文比较模式为坏记录，拒绝恢复并保留原始文件', () => {
    const scope = owner();
    const snapshot = createRemoteOperation(scope, policyAdd);
    const file = path.join(remoteOperationsDirectory(scope), `${snapshot.operation.operationId}.json`);
    const bytes = JSON.stringify({ ...snapshot.operation, policyTextComparison: 'trim-everything' });
    writeFileSync(file, bytes);
    expect(() => listRemoteOperations(scope)).toThrowError(
      expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }),
    );
    expect(readFileSync(file, 'utf8')).toBe(bytes);
  });

  it('账号与环境隔离，记录不进入版本稿，只有显式发送后才标记sending', () => {
    const scope = owner();
    const prepared = withRemoteOperationsLock(scope, () => createRemoteOperation(scope, intent));
    expect(prepared.operation.state).toBe('prepared');
    expect(listRemoteOperations({ ...scope, env: 'test' })).toEqual([]);
    expect(listRemoteOperations({ ...scope, userId: 18 })).toEqual([]);
    const sending = withRemoteOperationsLock(scope, () => markRemoteOperationSending(scope, prepared));
    expect(sending.operation.state).toBe('sending');
    expect(listRemoteOperations(scope)).toEqual([sending]);
    expect(JSON.stringify(sending.operation)).not.toMatch(/token|cookie|password|versionRange/i);
  });

  it('同账号目标已有未决操作时不覆盖；另一个来源可以单独记录', () => {
    const scope = owner();
    const first = createRemoteOperation(scope, intent);
    expect(() => createRemoteOperation(scope, intent)).toThrowError(/未决/);
    const second = createRemoteOperation(scope, { ...intent, sourceId: 'another-source' });
    expect(first.operation.operationId).not.toBe(second.operation.operationId);
    expect(listRemoteOperations(scope)).toHaveLength(2);
  });

  it('核验期间记录被替换时不得发送、删除或关闭新记录', () => {
    const scope = owner();
    const snapshot = createRemoteOperation(scope, intent);
    const file = path.join(remoteOperationsDirectory(scope), `${snapshot.operation.operationId}.json`);
    writeFileSync(file, JSON.stringify({ ...snapshot.operation, createdAt: '2026-10-29T00:00:00.000Z' }));
    expect(() => markRemoteOperationSending(scope, snapshot)).toThrowError(/变化/);
    expect(() => closeRemoteOperation(scope, snapshot)).toThrowError(/变化/);
    expect(readFileSync(file, 'utf8')).toContain('2026-10-29');
  });

  it('损坏记录阻止创建与恢复，不以过滤坏行造成可重复签约', () => {
    const scope = owner();
    const snapshot = createRemoteOperation(scope, intent);
    const file = path.join(remoteOperationsDirectory(scope), `${snapshot.operation.operationId}.json`);
    writeFileSync(file, '{broken');
    expect(() => listRemoteOperations(scope)).toThrowError(/记录/);
    expect(() => createRemoteOperation(scope, { ...intent, sourceId: 'other' })).toThrowError(/记录/);
  });

  it('关闭只删除精确记录，不触碰同账号其他记录或用户的稿', () => {
    const scope = owner();
    const first = createRemoteOperation(scope, intent);
    const second = createRemoteOperation(scope, { ...intent, sourceId: 'second' });
    writeFileSync(path.join(scope.homeDir, 'user-draft.json'), 'preserved');
    closeRemoteOperation(scope, first);
    expect(listRemoteOperations(scope)).toEqual([second]);
    expect(readFileSync(path.join(scope.homeDir, 'user-draft.json'), 'utf8')).toBe('preserved');
  });

  it('同账号异步链互斥；跨账号不共享锁', async () => {
    const scope = owner();
    let release!: () => void;
    const running = withRemoteOperationsLock(scope, () => new Promise<void>((resolve) => (release = resolve)));
    expect(() => withRemoteOperationsLock(scope, () => undefined)).toThrowError(
      expect.objectContaining({ code: 'PROJECT_LOCKED' }),
    );
    expect(withRemoteOperationsLock({ ...scope, userId: 18 }, () => 'ok')).toBe('ok');
    release();
    await running;
    expect(withRemoteOperationsLock(scope, () => 'released')).toBe('released');
  });
});

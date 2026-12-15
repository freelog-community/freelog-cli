import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  closeRemoteOperation,
  createRemoteOperation,
  listRemoteOperations,
  markRemoteOperationSending,
  type RemoteOperationIntent,
} from '../../src/local/remoteOperations';

const homes: string[] = [];
function owner() {
  const homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-node-info-operation-'));
  homes.push(homeDir);
  return { homeDir, env: 'dev' as const, userId: 17 };
}
afterEach(() => homes.splice(0).forEach((home) => rmSync(home, { recursive: true, force: true })));

const nodeInfo = {
  kind: 'node-info' as const,
  targetId: '12',
  targetType: 2 as const,
  sourceId: '12',
  policyIds: [],
  previousIds: [],
  requestSha256: 'a'.repeat(64),
  previousStateSha256: 'b'.repeat(64),
  desiredStateSha256: 'c'.repeat(64),
};
const themeUse = {
  ...nodeInfo,
  kind: 'exhibit-edit' as const,
  targetId: 'target-theme',
  editAction: 'theme-use' as const,
};

describe('node-info与theme-use意图的明确边界', () => {
  it('节点资料保留prepared/sending和独立摘要，关闭只处理本账号环境的目标记录', () => {
    const scope = owner();
    const prepared = createRemoteOperation(scope, nodeInfo);
    expect(prepared.operation).toMatchObject({ ...nodeInfo, state: 'prepared', userId: 17, env: 'dev' });
    const sending = markRemoteOperationSending(scope, prepared);
    expect(listRemoteOperations(scope)).toEqual([sending]);
    expect(listRemoteOperations({ ...scope, env: 'test' })).toEqual([]);
    closeRemoteOperation(scope, sending);
    expect(listRemoteOperations(scope)).toEqual([]);
  });

  it.each([
    ['另一节点source', { sourceId: '13' }],
    ['非节点target', { targetId: 'node-name' }],
    ['非规范数值节点', { targetId: '012', sourceId: '012' }],
    ['不安全数值节点', { targetId: '9007199254740992', sourceId: '9007199254740992' }],
    ['错误主体', { targetType: 1 }],
    ['携带签约策略', { policyIds: ['policy'] }],
    ['携带旧展品', { previousIds: ['old-theme'] }],
    ['缺少前态', { previousStateSha256: undefined }],
    ['缺少目标态', { desiredStateSha256: undefined }],
    ['混入展品动作', { editAction: 'info' }],
    ['混入策略正文', { policyTextSha256: 'd'.repeat(64) }],
    ['混入节点创建计划', { nodePlan: { nodeTitle: '标题', nodeName: 'name', nodeDomain: 'domain' } }],
  ])('node-info拒绝%s，不创建可发送记录', (_label, change) => {
    const scope = owner();
    expect(() => createRemoteOperation(scope, { ...nodeInfo, ...change } as RemoteOperationIntent)).toThrowError(
      expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }),
    );
    expect(listRemoteOperations(scope)).toEqual([]);
  });

  it.each([{ previousIds: [] }, { previousIds: ['old-theme'] }])(
    'theme-use只记录零或一个旧主题：%j',
    ({ previousIds }) => {
      const scope = owner();
      const saved = createRemoteOperation(scope, { ...themeUse, previousIds });
      expect(saved.operation).toMatchObject({ targetId: 'target-theme', sourceId: '12', previousIds });
    },
  );

  it.each([
    ['多个旧主题', { previousIds: ['old-theme', 'another-theme'] }],
    ['节点来源不可信', { sourceId: 'node-name' }],
    ['携带策略选择', { policyIds: ['policy'] }],
    ['混入上下架字段', { onlineStatus: 1 }],
    ['混入版本字段', { version: '1.0.0' }],
  ])('theme-use拒绝%s，不把坏记录交给恢复器', (_label, change) => {
    const scope = owner();
    expect(() => createRemoteOperation(scope, { ...themeUse, ...change } as RemoteOperationIntent)).toThrowError(
      expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }),
    );
    expect(listRemoteOperations(scope)).toEqual([]);
  });
});

import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createNode, recoverNodeCreation } from '../../../src/domain/node/create';
import { loginAccount } from '../../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { headlessPrompts } from '../../../src/core/headlessInteraction';
import { workspaceAuthPath, writeAuth } from '../../../src/local/auth';
import { ApiResponseError } from '../../../src/platform/api';
import {
  createRemoteOperation,
  listRemoteOperations,
  markRemoteOperationRejected,
  markRemoteOperationSending,
} from '../../../src/local/remoteOperations';

let homeDir: string;
const ok = (data: unknown) => ({ ret: 0, errCode: 0, data });
const node = (id: number) => ({
  nodeId: id,
  ownerUserId: 7,
  status: 1,
  nodeTitle: 'Title',
  nodeName: 'myNode',
  nodeDomain: 'my-node',
});
const input = () => ({
  cwd: homeDir,
  homeDir,
  title: 'Title',
  name: 'myNode',
  domain: 'my-node',
  confirmCreate: 'myNode',
});
function fixture(count = 0) {
  let created: ReturnType<typeof node> | null = null;
  const rows = Array.from({ length: count }, (_, i) => ({
    ...node(i + 1),
    nodeName: `old${i}`,
    nodeDomain: `old-${i}`,
  }));
  const nodeList = vi.fn(async () => ok({ dataList: rows, totalItem: rows.length }));
  const nodeDetails = vi.fn(async (_params: Record<string, unknown>) => ok(created));
  const nodeCreate = vi.fn(async (_params: Record<string, unknown>) => {
    created = node(99);
    return ok(created);
  });
  return {
    apis: { nodeList, nodeDetails, nodeCreate },
    setCreated: (value: ReturnType<typeof node>) => {
      created = value;
    },
  };
}
function useEnv(env: 'prod' | 'test') {
  applyCliEnv({ flag: env });
  writeAuth(workspaceAuthPath(homeDir), { env, userId: 7, loginName: 'synthetic', token: 'synthetic' });
}
beforeEach(() => {
  homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-node-create-'));
  useEnv('test');
});
afterEach(() => {
  rmSync(homeDir, { recursive: true, force: true });
  resetEnvForTests();
});

it.each([0, 1, 2])('本人已有%d个节点时显式确认后只提交三字段一次', async (count) => {
  const f = fixture(count);
  expect(await createNode({ ...input(), apis: f.apis })).toMatchObject(node(99));
  expect(f.apis.nodeCreate).toHaveBeenCalledExactlyOnceWith({
    nodeTitle: 'Title',
    nodeName: 'myNode',
    nodeDomain: 'my-node',
  });
  expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
});
it.each(['prod', 'test'] as const)('%s 有三个节点时不可再创建', async (env) => {
  useEnv(env);
  const f = fixture(3);
  await expect(createNode({ ...input(), apis: f.apis })).rejects.toMatchObject({ code: 'NODE_QUOTA_EXCEEDED' });
  expect(f.apis.nodeCreate).not.toHaveBeenCalled();
});

it('UE10：节点明确拒绝保留后端原因、原拒绝记录及恢复入口，不自动重发', async () => {
  const f = fixture();
  f.apis.nodeCreate.mockRejectedValueOnce(
    new ApiResponseError(
      'synthetic',
      {
        ret: 0,
        errCode: 2,
        msg: '此账号不能创建更多节点',
        data: null,
      },
      2,
    ),
  );
  await expect(createNode({ ...input(), apis: f.apis })).rejects.toMatchObject({
    code: 'NODE_CREATE_REJECTED',
    message: expect.stringContaining('此账号不能创建更多节点'),
  });
  const [record] = listRemoteOperations({ env: 'test', userId: 7, homeDir });
  expect(record.operation).toMatchObject({ state: 'rejected', rejection: { ret: 0, errCode: 2 } });
  expect(f.apis.nodeCreate).toHaveBeenCalledOnce();
});
it.each([
  ['prod', undefined],
  ['test', 'another'],
] as const)('%s 的通用 yes 不能替代专用确认：%s', async (env, confirmCreate) => {
  useEnv(env);
  const f = fixture();
  await expect(createNode({ ...input(), confirmCreate, yes: true, apis: f.apis })).rejects.toMatchObject({
    code: 'NODE_CREATE_CONFIRM_REQUIRED',
  });
  expect(f.apis.nodeCreate).not.toHaveBeenCalled();
});
it('交互确认默认取消，且取消无远端写入', async () => {
  const f = fixture(),
    confirmQuestion = vi.fn(async (_message: string, _defaultYes?: boolean) => false);
  await expect(
    createNode({
      ...input(),
      confirmCreate: undefined,
      apis: f.apis,
      prompts: { ...headlessPrompts, isInteractive: () => true, confirmQuestion },
    }),
  ).rejects.toThrow();
  expect(confirmQuestion.mock.calls[0]?.[1]).toBe(false);
  expect(f.apis.nodeCreate).not.toHaveBeenCalled();
});
it.each([
  { title: '' },
  { title: 'x'.repeat(101) },
  { name: 'x', confirmCreate: 'x' },
  { name: 'a/b', confirmCreate: 'a/b' },
  { domain: 'abc' },
  { domain: '-abcd' },
  { domain: 'ab_cd' },
  { domain: 'a'.repeat(25) },
])('字段不合法时不创建：%j', async (patch) => {
  const f = fixture();
  await expect(createNode({ ...input(), ...patch, apis: f.apis })).rejects.toThrow();
  expect(f.apis.nodeCreate).not.toHaveBeenCalled();
});
it('列表失败信封不能当零节点', async () => {
  const f = fixture();
  f.apis.nodeList.mockResolvedValue({ ret: 1, errCode: 42, data: { dataList: [], totalItem: 0 } });
  await expect(createNode({ ...input(), apis: f.apis })).rejects.toThrow();
  expect(f.apis.nodeCreate).not.toHaveBeenCalled();
});
it('节点标识不接受SDK正则字符类误含的竖线，且不提交创建', async () => {
  const f = fixture();
  await expect(createNode({ ...input(), name: 'my|Node', confirmCreate: 'my|Node', apis: f.apis })).rejects.toThrow();
  expect(f.apis.nodeCreate).not.toHaveBeenCalled();
  expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
});
it('专用确认预览明确三节点名额及删除不可恢复且不承诺名额返还，取消零写', async () => {
  const f = fixture();
  const warn = vi.fn();
  const confirmQuestion = vi.fn(async (_message: string, _defaultYes?: boolean) => false);
  await expect(
    createNode({
      ...input(),
      confirmCreate: undefined,
      apis: f.apis,
      reporter: { log: vi.fn(), warn, error: vi.fn() },
      prompts: { ...headlessPrompts, isInteractive: () => true, confirmQuestion },
    }),
  ).rejects.toMatchObject({ code: 'CANCELLED' });
  const preview = warn.mock.calls.map(([message]) => String(message)).join('\n');
  expect(preview).toContain('每人最多3个节点');
  expect(preview).toContain('删除不可恢复且不承诺名额返还');
  expect(confirmQuestion.mock.calls[0]?.[1]).toBe(false);
  expect(f.apis.nodeCreate).not.toHaveBeenCalled();
  expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
});
it('占用查询失败不能当未占用', async () => {
  const f = fixture();
  f.apis.nodeDetails.mockResolvedValue({ ret: 1, errCode: 42, data: null });
  await expect(createNode({ ...input(), apis: f.apis })).rejects.toThrow();
  expect(f.apis.nodeCreate).not.toHaveBeenCalled();
});
it('占用节点不得静默随机改名', async () => {
  const f = fixture();
  f.setCreated(node(99));
  await expect(createNode({ ...input(), apis: f.apis })).rejects.toThrow();
  expect(f.apis.nodeCreate).not.toHaveBeenCalled();
});
it('确认后名额变化须停止', async () => {
  const f = fixture();
  f.apis.nodeList.mockResolvedValueOnce(ok({ dataList: [], totalItem: 0 }));
  f.apis.nodeList.mockResolvedValue(ok({ dataList: [node(1), node(2), node(3)], totalItem: 3 }));
  await expect(createNode({ ...input(), apis: f.apis })).rejects.toThrow();
  expect(f.apis.nodeCreate).not.toHaveBeenCalled();
});
it('交互Ctrl+C无写入', async () => {
  const f = fixture();
  await expect(
    createNode({
      ...input(),
      confirmCreate: undefined,
      apis: f.apis,
      prompts: {
        ...headlessPrompts,
        isInteractive: () => true,
        confirmQuestion: async () => {
          throw new Error('synthetic cancel');
        },
      },
    }),
  ).rejects.toThrow();
  expect(f.apis.nodeCreate).not.toHaveBeenCalled();
});
it('确认期间切换环境须停止', async () => {
  const f = fixture();
  await expect(
    createNode({
      ...input(),
      confirmCreate: undefined,
      apis: f.apis,
      prompts: {
        ...headlessPrompts,
        isInteractive: () => true,
        confirmQuestion: async () => {
          applyCliEnv({ flag: 'dev' });
          return true;
        },
      },
    }),
  ).rejects.toThrow();
  expect(f.apis.nodeCreate).not.toHaveBeenCalled();
});
it('确认期间切换账号须停止', async () => {
  const f = fixture();
  await expect(
    createNode({
      ...input(),
      confirmCreate: undefined,
      apis: f.apis,
      prompts: {
        ...headlessPrompts,
        isInteractive: () => true,
        confirmQuestion: async () => {
          await loginAccount({
            cwd: homeDir,
            homeDir,
            loginName: 'synthetic-other',
            password: 'synthetic',
            loginApi: async () => ({
              ret: 0,
              errCode: 0,
              data: { userId: 8, username: 'synthetic-other', token: 'synthetic' },
            }),
          });
          return true;
        },
      },
    }),
  ).rejects.toThrow();
  expect(f.apis.nodeCreate).not.toHaveBeenCalled();
});
it('提交三字段会trim且域名前缀转小写', async () => {
  const f = fixture();
  await createNode({ ...input(), title: ' Title ', name: ' myNode ', domain: ' MY-NODE ', apis: f.apis });
  expect(f.apis.nodeCreate).toHaveBeenCalledExactlyOnceWith({
    nodeTitle: 'Title',
    nodeName: 'myNode',
    nodeDomain: 'my-node',
  });
});
it('成功信封不能替代精确读回owner核对', async () => {
  const f = fixture();
  f.apis.nodeCreate.mockImplementation(async () => {
    f.apis.nodeDetails.mockResolvedValue(ok({ ...node(99), ownerUserId: 8 }));
    return ok(node(99));
  });
  await expect(createNode({ ...input(), apis: f.apis })).rejects.toThrow();
  expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toHaveLength(1);
});
it('已有节点ID不能被当作新节点成功', async () => {
  const f = fixture(1);
  f.apis.nodeCreate.mockImplementation(async () => {
    f.setCreated(node(1));
    return ok(node(1));
  });
  await expect(createNode({ ...input(), apis: f.apis })).rejects.toThrow();
  expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toHaveLength(1);
});
it.each(['domain', 'dual-id'] as const)('双查询不一致必须保留未知：%s', async (fault) => {
  const f = fixture();
  f.apis.nodeCreate.mockImplementation(async () => {
    f.apis.nodeDetails.mockImplementation(async (params) =>
      ok(
        'nodeDomain' in params
          ? { ...node(fault === 'dual-id' ? 100 : 99), nodeDomain: fault === 'domain' ? 'wrong-domain' : 'my-node' }
          : node(99),
      ),
    );
    return ok(node(99));
  });
  await expect(createNode({ ...input(), apis: f.apis })).rejects.toThrow();
  expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toHaveLength(1);
});
it.each(['prepared', 'rejected'] as const)('显式收尾%s记录不发送创建', async (state) => {
  const f = fixture();
  const scope = { env: 'test' as const, userId: 7, homeDir };
  let record = createRemoteOperation(scope, {
    kind: 'node-create',
    targetType: 2,
    targetId: 'node-create',
    sourceId: '7',
    policyIds: [],
    previousIds: [],
    requestSha256: createHash('sha256')
      .update(JSON.stringify({ nodeTitle: 'Title', nodeName: 'myNode', nodeDomain: 'my-node' }))
      .digest('hex'),
    nodePlan: { nodeTitle: 'Title', nodeName: 'myNode', nodeDomain: 'my-node' },
  });
  if (state === 'rejected') {
    record = markRemoteOperationSending(scope, record);
    record = markRemoteOperationRejected(scope, record, { ret: 1, errCode: 42 });
  }
  await recoverNodeCreation({ ...input(), apis: f.apis, operationId: record.operation.operationId });
  expect(listRemoteOperations(scope)).toHaveLength(1);
  await recoverNodeCreation({
    ...input(),
    apis: f.apis,
    operationId: record.operation.operationId,
    apply: true,
    yes: true,
  });
  expect(listRemoteOperations(scope)).toHaveLength(0);
  expect(f.apis.nodeCreate).not.toHaveBeenCalled();
});
it('apply缺yes不可清记录', async () => {
  const f = fixture();
  f.apis.nodeCreate.mockRejectedValue(new Error('synthetic timeout'));
  await expect(createNode({ ...input(), apis: f.apis })).rejects.toThrow();
  const scope = { env: 'test' as const, userId: 7, homeDir };
  const operationId = listRemoteOperations(scope)[0].operation.operationId;
  await expect(recoverNodeCreation({ ...input(), operationId, apply: true, apis: f.apis })).rejects.toThrow();
  expect(listRemoteOperations(scope)).toHaveLength(1);
});
it('实际创建明确拒绝写rejected，恢复收尾不会重发', async () => {
  const f = fixture();
  f.apis.nodeCreate.mockResolvedValue({ ret: 1, errCode: 42, data: null });
  await expect(createNode({ ...input(), apis: f.apis })).rejects.toMatchObject({ code: 'NODE_CREATE_REJECTED' });
  const scope = { env: 'test' as const, userId: 7, homeDir };
  const record = listRemoteOperations(scope)[0];
  expect(record.operation).toMatchObject({ state: 'rejected', rejection: { ret: 1, errCode: 42 } });
  await recoverNodeCreation({
    ...input(),
    apis: f.apis,
    operationId: record.operation.operationId,
    apply: true,
    yes: true,
  });
  expect(listRemoteOperations(scope)).toEqual([]);
  expect(f.apis.nodeCreate).toHaveBeenCalledTimes(1);
});
it('未知请求查无结果仍保留，apply也不能POST', async () => {
  const f = fixture();
  f.apis.nodeCreate.mockRejectedValue(new Error('synthetic timeout'));
  await expect(createNode({ ...input(), apis: f.apis })).rejects.toThrow();
  const scope = { env: 'test' as const, userId: 7, homeDir };
  const operationId = listRemoteOperations(scope)[0].operation.operationId;
  await recoverNodeCreation({ ...input(), operationId, apply: true, yes: true, apis: f.apis });
  expect(listRemoteOperations(scope)).toHaveLength(1);
  expect(f.apis.nodeCreate).toHaveBeenCalledTimes(1);
});
it.each(['prod', 'test'] as const)('%s 创建超时保留操作且跨 cwd 阻止再创建，恢复不发送 POST', async (env) => {
  useEnv(env);
  const f = fixture();
  f.apis.nodeCreate.mockRejectedValue(new Error('synthetic timeout'));
  await expect(createNode({ ...input(), apis: f.apis })).rejects.toThrow();
  const scope = { env, userId: 7, homeDir };
  const records = listRemoteOperations(scope);
  expect(records).toHaveLength(1);
  await expect(createNode({ ...input(), cwd: path.join(homeDir, 'another'), apis: f.apis })).rejects.toThrow();
  expect(f.apis.nodeCreate).toHaveBeenCalledTimes(1);
  f.setCreated(node(99));
  await recoverNodeCreation({ ...input(), operationId: records[0].operation.operationId, apis: f.apis });
  expect(listRemoteOperations(scope)).toHaveLength(1);
  await recoverNodeCreation({
    ...input(),
    operationId: records[0].operation.operationId,
    apply: true,
    yes: true,
    apis: f.apis,
  });
  expect(listRemoteOperations(scope)).toHaveLength(0);
  expect(f.apis.nodeCreate).toHaveBeenCalledTimes(1);
});

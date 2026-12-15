/** Product expectations from the frozen node settings/deletion design; all transport and credentials are isolated. */
import { mkdtempSync, rmSync, readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { loginAccount } from '../../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { readNodeInfo } from '../../../src/domain/node/details';
import { updateNode } from '../../../src/domain/node/update';
import { setNodeAccess } from '../../../src/domain/node/access';
import { previewNodeDeletion, deleteOwnedNode, type NodeDeletionApis } from '../../../src/domain/node/delete';
import type { PlatformRead } from '../../../src/platform/response';
import { recoverNode } from '../../../src/domain/node/recover';
import { recoverExhibit } from '../../../src/domain/exhibit/manage';
import { headlessPrompts } from '../../../src/core/headlessInteraction';
import {
  createRemoteOperation,
  listRemoteOperations,
  markRemoteOperationSending,
  markRemoteOperationRejected,
  remoteOperationsDirectory,
  type RemoteOperationIntent,
} from '../../../src/local/remoteOperations';
import { authorizationPlanDigest as digest } from '../../../src/local/remoteOperationPlans';
import { createNode } from '../../../src/domain/node/create';
import { ApiResponseError } from '../../../src/platform/api';
import { CliError } from '../../../src/core/errors';
import { createRequire } from 'node:module';
const { AxiosError } = createRequire(new URL('../../../../tools-lib/package.json', import.meta.url))('axios');

type WriteKind = 'create' | 'info' | 'access' | 'delete';
const writeCases = (['create', 'info', 'access', 'delete'] as const).flatMap((kind) =>
  ['error', 'object'].map((thrown) => ({ kind, thrown })),
);
it.each(writeCases)(
  '$kind: arbitrary caught $thrown with numeric business-like fields stays unknown through recover',
  async ({ kind, thrown }) => {
    const f = fixture();
    const transport =
      thrown === 'error'
        ? Object.assign(new Error('SYNTHETIC_PRIVATE_TRANSPORT'), { ret: 1, errCode: 42, data: null })
        : { ret: 1, errCode: 42, data: null, private: 'SYNTHETIC_PRIVATE_TRANSPORT' };
    const writer = vi.fn(async (): Promise<unknown> => {
      throw transport;
    });
    const apis = {
      ...f.apis,
      setNodeInfo: writer,
      deleteNode: writer,
      nodeCreate: writer,
      ...(kind === 'create'
        ? { nodeDetails: async () => ok(null), nodeList: async () => ok({ totalItem: 0, dataList: [] }) }
        : {}),
    };
    const result = await nodeWriteAction(kind, apis).catch((error: unknown) => error);
    const codes = {
      create: 'NODE_CREATE_UNKNOWN',
      info: 'NODE_WRITE_UNKNOWN',
      access: 'NODE_ACCESS_UNKNOWN',
      delete: 'NODE_DELETE_UNKNOWN',
    };
    expect(result).toMatchObject({ code: codes[kind], message: expect.stringContaining('操作ID') });
    expect(String(result)).not.toContain('SYNTHETIC_PRIVATE');
    const record = listRemoteOperations(scope())[0]!;
    expect(record.operation.state).toBe('sending');
    expect(
      await recoverNode({ ...input(), apis, operationId: record.operation.operationId, apply: true }),
    ).toMatchObject({ confirmed: false, closed: false });
    expect(listRemoteOperations(scope())[0]!.sha256).toBe(record.sha256);
    expect(writer).toHaveBeenCalledOnce();
  },
);
it.each(['create', 'info', 'access', 'delete'] as const)(
  '%s: SDK controlled ApiResponseError remains an explicit rejection',
  async (kind) => {
    const f = fixture(),
      writer = vi.fn(async (): Promise<unknown> => {
        throw new ApiResponseError('Controlled', { ret: 1, errCode: 42, msg: '平台限制本次节点操作', data: null }, 42);
      });
    const apis = {
      ...f.apis,
      setNodeInfo: writer,
      deleteNode: writer,
      nodeCreate: writer,
      ...(kind === 'create'
        ? { nodeDetails: async () => ok(null), nodeList: async () => ok({ totalItem: 0, dataList: [] }) }
        : {}),
    };
    await expect(nodeWriteAction(kind, apis)).rejects.toMatchObject({
      code: {
        create: 'NODE_CREATE_REJECTED',
        info: 'NODE_WRITE_REJECTED',
        access: 'NODE_ACCESS_REJECTED',
        delete: 'NODE_DELETE_REJECTED',
      }[kind],
      message: expect.stringContaining('平台限制本次节点操作'),
    });
    const record = listRemoteOperations(scope())[0]!;
    expect(record.operation.state).toBe('rejected');
    expect(
      await recoverNode({ ...input(), apis, operationId: record.operation.operationId, apply: true }),
    ).toMatchObject({ confirmed: true, closed: true });
    expect(writer).toHaveBeenCalledOnce();
  },
);
function nodeWriteAction(
  kind: WriteKind,
  apis: NodeDeletionApis & { setNodeInfo?: PlatformRead; nodeCreate?: PlatformRead },
) {
  if (kind === 'create')
    return createNode({ ...input(), title: 'Title', name: 'Name', domain: 'domain', confirmCreate: 'Name', apis });
  if (kind === 'info') return updateNode({ ...input(), title: 'New', apis });
  if (kind === 'access') return setNodeAccess({ ...input(), mode: 'public', apis });
  return deleteOwnedNode({ ...input(), confirmDelete: 'ExactName', apis });
}

it.each(['create', 'delete'] as const)(
  'FLCLI-80: node %s keeps a safe HTTP reason and the sending record',
  async (kind) => {
    const f = fixture();
    const writer = vi.fn(async () => {
      throw new AxiosError(
        'SYNTHETIC_PRIVATE',
        'ERR_BAD_REQUEST',
        {},
        {},
        {
          status: 403,
          data: { msg: '平台不允许修改该节点' },
        },
      );
    });
    const apis = {
      ...f.apis,
      nodeCreate: writer,
      deleteNode: writer,
      ...(kind === 'create'
        ? { nodeDetails: async () => ok(null), nodeList: async () => ok({ totalItem: 0, dataList: [] }) }
        : {}),
    };
    const failure = await nodeWriteAction(kind, apis).catch((error: unknown) => error);
    expect(failure).toMatchObject({
      code: kind === 'create' ? 'NODE_CREATE_UNKNOWN' : 'NODE_DELETE_UNKNOWN',
      message: expect.stringMatching(/平台不允许修改该节点.*node recover/),
    });
    expect(String(failure)).not.toContain('SYNTHETIC_PRIVATE');
    expect(listRemoteOperations(scope())[0]?.operation.state).toBe('sending');
    expect(writer).toHaveBeenCalledOnce();
  },
);

it('a rejected node-create ACK after actor drift cannot mark the old account journal rejected', async () => {
  let before: unknown;
  const nodeCreate = vi.fn(async () => {
    before = listRemoteOperations(scope()).map((record) => record.sha256);
    applyCliEnv({ flag: 'dev' });
    return { ret: 1, errCode: 42, data: null };
  });
  await expect(
    createNode({
      ...input(),
      title: 'Title',
      name: 'Name',
      domain: 'domain',
      confirmCreate: 'Name',
      apis: { nodeCreate, nodeList: async () => ok({ totalItem: 0, dataList: [] }), nodeDetails: async () => ok(null) },
    }),
  ).rejects.toMatchObject({ code: 'NODE_CREATE_UNKNOWN', message: expect.stringContaining('操作ID') });
  expect(listRemoteOperations(scope()).map((record) => record.sha256)).toEqual(before);
  expect(listRemoteOperations(scope())[0]!.operation.state).toBe('sending');
});

const ok = (data: unknown) => ({ ret: 0, errCode: 0, data });

it.each(['info', 'access'] as const)('QF03：节点%s写后受控原因保留，日志仍sending且不重发', async (kind) => {
  const f = fixture();
  const original = f.apis.nodeDetails.getMockImplementation()!;
  let reads = 0;
  f.apis.nodeDetails.mockImplementation(async (params) => {
    if (++reads === 3) throw new CliError('节点核验暂不可用', 'PLATFORM_FORBIDDEN');
    return original(params);
  });
  await expect(nodeWriteAction(kind, f.apis)).rejects.toMatchObject({
    code: kind === 'info' ? 'NODE_WRITE_UNKNOWN' : 'NODE_ACCESS_UNKNOWN',
    message: expect.stringContaining('节点核验暂不可用'),
  });
  const record = listRemoteOperations(scope())[0]!;
  expect(record.operation.state).toBe('sending');
  expect(reads).toBe(3);
  expect(await recoverNode({ ...input(), apis: f.apis, operationId: record.operation.operationId })).toMatchObject({
    closed: false,
  });
  expect(listRemoteOperations(scope())[0]!.sha256).toBe(record.sha256);
  expect(f.apis.setNodeInfo).toHaveBeenCalledOnce();
});

it.each(['info', 'access'] as const)('QF03：节点%s HTTP原因不变成明确拒绝', async (kind) => {
  const f = fixture();
  f.apis.setNodeInfo.mockRejectedValue(
    new AxiosError(
      'private',
      'ERR_BAD_RESPONSE',
      {},
      {},
      {
        status: 503,
        data: { msg: '节点服务繁忙，请先查询' },
      },
    ),
  );
  await expect(nodeWriteAction(kind, f.apis)).rejects.toMatchObject({
    code: kind === 'info' ? 'NODE_WRITE_UNKNOWN' : 'NODE_ACCESS_UNKNOWN',
    message: expect.stringContaining('节点服务繁忙，请先查询'),
  });
  expect(listRemoteOperations(scope())[0]!.operation.state).toBe('sending');
  expect(f.apis.setNodeInfo).toHaveBeenCalledOnce();
});
let homeDir: string;
const scope = () => ({ homeDir, userId: 7, env: 'test' as const });
const input = () => ({ cwd: homeDir, homeDir, node: 12, yes: true });
const nodeFact = () => ({
  nodeId: 12,
  ownerUserId: 7,
  status: 8,
  nodeName: 'ExactName',
  nodeDomain: 'exact-domain',
  nodeTitle: 'Node',
  nodeShortDescription: '',
  nodeLogo: 'old.gif',
  coverImage: '',
  nodeThemeId: 'theme',
  nodeSuspendInfo: ' keep ',
  exhibitMatchTags: [' old#tag '],
});
const snapshot = (root: string): unknown =>
  readdirSync(root, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((entry) => [
      entry.name,
      entry.isDirectory() ? snapshot(path.join(root, entry.name)) : readFileSync(path.join(root, entry.name), 'base64'),
    ]);
function fixture() {
  const state = {
    node: nodeFact(),
    balance: {
      accountType: 2,
      ownerId: 12,
      ownerUserId: 7,
      status: 1,
      totalBalance: 0,
      availableBalance: 0,
      freezeBalance: 0,
    },
    exhibits: ['item-a'],
  };
  const apis = {
    nodeDetails: vi.fn(async (_params: Record<string, unknown>): Promise<unknown> => ok(state.node)),
    setNodeInfo: vi.fn(async (body: Record<string, unknown>): Promise<unknown> => {
      Object.assign(state.node, body);
      return ok(true);
    }),
    financialAccountInfo: vi.fn(async (): Promise<unknown> => ok(state.balance)),
    presentableList: vi.fn(async ({ skip = 0, limit = 50 }: Record<string, unknown>): Promise<unknown> =>
      ok({
        totalItem: state.exhibits.length,
        dataList: state.exhibits
          .slice(Number(skip), Number(skip) + Number(limit))
          .map((presentableId) => ({ presentableId, nodeId: 12 })),
      }),
    ),
    deleteNode: vi.fn(async (_body: Record<string, unknown>): Promise<unknown> => {
      state.node.status = -1;
      return ok(true);
    }),
  };
  return { state, apis };
}
beforeEach(async () => {
  homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-node-settings-'));
  applyCliEnv({ flag: 'test' });
  await loginAccount({
    cwd: homeDir,
    homeDir,
    loginName: 'synthetic',
    password: 'synthetic',
    loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'synthetic', token: 'synthetic' } }),
  });
});
afterEach(() => {
  resetEnvForTests();
  rmSync(homeDir, { recursive: true, force: true });
});

it('show projects original tags/message and derives the exact access mode', async () => {
  const f = fixture();
  expect(await readNodeInfo({ ...input(), apis: f.apis })).toEqual({ ...nodeFact(), accessMode: 'paused' });
});
it('missing/null new fields remain unknown and old GIF URLs remain readable', async () => {
  const f = fixture();
  f.apis.nodeDetails.mockResolvedValue(ok({ ...nodeFact(), exhibitMatchTags: null, nodeSuspendInfo: undefined }));
  expect(await readNodeInfo({ ...input(), apis: f.apis })).toMatchObject({
    exhibitMatchTags: null,
    nodeSuspendInfo: null,
    nodeLogo: 'old.gif',
  });
});
it('explicit final tags preserve spaces/hash/case and clear is a separate explicit choice', async () => {
  const f = fixture(),
    tags = [' Tag# ', 'tag'];
  await updateNode({ ...input(), apis: f.apis, filterTags: tags } as Parameters<typeof updateNode>[0]);
  expect(f.apis.setNodeInfo).toHaveBeenCalledExactlyOnceWith({ nodeId: 12, exhibitMatchTags: tags });
  await updateNode({ ...input(), apis: f.apis, clearFilterTags: true } as Parameters<typeof updateNode>[0]);
  expect(f.apis.setNodeInfo).toHaveBeenLastCalledWith({ nodeId: 12, exhibitMatchTags: [] });
});
it('explicit access changes status only, preserves omitted message and returns a verified result', async () => {
  const f = fixture();
  expect(await setNodeAccess({ ...input(), apis: f.apis, mode: 'public' })).toMatchObject({
    changed: true,
    node: { status: 1, nodeSuspendInfo: ' keep ' },
  });
  expect(f.apis.setNodeInfo).toHaveBeenCalledExactlyOnceWith({ nodeId: 12, status: 1 });
  expect(listRemoteOperations(scope())).toEqual([]);
});
it('delete preview is read-only and normal delete sends once only after exact confirmation', async () => {
  const f = fixture(),
    before = snapshot(homeDir);
  expect(await previewNodeDeletion({ ...input(), apis: f.apis })).toMatchObject({ dryRun: true, canDelete: true });
  expect(snapshot(homeDir)).toEqual(before);
  expect(f.apis.deleteNode).not.toHaveBeenCalled();
  expect(await deleteOwnedNode({ ...input(), apis: f.apis, confirmDelete: 'ExactName' })).toMatchObject({
    nodeId: 12,
    deleted: true,
  });
  expect(f.apis.deleteNode).toHaveBeenCalledExactlyOnceWith({ nodeId: 12 });
  expect(listRemoteOperations(scope())).toEqual([]);
});

it('successful null account permits read-only preview and one deletion without inventing balances', async () => {
  const f = fixture(),
    before = snapshot(homeDir);
  f.apis.financialAccountInfo.mockResolvedValue(ok(null));
  expect(await previewNodeDeletion({ ...input(), apis: f.apis })).toMatchObject({ canDelete: true, reasons: [] });
  expect(snapshot(homeDir)).toEqual(before);
  expect(f.apis.deleteNode).not.toHaveBeenCalled();
  f.apis.deleteNode.mockImplementation(async () => {
    expect(listRemoteOperations(scope())[0]!.operation.nodeDeletePlan?.account).toBeNull();
    f.state.node.status = -1;
    return ok(true);
  });
  expect(await deleteOwnedNode({ ...input(), apis: f.apis, confirmDelete: 'ExactName' })).toMatchObject({
    deleted: true,
    deleteSent: true,
  });
  expect(f.apis.deleteNode).toHaveBeenCalledExactlyOnceWith({ nodeId: 12 });
  expect(listRemoteOperations(scope())).toEqual([]);
});

it.each([
  { ret: 1, errCode: 42, data: null },
  { ret: 0, errCode: 42, data: null },
  { ret: 0, errCode: 0 },
  ok(undefined),
  ok({}),
  ok([]),
  ok(false),
])('failed or malformed account response never means no account: %j', async (response) => {
  const f = fixture();
  f.apis.financialAccountInfo.mockResolvedValue(response);
  await expect(deleteOwnedNode({ ...input(), apis: f.apis, confirmDelete: 'ExactName' })).rejects.toMatchObject({
    code: 'NODE_DELETE_ACCOUNT_INVALID',
  });
  expect(f.apis.deleteNode).not.toHaveBeenCalled();
  expect(listRemoteOperations(scope())).toEqual([]);
});

it.each(['appears', 'disappears'] as const)('account %s during confirmation stops deletion', async (change) => {
  const f = fixture();
  f.apis.financialAccountInfo
    .mockResolvedValueOnce(ok(change === 'appears' ? null : f.state.balance))
    .mockResolvedValueOnce(ok(change === 'appears' ? f.state.balance : null));
  await expect(deleteOwnedNode({ ...input(), apis: f.apis, confirmDelete: 'ExactName' })).rejects.toMatchObject({
    code: 'NODE_DELETE_CHANGED',
  });
  expect(f.apis.deleteNode).not.toHaveBeenCalled();
  expect(listRemoteOperations(scope())).toEqual([]);
});

it('actor drift after a successful null account response stops before DELETE', async () => {
  const f = fixture();
  f.apis.financialAccountInfo.mockImplementation(async () => {
    applyCliEnv({ flag: 'dev' });
    return ok(null);
  });
  await expect(deleteOwnedNode({ ...input(), apis: f.apis, confirmDelete: 'ExactName' })).rejects.toThrow();
  expect(f.apis.deleteNode).not.toHaveBeenCalled();
  expect(listRemoteOperations(scope())).toEqual([]);
});

it('backend rejection with null account is recoverable only while the full original account fact matches', async () => {
  const f = fixture();
  f.apis.financialAccountInfo.mockResolvedValue(ok(null));
  f.apis.deleteNode.mockResolvedValue({ ret: 1, errCode: 42, data: null });
  await expect(deleteOwnedNode({ ...input(), apis: f.apis, confirmDelete: 'ExactName' })).rejects.toMatchObject({
    code: 'NODE_DELETE_REJECTED',
  });
  const record = listRemoteOperations(scope())[0]!;
  expect(record.operation.nodeDeletePlan?.account).toBeNull();
  const recovery = { ...input(), apis: f.apis, operationId: record.operation.operationId };
  expect(await recoverNode(recovery)).toMatchObject({ confirmed: true, closed: false, outcome: 'rejected' });
  expect(listRemoteOperations(scope())[0]!.sha256).toBe(record.sha256);
  f.apis.financialAccountInfo.mockResolvedValue(ok(f.state.balance));
  expect(await recoverNode({ ...recovery, apply: true })).toMatchObject({ confirmed: false, closed: false });
  f.apis.financialAccountInfo.mockResolvedValue(ok(null));
  expect(await recoverNode({ ...recovery, apply: true })).toMatchObject({ confirmed: true, closed: true });
  expect(f.apis.deleteNode).toHaveBeenCalledOnce();
  expect(listRemoteOperations(scope())).toEqual([]);
});

it('unknown deletion with null account retains its record until an exact tombstone, without retry', async () => {
  const f = fixture();
  f.apis.financialAccountInfo.mockResolvedValue(ok(null));
  f.apis.deleteNode.mockRejectedValue(new Error('synthetic timeout'));
  await expect(deleteOwnedNode({ ...input(), apis: f.apis, confirmDelete: 'ExactName' })).rejects.toMatchObject({
    code: 'NODE_DELETE_UNKNOWN',
  });
  const record = listRemoteOperations(scope())[0]!;
  expect(record.operation).toMatchObject({ state: 'sending', nodeDeletePlan: { account: null } });
  const recovery = { ...input(), apis: f.apis, operationId: record.operation.operationId, apply: true };
  expect(await recoverNode(recovery)).toMatchObject({ confirmed: false, closed: false });
  expect(listRemoteOperations(scope())[0]!.sha256).toBe(record.sha256);
  f.state.node.status = -1;
  expect(await recoverNode(recovery)).toMatchObject({ confirmed: true, closed: true, outcome: 'deleted' });
  expect(f.apis.deleteNode).toHaveBeenCalledOnce();
  expect(listRemoteOperations(scope())).toEqual([]);
});

it.each([{ exhibitMatchTags: 'bad' }, { exhibitMatchTags: [1] }, { nodeSuspendInfo: 3 }])(
  'show rejects malformed new settings without cleaning them: %j',
  async (patch) => {
    const f = fixture();
    f.apis.nodeDetails.mockResolvedValue(ok({ ...nodeFact(), ...patch }));
    await expect(readNodeInfo({ ...input(), apis: f.apis })).rejects.toMatchObject({ code: 'NODE_DETAIL_INVALID' });
  },
);
it.each(
  [[], Array.from({ length: 20 }, (_, i) => String(i)), ['x'.repeat(20)], ['   ', '#', 'A', 'a']].map((tags) => [tags]),
)('final tag array is submitted verbatim: %j', async (tags) => {
  const f = fixture();
  await updateNode({ ...input(), apis: f.apis, filterTags: tags });
  expect(f.apis.setNodeInfo).toHaveBeenCalledExactlyOnceWith({ nodeId: 12, exhibitMatchTags: tags });
});
it.each(
  [[''], ['same', 'same'], ['x'.repeat(21)], Array.from({ length: 21 }, (_, i) => String(i))].map((tags) => [tags]),
)('illegal final tag array fails before any write: %j', async (tags) => {
  const f = fixture();
  await expect(updateNode({ ...input(), apis: f.apis, filterTags: tags })).rejects.toMatchObject({
    code: 'NODE_FILTER_TAGS_INVALID',
  });
  expect(f.apis.nodeDetails).not.toHaveBeenCalled();
  expect(f.apis.setNodeInfo).not.toHaveBeenCalled();
});
it('tag clearing conflicts with replacement and equal arrays send no write', async () => {
  const f = fixture();
  await expect(updateNode({ ...input(), apis: f.apis, filterTags: [], clearFilterTags: true })).rejects.toMatchObject({
    code: 'NODE_FILTER_TAGS_CONFLICT',
  });
  expect(await updateNode({ ...input(), apis: f.apis, filterTags: [' old#tag '] })).toMatchObject({ changed: false });
  expect(f.apis.setNodeInfo).not.toHaveBeenCalled();
});
it('new GIF logo is rejected before upload while stored GIF remains readable', async () => {
  const f = fixture(),
    logo = path.join(homeDir, 'image.gif'),
    uploadImage = vi.fn();
  writeFileSync(logo, Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'));
  await expect(updateNode({ ...input(), apis: { ...f.apis, uploadImage }, logo })).rejects.toMatchObject({
    code: 'NODE_IMAGE_INVALID',
  });
  expect(uploadImage).not.toHaveBeenCalled();
  expect(f.apis.setNodeInfo).not.toHaveBeenCalled();
});
it.each([
  ['public', 1],
  ['private', 2],
  ['paused', 8],
] as const)('access %s maps exactly to status %i', async (mode, status) => {
  const f = fixture();
  f.state.node.status = mode === 'paused' ? 1 : 8;
  await setNodeAccess({ ...input(), apis: f.apis, mode, message: '  notice  ' });
  expect(f.apis.setNodeInfo).toHaveBeenCalledExactlyOnceWith({ nodeId: 12, status, nodeSuspendInfo: 'notice' });
});
it('message validates raw length before trimming and an explicit blank clears', async () => {
  const f = fixture();
  await expect(
    setNodeAccess({ ...input(), apis: f.apis, mode: 'public', message: ' '.repeat(101) }),
  ).rejects.toMatchObject({ code: 'NODE_ACCESS_MESSAGE_INVALID' });
  await setNodeAccess({ ...input(), apis: f.apis, mode: 'paused', message: ' '.repeat(100) });
  expect(f.apis.setNodeInfo).toHaveBeenCalledExactlyOnceWith({ nodeId: 12, status: 8, nodeSuspendInfo: '' });
});
it('unknown or inherited access-mode keys fail before reading or writing the node', async () => {
  const f = fixture();
  await expect(setNodeAccess({ ...input(), apis: f.apis, mode: 'toString' as 'public' })).rejects.toMatchObject({
    code: 'NODE_ACCESS_MODE_INVALID',
  });
  expect(f.apis.nodeDetails).not.toHaveBeenCalled();
  expect(f.apis.setNodeInfo).not.toHaveBeenCalled();
});
it('equal access skips confirmation and a confirmation-time message change stops the request', async () => {
  const f = fixture(),
    confirmWrite = vi.fn(async () => {
      f.state.node.nodeSuspendInfo = 'other';
      return 'yes';
    });
  expect(
    await setNodeAccess({ ...input(), apis: f.apis, mode: 'paused', prompts: { ...headlessPrompts, confirmWrite } }),
  ).toMatchObject({ changed: false });
  expect(confirmWrite).not.toHaveBeenCalled();
  await expect(
    setNodeAccess({ ...input(), apis: f.apis, mode: 'public', prompts: { ...headlessPrompts, confirmWrite } }),
  ).rejects.toMatchObject({ code: 'NODE_CHANGED' });
  expect(f.apis.setNodeInfo).not.toHaveBeenCalled();
});
it.each(['totalBalance', 'availableBalance', 'freezeBalance'] as const)(
  'a nonzero %s blocks deletion and is a normal preview reason',
  async (field) => {
    const f = fixture();
    f.state.balance[field] = 0.1;
    expect(await previewNodeDeletion({ ...input(), apis: f.apis })).toMatchObject({ canDelete: false });
    await expect(deleteOwnedNode({ ...input(), apis: f.apis, confirmDelete: 'ExactName' })).rejects.toMatchObject({
      code: 'NODE_DELETE_BALANCE_NOT_ZERO',
    });
    expect(f.apis.deleteNode).not.toHaveBeenCalled();
  },
);
it.each([
  { totalBalance: -1 },
  { totalBalance: null },
  { totalBalance: '0' },
  { availableBalance: undefined },
  { freezeBalance: Infinity },
  { ownerId: 13 },
  { ownerUserId: 8 },
  { accountType: 1 },
  { status: 2 },
])('untrusted financial DTO is rejected rather than a normal unavailable preview: %j', async (patch) => {
  const f = fixture();
  f.apis.financialAccountInfo.mockResolvedValue(ok({ ...f.state.balance, ...patch }));
  await expect(previewNodeDeletion({ ...input(), apis: f.apis })).rejects.toMatchObject({
    code: 'NODE_DELETE_ACCOUNT_INVALID',
  });
  expect(f.apis.deleteNode).not.toHaveBeenCalled();
});
it.each([1, 2, 4, 12])('state %i is not implicitly paused or deleted', async (status) => {
  const f = fixture();
  f.state.node.status = status;
  expect(await previewNodeDeletion({ ...input(), apis: f.apis })).toMatchObject({ canDelete: false });
  await expect(deleteOwnedNode({ ...input(), apis: f.apis, confirmDelete: 'ExactName' })).rejects.toMatchObject({
    code: 'NODE_DELETE_NOT_PAUSED',
  });
  expect(f.apis.setNodeInfo).not.toHaveBeenCalled();
  expect(f.apis.deleteNode).not.toHaveBeenCalled();
});
it.each([
  { confirmDelete: 'exactname', yes: true },
  { confirmDelete: 'ExactName ', yes: true },
  { confirmDelete: 'ExactName', yes: false },
  { yes: true },
])('special identity and headless yes are both mandatory: %j', async (flags) => {
  const f = fixture();
  await expect(deleteOwnedNode({ ...input(), ...flags, apis: f.apis })).rejects.toMatchObject({
    code: 'NODE_DELETE_CONFIRM_REQUIRED',
  });
  expect(f.apis.deleteNode).not.toHaveBeenCalled();
  expect(listRemoteOperations(scope())).toEqual([]);
});
it('TTY asks exact nodeName and finally defaults to cancellation', async () => {
  const f = fixture(),
    askInput = vi.fn(async () => 'ExactName'),
    confirmQuestion = vi.fn(async () => false);
  await expect(
    deleteOwnedNode({
      ...input(),
      apis: f.apis,
      prompts: { ...headlessPrompts, isInteractive: () => true, askInput, confirmQuestion },
    }),
  ).rejects.toMatchObject({ code: 'CANCELLED' });
  expect(askInput).toHaveBeenCalledOnce();
  expect(confirmQuestion).toHaveBeenCalledWith(expect.any(String), false, 'stderr');
  expect(f.apis.deleteNode).not.toHaveBeenCalled();
});
it('complete multi-page exhibit sets are read twice and duplicate, short or same-count changed sets cannot pass', async () => {
  const f = fixture();
  f.state.exhibits = Array.from({ length: 51 }, (_, i) => `item-${i}`);
  await deleteOwnedNode({ ...input(), apis: f.apis, confirmDelete: 'ExactName' });
  expect(f.apis.presentableList.mock.calls.map(([p]) => p.skip)).toEqual([0, 50, 0, 50]);
  expect(f.apis.deleteNode).toHaveBeenCalledOnce();
});
it('自动翻页时展品总量缩水按清单变化停止，零 DELETE 且不写未决记录', async () => {
  const f = fixture();
  f.state.exhibits = Array.from({ length: 51 }, (_, i) => `item-${i}`);
  const original = f.apis.presentableList.getMockImplementation()!;
  f.apis.presentableList.mockImplementation(async (params) => {
    if (params.skip === 50) f.state.exhibits.pop();
    return original(params);
  });
  await expect(deleteOwnedNode({ ...input(), apis: f.apis, confirmDelete: 'ExactName' })).rejects.toMatchObject({
    code: 'NODE_DELETE_EXHIBITS_CHANGED',
  });
  expect(f.apis.presentableList.mock.calls.map(([p]) => p.skip)).toEqual([0, 50]);
  expect(f.apis.deleteNode).not.toHaveBeenCalled();
  expect(listRemoteOperations(scope())).toEqual([]);
});
it.each(['duplicate', 'short', 'foreign', 'count-change', 'same-count-change'])(
  'incomplete or unstable exhibit set %s fails with zero DELETE',
  async (fault) => {
    const f = fixture();
    f.state.exhibits = Array.from({ length: 51 }, (_, i) => `item-${i}`);
    const original = f.apis.presentableList.getMockImplementation()!;
    f.apis.presentableList.mockImplementation(async (params) => {
      const result = (await original(params)) as {
        ret: number;
        errCode: number;
        data: { totalItem: number; dataList: { presentableId: string; nodeId: number }[] };
      };
      if (fault === 'duplicate' && params.skip === 50) result.data.dataList[0]!.presentableId = 'item-0';
      if (fault === 'short' && params.skip === 0) result.data.dataList.pop();
      if (fault === 'foreign') result.data.dataList[0]!.nodeId = 13;
      if (fault === 'count-change' && params.skip === 50) result.data.totalItem = 52;
      if (fault === 'same-count-change' && f.apis.presentableList.mock.calls.length > 2)
        result.data.dataList[0]!.presentableId += 'changed';
      return result;
    });
    await expect(deleteOwnedNode({ ...input(), apis: f.apis, confirmDelete: 'ExactName' })).rejects.toThrow();
    expect(f.apis.deleteNode).not.toHaveBeenCalled();
    expect(listRemoteOperations(scope())).toEqual([]);
  },
);
it.each(['info', 'financial', 'list', 'ack', 'tombstone'] as const)(
  'actor/environment changes at final %s await never close old journals or claim success',
  async (stage) => {
    const f = fixture();
    let infoCalls = 0,
      financialCalls = 0,
      listCalls = 0;
    f.apis.nodeDetails.mockImplementation(async () => {
      infoCalls++;
      const value = ok({ ...f.state.node });
      if ((stage === 'info' && infoCalls === 2) || (stage === 'tombstone' && infoCalls === 3))
        applyCliEnv({ flag: 'dev' });
      return value;
    });
    f.apis.financialAccountInfo.mockImplementation(async () => {
      financialCalls++;
      if (stage === 'financial' && financialCalls === 2) applyCliEnv({ flag: 'dev' });
      return ok(f.state.balance);
    });
    const list = f.apis.presentableList.getMockImplementation()!;
    f.apis.presentableList.mockImplementation(async (p) => {
      listCalls++;
      const value = await list(p);
      if (stage === 'list' && listCalls === 2) applyCliEnv({ flag: 'dev' });
      return value;
    });
    if (stage === 'ack')
      f.apis.deleteNode.mockImplementation(async () => {
        f.state.node.status = -1;
        applyCliEnv({ flag: 'dev' });
        return ok(true);
      });
    await expect(deleteOwnedNode({ ...input(), apis: f.apis, confirmDelete: 'ExactName' })).rejects.toMatchObject({
      code: stage === 'ack' || stage === 'tombstone' ? 'NODE_DELETE_UNKNOWN' : 'NODE_CONTEXT_CHANGED',
    });
    expect(f.apis.deleteNode).toHaveBeenCalledTimes(stage === 'ack' || stage === 'tombstone' ? 1 : 0);
    expect(listRemoteOperations(scope())).toHaveLength(stage === 'ack' || stage === 'tombstone' ? 1 : 0);
  },
);
it.each([undefined, { ret: 0, errCode: 0, data: true }, { ret: 0, errCode: 0, data: {} }, { status: 204 }])(
  'ACK alone never proves deletion: %j',
  async (ack) => {
    const f = fixture();
    f.apis.deleteNode.mockResolvedValue(ack);
    await expect(deleteOwnedNode({ ...input(), apis: f.apis, confirmDelete: 'ExactName' })).rejects.toMatchObject({
      code: 'NODE_DELETE_UNKNOWN',
    });
    const record = listRemoteOperations(scope())[0]!;
    await expect(deleteOwnedNode({ ...input(), apis: f.apis, confirmDelete: 'ExactName' })).rejects.toMatchObject({
      code: 'REMOTE_OPERATION_PENDING',
    });
    expect(
      await recoverNode({ ...input(), apis: f.apis, operationId: record.operation.operationId, apply: true }),
    ).toMatchObject({ confirmed: false, closed: false });
    expect(f.apis.deleteNode).toHaveBeenCalledOnce();
  },
);
it('unknown DELETE can be proven only by the exact tombstone, never 404 or empty data', async () => {
  const f = fixture();
  f.apis.deleteNode.mockRejectedValue(new Error('timeout'));
  f.apis.nodeDetails
    .mockResolvedValueOnce(ok(nodeFact()))
    .mockResolvedValueOnce(ok(nodeFact()))
    .mockResolvedValueOnce({ ret: 1, errCode: 404, data: null });
  await expect(deleteOwnedNode({ ...input(), apis: f.apis, confirmDelete: 'ExactName' })).rejects.toMatchObject({
    code: 'NODE_DELETE_UNKNOWN',
  });
  const record = listRemoteOperations(scope())[0]!;
  for (const raw of [
    ok(null),
    ok({ nodeId: 13, ownerUserId: 7, status: -1 }),
    ok({ nodeId: 12, ownerUserId: 8, status: -1 }),
  ]) {
    f.apis.nodeDetails.mockResolvedValue(raw);
    await expect(
      recoverNode({ ...input(), apis: f.apis, operationId: record.operation.operationId, apply: true }),
    ).rejects.toThrow();
    expect(listRemoteOperations(scope())).toHaveLength(1);
  }
  f.apis.nodeDetails.mockResolvedValue(ok({ nodeId: 12, ownerUserId: 7, status: -1 }));
  expect(
    await recoverNode({ ...input(), apis: f.apis, operationId: record.operation.operationId, apply: true }),
  ).toMatchObject({ confirmed: true, closed: true, outcome: 'deleted' });
  expect(f.apis.deleteNode).toHaveBeenCalledOnce();
});

function seed(kind: 'node-access' | 'node-delete', state: 'prepared' | 'sending' = 'prepared') {
  const before = { ...nodeFact(), accessMode: 'paused' as const };
  const desired = { ...before, status: 1, accessMode: 'public' as const },
    request = { nodeId: 12, status: 1 as const };
  const account = {
    accountType: 2 as const,
    ownerId: 12,
    ownerUserId: 7,
    status: 1 as const,
    totalBalance: 0 as const,
    availableBalance: 0 as const,
    freezeBalance: 0 as const,
  };
  const removed = { nodeId: 12, ownerUserId: 7, status: -1 as const };
  const intent: RemoteOperationIntent =
    kind === 'node-access'
      ? {
          kind,
          targetId: '12',
          sourceId: '12',
          targetType: 2,
          policyIds: [],
          previousIds: [],
          requestSha256: digest(request),
          previousStateSha256: digest(before),
          desiredStateSha256: digest(desired),
          nodeAccessPlan: { before, desired, request },
        }
      : {
          kind,
          targetId: '12',
          sourceId: '12',
          targetType: 2,
          policyIds: [],
          previousIds: [],
          requestSha256: digest({ method: 'DELETE', path: '/v2/nodes/12' }),
          previousStateSha256: digest({ node: before, account, exhibitIds: ['item-a'] }),
          desiredStateSha256: digest(removed),
          nodeDeletePlan: { before, account, exhibitIds: ['item-a'], desired: removed },
        };
  const record = createRemoteOperation(scope(), intent);
  return state === 'sending' ? markRemoteOperationSending(scope(), record) : record;
}
it.each(['node-access', 'node-delete'] as const)(
  'new %s prepared belongs only to node recover and closes as not-sent while preserving later settings',
  async (kind) => {
    const f = fixture(),
      record = seed(kind);
    f.state.node.nodeTitle = 'Later';
    expect(await recoverExhibit({ ...input(), apis: f.apis })).toEqual({ operations: [] });
    await expect(
      recoverExhibit({ ...input(), apis: f.apis, operationId: record.operation.operationId, apply: true }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_RECOVERY_NOT_FOUND' });
    expect(
      await recoverNode({ ...input(), apis: f.apis, operationId: record.operation.operationId, apply: true }),
    ).toMatchObject({ confirmed: true, closed: true, outcome: 'not-sent' });
    expect(f.state.node.nodeTitle).toBe('Later');
    expect(f.apis.deleteNode).not.toHaveBeenCalled();
    expect(f.apis.setNodeInfo).not.toHaveBeenCalled();
  },
);
it('pending deletion blocks creation but is never consumed by creation recovery; unrelated node writes remain available', async () => {
  const f = fixture(),
    record = seed('node-delete');
  await expect(
    createNode({ ...input(), title: 'T', name: 'Name', domain: 'domain', confirmCreate: 'Name', apis: f.apis }),
  ).rejects.toMatchObject({ code: 'REMOTE_OPERATION_PENDING' });
  await expect(updateNode({ ...input(), apis: f.apis, title: 'New' })).rejects.toMatchObject({
    code: 'REMOTE_OPERATION_PENDING',
    message: expect.stringContaining(`node recover ${record.operation.operationId}`),
  });
  f.apis.nodeDetails.mockImplementation(async (p) => ok({ ...f.state.node, nodeId: p.nodeId }));
  expect(await setNodeAccess({ ...input(), node: 13, apis: f.apis, mode: 'paused' })).toMatchObject({ changed: false });
  expect(listRemoteOperations(scope())).toHaveLength(1);
});
it('pending node creation blocks deletion before platform reads', async () => {
  const f = fixture(),
    nodePlan = { nodeTitle: 'T', nodeName: 'Name', nodeDomain: 'domain' };
  createRemoteOperation(scope(), {
    kind: 'node-create',
    targetId: 'node-create',
    targetType: 2,
    sourceId: '7',
    policyIds: [],
    previousIds: [],
    requestSha256: createHash('sha256').update(JSON.stringify(nodePlan)).digest('hex'),
    nodePlan,
  });
  await expect(deleteOwnedNode({ ...input(), apis: f.apis, confirmDelete: 'ExactName' })).rejects.toMatchObject({
    code: 'REMOTE_OPERATION_PENDING',
  });
  expect(f.apis.nodeDetails).not.toHaveBeenCalled();
  expect(f.apis.deleteNode).not.toHaveBeenCalled();
});
it('a pending node deletion created during settings confirmation prevents the old partial write', async () => {
  const f = fixture();
  await expect(
    updateNode({
      ...input(),
      apis: f.apis,
      title: 'New',
      prompts: {
        ...headlessPrompts,
        confirmWrite: async () => {
          seed('node-delete');
          return 'yes';
        },
      },
    }),
  ).rejects.toMatchObject({ code: 'REMOTE_OPERATION_PENDING' });
  expect(f.apis.setNodeInfo).not.toHaveBeenCalled();
  expect(listRemoteOperations(scope())).toHaveLength(1);
});
it('a pending deletion introduced during the creation recheck prevents node POST', async () => {
  let count = 0;
  const nodeCreate = vi.fn(),
    nodeList = vi.fn(async () => {
      if (++count === 2) seed('node-delete');
      return ok({ totalItem: 0, dataList: [] });
    });
  await expect(
    createNode({
      ...input(),
      title: 'Title',
      name: 'Name',
      domain: 'domain',
      confirmCreate: 'Name',
      apis: { nodeList, nodeCreate, nodeDetails: async () => ok(null) },
    }),
  ).rejects.toMatchObject({ code: 'REMOTE_OPERATION_PENDING' });
  expect(nodeCreate).not.toHaveBeenCalled();
  expect(listRemoteOperations(scope())).toHaveLength(1);
});
it('a rejected node-info ACK after actor drift preserves sending and its recoverable operation ID', async () => {
  const f = fixture();
  f.apis.setNodeInfo.mockImplementation(async () => {
    applyCliEnv({ flag: 'dev' });
    return { ret: 1, errCode: 42, data: null };
  });
  await expect(updateNode({ ...input(), apis: f.apis, title: 'New' })).rejects.toMatchObject({
    code: 'NODE_WRITE_UNKNOWN',
    message: expect.stringContaining('操作ID'),
  });
  expect(listRemoteOperations(scope())[0]!.operation.state).toBe('sending');
});
it.each(['node-access', 'node-delete'] as const)(
  'explicit numeric rejection of %s preserves its record until full old facts match',
  async (kind) => {
    const f = fixture();
    (kind === 'node-access' ? f.apis.setNodeInfo : f.apis.deleteNode).mockResolvedValue({
      ret: 1,
      errCode: 42,
      data: null,
    });
    const action = () =>
      kind === 'node-access'
        ? setNodeAccess({ ...input(), apis: f.apis, mode: 'public' })
        : deleteOwnedNode({ ...input(), apis: f.apis, confirmDelete: 'ExactName' });
    await expect(action()).rejects.toMatchObject({
      code: kind === 'node-access' ? 'NODE_ACCESS_REJECTED' : 'NODE_DELETE_REJECTED',
    });
    const record = listRemoteOperations(scope())[0]!;
    expect(record.operation).toMatchObject({ state: 'rejected', rejection: { ret: 1, errCode: 42 } });
    f.state.node.nodeSuspendInfo = 'changed';
    expect(
      await recoverNode({ ...input(), apis: f.apis, operationId: record.operation.operationId, apply: true }),
    ).toMatchObject({ confirmed: false, closed: false });
    f.state.node.nodeSuspendInfo = ' keep ';
    expect(
      await recoverNode({ ...input(), apis: f.apis, operationId: record.operation.operationId, apply: true }),
    ).toMatchObject({ confirmed: true, closed: true, outcome: 'rejected' });
    expect(kind === 'node-access' ? f.apis.setNodeInfo : f.apis.deleteNode).toHaveBeenCalledOnce();
  },
);
it('rejected deletion recovery checks the full original financial balance and exhibit set too', async () => {
  const f = fixture();
  f.apis.deleteNode.mockResolvedValue({ ret: 1, errCode: 42, data: null });
  await expect(deleteOwnedNode({ ...input(), apis: f.apis, confirmDelete: 'ExactName' })).rejects.toThrow();
  const record = listRemoteOperations(scope())[0]!;
  f.state.balance.freezeBalance = 0.1;
  expect(
    await recoverNode({ ...input(), apis: f.apis, operationId: record.operation.operationId, apply: true }),
  ).toMatchObject({ confirmed: false, closed: false });
  f.state.balance.freezeBalance = 0;
  f.state.exhibits = ['replacement'];
  expect(
    await recoverNode({ ...input(), apis: f.apis, operationId: record.operation.operationId, apply: true }),
  ).toMatchObject({ confirmed: false, closed: false });
  expect(listRemoteOperations(scope())).toHaveLength(1);
});
it('access timeout has no implicit retry, late exact state can be confirmed read-only then explicitly closed', async () => {
  const f = fixture();
  f.apis.setNodeInfo.mockRejectedValue(new Error('timeout'));
  await expect(setNodeAccess({ ...input(), apis: f.apis, mode: 'public' })).rejects.toMatchObject({
    code: 'NODE_ACCESS_UNKNOWN',
  });
  const record = listRemoteOperations(scope())[0]!;
  expect(await recoverNode({ ...input(), apis: f.apis, operationId: record.operation.operationId })).toMatchObject({
    confirmed: false,
    closed: false,
  });
  await expect(setNodeAccess({ ...input(), apis: f.apis, mode: 'public' })).rejects.toMatchObject({
    code: 'REMOTE_OPERATION_PENDING',
  });
  f.state.node.status = 1;
  expect(await recoverNode({ ...input(), apis: f.apis, operationId: record.operation.operationId })).toMatchObject({
    confirmed: true,
    closed: false,
  });
  expect(
    await recoverNode({ ...input(), apis: f.apis, operationId: record.operation.operationId, apply: true }),
  ).toMatchObject({ confirmed: true, closed: true });
  expect(f.apis.setNodeInfo).toHaveBeenCalledOnce();
});
it.each(['node-access', 'node-delete'] as const)(
  'exhibit recovery cannot take any %s stage, including prepared generic fast path',
  async (kind) => {
    const f = fixture();
    let record = seed(kind);
    for (const stage of ['prepared', 'sending', 'rejected'] as const) {
      if (stage === 'sending') record = markRemoteOperationSending(scope(), record);
      if (stage === 'rejected') record = markRemoteOperationRejected(scope(), record, { ret: 1, errCode: 42 });
      const before = snapshot(remoteOperationsDirectory(scope()));
      expect(await recoverExhibit({ ...input(), apis: f.apis })).toEqual({ operations: [] });
      await expect(
        recoverExhibit({ ...input(), apis: f.apis, operationId: record.operation.operationId, apply: true }),
      ).rejects.toMatchObject({ code: 'EXHIBIT_RECOVERY_NOT_FOUND' });
      expect(snapshot(remoteOperationsDirectory(scope()))).toEqual(before);
    }
  },
);
it.each(['node-access', 'node-delete'] as const)(
  'last recovery await changes actor without clearing the %s journal',
  async (kind) => {
    const f = fixture(),
      record = seed(kind, 'sending'),
      before = snapshot(remoteOperationsDirectory(scope()));
    f.apis.nodeDetails.mockImplementation(async () => {
      applyCliEnv({ flag: 'dev' });
      return ok(kind === 'node-delete' ? { nodeId: 12, ownerUserId: 7, status: -1 } : { ...nodeFact(), status: 1 });
    });
    await expect(
      recoverNode({ ...input(), apis: f.apis, operationId: record.operation.operationId, apply: true }),
    ).rejects.toMatchObject({ code: 'NODE_CONTEXT_CHANGED' });
    expect(snapshot(remoteOperationsDirectory(scope()))).toEqual(before);
  },
);
it.each(['node-access', 'node-delete'] as const)(
  'explicit rejection after actor change never changes old %s sending bytes',
  async (kind) => {
    const f = fixture();
    let before: unknown;
    (kind === 'node-access' ? f.apis.setNodeInfo : f.apis.deleteNode).mockImplementation(async () => {
      before = listRemoteOperations(scope()).map((record) => record.sha256);
      applyCliEnv({ flag: 'dev' });
      return { ret: 1, errCode: 42, data: null };
    });
    await expect(
      kind === 'node-access'
        ? setNodeAccess({ ...input(), apis: f.apis, mode: 'public' })
        : deleteOwnedNode({ ...input(), apis: f.apis, confirmDelete: 'ExactName' }),
    ).rejects.toMatchObject({ code: kind === 'node-access' ? 'NODE_ACCESS_UNKNOWN' : 'NODE_DELETE_UNKNOWN' });
    expect(listRemoteOperations(scope()).map((record) => record.sha256)).toEqual(before);
    expect(listRemoteOperations(scope())[0]!.operation.state).toBe('sending');
  },
);
it('dry-run ignores project state and an existing account lock without writing or recovering either', async () => {
  const f = fixture();
  mkdirSync(path.join(homeDir, '.freelog'), { recursive: true });
  writeFileSync(path.join(homeDir, '1.json'), 'bad draft');
  writeFileSync(path.join(homeDir, '.freelog', 'transaction.json'), 'bad transaction');
  const directory = remoteOperationsDirectory(scope());
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, '.lock'), 'existing lock');
  const before = snapshot(homeDir);
  expect(await previewNodeDeletion({ ...input(), apis: f.apis })).toMatchObject({ canDelete: true });
  expect(snapshot(homeDir)).toEqual(before);
  expect(f.apis.deleteNode).not.toHaveBeenCalled();
});
it('dry-run with a pending record reports the operation, does not clear it and rejects confirmation mixing', async () => {
  const f = fixture(),
    record = seed('node-delete'),
    before = snapshot(homeDir);
  expect(await previewNodeDeletion({ ...input(), apis: f.apis })).toMatchObject({
    canDelete: false,
    reasons: [expect.stringContaining(record.operation.operationId)],
  });
  await expect(previewNodeDeletion({ ...input(), apis: f.apis, confirmDelete: 'ExactName' })).rejects.toMatchObject({
    code: 'NODE_DELETE_PREVIEW_CONFLICT',
  });
  expect(snapshot(homeDir)).toEqual(before);
});
it('already-deleted exact owned tombstone sends nothing and does not request finance or exhibits', async () => {
  const f = fixture();
  f.apis.nodeDetails.mockResolvedValue(ok({ nodeId: 12, ownerUserId: 7, status: -1 }));
  expect(await previewNodeDeletion({ ...input(), apis: f.apis })).toMatchObject({
    canDelete: false,
    alreadyDeleted: true,
  });
  expect(await deleteOwnedNode({ ...input(), apis: f.apis, confirmDelete: 'ExactName' })).toMatchObject({
    alreadyDeleted: true,
    deleteSent: false,
  });
  expect(f.apis.financialAccountInfo).not.toHaveBeenCalled();
  expect(f.apis.presentableList).not.toHaveBeenCalled();
  expect(f.apis.deleteNode).not.toHaveBeenCalled();
});
it('a zero-exhibit node can delete; a proven tombstone plus failed journal CAS reports remote completion without retry', async () => {
  const f = fixture();
  f.state.exhibits = [];
  let reads = 0;
  f.apis.nodeDetails.mockImplementation(async () => {
    if (++reads === 3) {
      const record = listRemoteOperations(scope())[0]!,
        file = path.join(remoteOperationsDirectory(scope()), `${record.operation.operationId}.json`);
      writeFileSync(file, `${readFileSync(file, 'utf8')}\n`);
    }
    return ok({ ...f.state.node });
  });
  await expect(deleteOwnedNode({ ...input(), apis: f.apis, confirmDelete: 'ExactName' })).rejects.toMatchObject({
    code: 'NODE_DELETE_UNKNOWN',
    message: expect.stringContaining('远端删除已确认但本地收尾未完成'),
  });
  const record = listRemoteOperations(scope())[0]!;
  expect(
    await recoverNode({ ...input(), apis: f.apis, operationId: record.operation.operationId, apply: true }),
  ).toMatchObject({ confirmed: true, closed: true });
  expect(f.apis.deleteNode).toHaveBeenCalledOnce();
});
it.each(['node-access', 'node-delete'] as const)(
  'prepared %s with changed original immutable identity cannot be cleared',
  async (kind) => {
    const f = fixture(),
      record = seed(kind);
    f.state.node.nodeName = 'Other';
    expect(
      await recoverNode({ ...input(), apis: f.apis, operationId: record.operation.operationId, apply: true }),
    ).toMatchObject({ confirmed: false, closed: false });
    expect(listRemoteOperations(scope())).toHaveLength(1);
  },
);
it.each(['sending', 'rejected'] as const)(
  'old node-info %s hashes lacking the new settings projection remain unconfirmed and byte-identical',
  async (state) => {
    const f = fixture(),
      legacy = {
        nodeId: 12,
        ownerUserId: 7,
        status: 8,
        nodeName: 'ExactName',
        nodeDomain: 'exact-domain',
        nodeTitle: 'Node',
        nodeShortDescription: '',
        nodeLogo: 'old.gif',
        coverImage: '',
        nodeThemeId: 'theme',
      };
    const oldHash = createHash('sha256').update(JSON.stringify(legacy)).digest('hex');
    let record = createRemoteOperation(scope(), {
      kind: 'node-info',
      targetId: '12',
      sourceId: '12',
      targetType: 2,
      policyIds: [],
      previousIds: [],
      requestSha256: 'a'.repeat(64),
      previousStateSha256: oldHash,
      desiredStateSha256: oldHash,
    });
    record = markRemoteOperationSending(scope(), record);
    if (state === 'rejected') record = markRemoteOperationRejected(scope(), record, { ret: 1, errCode: 42 });
    expect(
      await recoverNode({ ...input(), apis: f.apis, operationId: record.operation.operationId, apply: true }),
    ).toMatchObject({ confirmed: false, closed: false });
    expect(listRemoteOperations(scope())[0]!.sha256).toBe(record.sha256);
  },
);

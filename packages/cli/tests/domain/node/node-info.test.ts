/** Stable node DTOs, explicit partial writes, material failures and no-replay recovery. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loginAccount } from '../../../src/domain/account/login';
import { logoutAccount } from '../../../src/domain/account/logout';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { readNodeInfo } from '../../../src/domain/node/details';
import { updateNode } from '../../../src/domain/node/update';
import { recoverNode } from '../../../src/domain/node/recover';
import { recoverExhibit } from '../../../src/domain/exhibit/manage';
import { headlessPrompts } from '../../../src/core/headlessInteraction';
import { createRemoteOperation, listRemoteOperations } from '../../../src/local/remoteOperations';

let homeDir: string;
const ok = (data: unknown) => ({ ret: 0, errCode: 0, data });
const fact = () => ({
  nodeId: 12,
  ownerUserId: 7,
  status: 1,
  nodeTitle: 'Old title',
  nodeName: 'myNode',
  nodeDomain: 'my-node',
  nodeShortDescription: 'Old intro',
  nodeLogo: 'https://images.example/old-logo.png',
  coverImage: 'https://images.example/old-cover.png',
  nodeThemeId: 'old-theme',
  nodeSuspendInfo: '',
  exhibitMatchTags: [],
  accessMode: 'public' as const,
});
function fixture() {
  let state = fact();
  const nodeDetails = vi.fn(async (): Promise<unknown> => ok(state));
  const setNodeInfo = vi.fn(async (body: Record<string, unknown>): Promise<unknown> => {
    state = { ...state, ...body } as ReturnType<typeof fact>;
    return ok({});
  });
  const uploadImage = vi.fn(async (_params: { file: Buffer }): Promise<unknown> =>
    ok({ url: 'https://images.example/new.png' }),
  );
  return {
    apis: { nodeDetails, setNodeInfo, uploadImage },
    patch: (patch: Partial<ReturnType<typeof fact>>) => {
      state = { ...state, ...patch };
    },
    state: () => state,
  };
}
const input = () => ({ cwd: homeDir, homeDir, node: 12, yes: true });
const scope = () => ({ homeDir, env: 'test' as const, userId: 7 });
function image(name = 'picture.png') {
  const file = path.join(homeDir, name);
  writeFileSync(file, Buffer.from('89504e470d0a1a0a0000000049454e44ae426082', 'hex'));
  return file;
}
beforeEach(async () => {
  homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-node-info-'));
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
  rmSync(homeDir, { recursive: true, force: true });
  resetEnvForTests();
});

it('show只返回稳定白名单，不泄漏后端认证/金融扩展字段', async () => {
  const f = fixture();
  f.apis.nodeDetails.mockResolvedValue(ok({ ...fact(), token: 'synthetic', financialAccount: { balance: 10 } }));
  expect(await readNodeInfo({ ...input(), apis: f.apis })).toEqual(fact());
  expect(f.apis.nodeDetails).toHaveBeenCalledExactlyOnceWith({ nodeId: 12 });
});
it('show接受平台明确未设置的节点图标和封面，保留其余原始资料', async () => {
  const f = fixture();
  const raw = { ...fact(), nodeLogo: null, coverImage: null };
  f.apis.nodeDetails.mockResolvedValue(ok(raw));
  expect(await readNodeInfo({ ...input(), apis: f.apis })).toEqual(raw);
});
it.each([
  { nodeId: 13 },
  { ownerUserId: 8 },
  { status: 4 },
  { nodeShortDescription: 2 },
  { nodeThemeId: null },
  { nodeLogo: { url: 'https://images.example/old-logo.png' } },
  { coverImage: 3 },
])('show不把错误身份、状态或可选字段当成合法：%j', async (patch) => {
  const f = fixture();
  f.apis.nodeDetails.mockResolvedValue(ok({ ...fact(), ...patch }));
  await expect(readNodeInfo({ ...input(), apis: f.apis })).rejects.toThrow();
});
it('真正缺省的可选资料保留未知，不伪造空串或当前主题', async () => {
  const f = fixture();
  const raw: Record<string, unknown> = fact();
  delete raw.nodeThemeId;
  delete raw.nodeShortDescription;
  f.apis.nodeDetails.mockResolvedValue(ok(raw));
  expect(await readNodeInfo({ ...input(), apis: f.apis })).toMatchObject({
    nodeThemeId: null,
    nodeShortDescription: null,
  });
});
it.each([{ title: '' }, { title: 'x'.repeat(101) }, { intro: 'x'.repeat(1001) }, {}])(
  '非法或空更新零请求：%j',
  async (patch) => {
    const f = fixture();
    await expect(updateNode({ ...input(), ...patch, apis: f.apis })).rejects.toThrow();
    expect(f.apis.setNodeInfo).not.toHaveBeenCalled();
    expect(f.apis.uploadImage).not.toHaveBeenCalled();
    expect(listRemoteOperations(scope())).toEqual([]);
  },
);
it('标题100字符和简介1000字符组合只提交明确字段，其他信息保留', async () => {
  const f = fixture();
  const title = 't'.repeat(100),
    intro = 'i'.repeat(1000);
  const result = await updateNode({ ...input(), title, intro, apis: f.apis });
  expect(f.apis.setNodeInfo).toHaveBeenCalledExactlyOnceWith({
    nodeId: 12,
    nodeTitle: title,
    nodeShortDescription: intro,
  });
  expect(result).toMatchObject({
    changed: true,
    fields: ['nodeTitle', 'nodeShortDescription'],
    node: { ...fact(), nodeTitle: title, nodeShortDescription: intro },
  });
  expect(listRemoteOperations(scope())).toEqual([]);
});
it('简介显式空串清空，标题标识域名主题和图片均保留', async () => {
  const f = fixture();
  const result = await updateNode({ ...input(), intro: '  ', apis: f.apis });
  expect(f.apis.setNodeInfo).toHaveBeenCalledExactlyOnceWith({ nodeId: 12, nodeShortDescription: '' });
  expect(result.node).toEqual({ ...fact(), nodeShortDescription: '' });
});
it('同值零确认零上传零节点请求，仍重核完整节点', async () => {
  const f = fixture(),
    confirmWrite = vi.fn();
  expect(
    await updateNode({
      ...input(),
      title: ' Old title ',
      intro: 'Old intro',
      apis: f.apis,
      prompts: { ...headlessPrompts, confirmWrite },
    }),
  ).toMatchObject({ changed: false, fields: [] });
  expect(confirmWrite).not.toHaveBeenCalled();
  expect(f.apis.setNodeInfo).not.toHaveBeenCalled();
  expect(f.apis.uploadImage).not.toHaveBeenCalled();
  expect(f.apis.nodeDetails).toHaveBeenCalledTimes(2);
});
it('混合请求中原本同值的显式字段若在确认期变化也停止', async () => {
  const f = fixture();
  const confirmWrite = vi.fn(async () => {
    f.patch({ nodeTitle: 'Other title' });
    return 'yes';
  });
  await expect(
    updateNode({
      ...input(),
      title: 'Old title',
      intro: 'New intro',
      apis: f.apis,
      prompts: { ...headlessPrompts, confirmWrite },
    }),
  ).rejects.toMatchObject({ code: 'NODE_CHANGED' });
  expect(f.apis.setNodeInfo).not.toHaveBeenCalled();
  expect(listRemoteOperations(scope())).toEqual([]);
});
it('确认取消零上传零资料写入零日志', async () => {
  const f = fixture();
  await expect(
    updateNode({
      ...input(),
      logo: image(),
      apis: f.apis,
      prompts: {
        ...headlessPrompts,
        confirmWrite: async () => {
          throw new Error('synthetic cancel');
        },
      },
    }),
  ).rejects.toThrow();
  expect(f.apis.uploadImage).not.toHaveBeenCalled();
  expect(f.apis.setNodeInfo).not.toHaveBeenCalled();
  expect(listRemoteOperations(scope())).toEqual([]);
});
it('确认后使用同一PNG字节快照，上传成功才提交图片URL', async () => {
  const f = fixture(),
    logo = image();
  const original = Buffer.from('89504e470d0a1a0a0000000049454e44ae426082', 'hex');
  const confirmWrite = vi.fn(async () => {
    writeFileSync(logo, 'changed after preview');
    return 'yes';
  });
  const result = await updateNode({ ...input(), logo, apis: f.apis, prompts: { ...headlessPrompts, confirmWrite } });
  expect(f.apis.uploadImage).toHaveBeenCalledExactlyOnceWith({ file: original });
  expect(f.apis.setNodeInfo).toHaveBeenCalledExactlyOnceWith({
    nodeId: 12,
    nodeLogo: 'https://images.example/new.png',
  });
  expect(result.node).toEqual({ ...fact(), nodeLogo: 'https://images.example/new.png' });
});
it('第二张图片失败保留素材阶段事实，不提交节点或伪建资料日志', async () => {
  const f = fixture();
  f.apis.uploadImage
    .mockResolvedValueOnce(ok({ url: 'https://images.example/first.png' }))
    .mockRejectedValueOnce(new Error('synthetic timeout'));
  await expect(
    updateNode({ ...input(), logo: image('logo.png'), cover: image('cover.png'), apis: f.apis }),
  ).rejects.toMatchObject({
    code: 'NODE_IMAGE_UPLOAD_FAILED',
    message: expect.stringContaining('nodeUpdateSent=false'),
  });
  expect(f.apis.uploadImage).toHaveBeenCalledTimes(2);
  expect(f.apis.setNodeInfo).not.toHaveBeenCalled();
  expect(f.state()).toEqual(fact());
  expect(listRemoteOperations(scope())).toEqual([]);
});
it('上传后完整节点变化时保留用户修改，不发送资料请求', async () => {
  const f = fixture();
  f.apis.uploadImage.mockImplementation(async () => {
    f.patch({ nodeThemeId: 'new-other-theme' });
    return ok({ url: 'https://images.example/new.png' });
  });
  await expect(updateNode({ ...input(), logo: image(), apis: f.apis })).rejects.toMatchObject({ code: 'NODE_CHANGED' });
  expect(f.apis.setNodeInfo).not.toHaveBeenCalled();
  expect(listRemoteOperations(scope())).toEqual([]);
});
it.each(['confirm', 'upload'] as const)('%s期间环境变化停止保存，明确节点请求尚未发送', async (stage) => {
  const f = fixture();
  const changeEnvironment = () => {
    applyCliEnv({ flag: 'dev' });
  };
  const confirmWrite = vi.fn(async () => {
    if (stage === 'confirm') changeEnvironment();
    return 'yes';
  });
  f.apis.uploadImage.mockImplementation(async () => {
    if (stage === 'upload') changeEnvironment();
    return ok({ url: 'https://images.example/new.png' });
  });
  await expect(
    updateNode({ ...input(), logo: image(), apis: f.apis, prompts: { ...headlessPrompts, confirmWrite } }),
  ).rejects.toMatchObject({ code: 'NODE_CONTEXT_CHANGED', message: expect.stringContaining('nodeUpdateSent=false') });
  expect(f.apis.uploadImage).toHaveBeenCalledTimes(stage === 'upload' ? 1 : 0);
  expect(f.apis.setNodeInfo).not.toHaveBeenCalled();
  expect(listRemoteOperations(scope())).toEqual([]);
});
it('确认期间账号切换停止保存，不借新账号继续提交', async () => {
  const f = fixture();
  const confirmWrite = vi.fn(async () => {
    logoutAccount({ cwd: homeDir, homeDir });
    await loginAccount({
      cwd: homeDir,
      homeDir,
      loginName: 'different',
      password: 'synthetic',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 8, username: 'different', token: 'synthetic' } }),
    });
    return 'yes';
  });
  await expect(
    updateNode({ ...input(), title: 'New title', apis: f.apis, prompts: { ...headlessPrompts, confirmWrite } }),
  ).rejects.toMatchObject({ code: 'NODE_CONTEXT_CHANGED' });
  expect(f.apis.setNodeInfo).not.toHaveBeenCalled();
  expect(listRemoteOperations(scope())).toEqual([]);
});
it('节点保存成功响应但意外清空未传字段时保留sending', async () => {
  const f = fixture();
  f.apis.setNodeInfo.mockImplementation(async () => {
    f.patch({ nodeTitle: 'New title', nodeShortDescription: '' });
    return ok({});
  });
  await expect(updateNode({ ...input(), title: 'New title', apis: f.apis })).rejects.toMatchObject({
    code: 'NODE_WRITE_UNKNOWN',
  });
  expect(listRemoteOperations(scope())[0].operation).toMatchObject({ kind: 'node-info', state: 'sending' });
});
it('保存超时阻止同节点重复请求，迟到成功只读核验后显式收尾', async () => {
  const f = fixture();
  f.apis.setNodeInfo.mockRejectedValue(new Error('synthetic timeout'));
  await expect(updateNode({ ...input(), title: 'New title', apis: f.apis })).rejects.toMatchObject({
    code: 'NODE_WRITE_UNKNOWN',
  });
  const record = listRemoteOperations(scope())[0];
  expect(
    await recoverNode({ ...input(), operationId: record.operation.operationId, apply: true, apis: f.apis }),
  ).toMatchObject({ confirmed: false, closed: false });
  await expect(
    updateNode({ ...input(), cwd: path.join(homeDir, 'other'), title: 'Retry', apis: f.apis }),
  ).rejects.toMatchObject({ code: 'REMOTE_OPERATION_PENDING', message: expect.stringContaining('node recover') });
  f.patch({ nodeTitle: 'New title' });
  expect(await recoverNode({ ...input(), operationId: record.operation.operationId, apis: f.apis })).toMatchObject({
    confirmed: true,
    closed: false,
  });
  expect(listRemoteOperations(scope())).toHaveLength(1);
  expect(
    await recoverNode({ ...input(), operationId: record.operation.operationId, apply: true, apis: f.apis }),
  ).toMatchObject({ confirmed: true, closed: true });
  expect(f.apis.setNodeInfo).toHaveBeenCalledTimes(1);
  expect(f.apis.uploadImage).not.toHaveBeenCalled();
  expect(listRemoteOperations(scope())).toEqual([]);
});
it('明确拒绝只在完整旧资料未变时收尾，永不重发', async () => {
  const f = fixture();
  f.apis.setNodeInfo.mockResolvedValue({ ret: 1, errCode: 42, data: null });
  await expect(updateNode({ ...input(), intro: 'New', apis: f.apis })).rejects.toMatchObject({
    code: 'NODE_WRITE_REJECTED',
  });
  const record = listRemoteOperations(scope())[0];
  f.patch({ nodeThemeId: 'changed-theme' });
  expect(
    await recoverNode({ ...input(), operationId: record.operation.operationId, apply: true, apis: f.apis }),
  ).toMatchObject({ confirmed: false, closed: false });
  f.patch({ nodeThemeId: 'old-theme' });
  expect(
    await recoverNode({ ...input(), operationId: record.operation.operationId, apply: true, apis: f.apis }),
  ).toMatchObject({ confirmed: true, closed: true });
  expect(f.apis.setNodeInfo).toHaveBeenCalledTimes(1);
});
it('prepared可显式收尾且保留当前资料，两种恢复入口不互相认领', async () => {
  const f = fixture();
  const record = createRemoteOperation(scope(), {
    kind: 'node-info',
    targetType: 2,
    targetId: '12',
    sourceId: '12',
    policyIds: [],
    previousIds: [],
    requestSha256: 'a'.repeat(64),
    previousStateSha256: 'b'.repeat(64),
    desiredStateSha256: 'c'.repeat(64),
  });
  expect(await recoverExhibit({ ...input(), apis: f.apis })).toEqual({ operations: [] });
  await expect(
    recoverExhibit({ ...input(), operationId: record.operation.operationId, apis: f.apis }),
  ).rejects.toMatchObject({ code: 'EXHIBIT_RECOVERY_NOT_FOUND' });
  f.patch({ nodeTitle: 'Later edit' });
  expect(
    await recoverNode({ ...input(), operationId: record.operation.operationId, apply: true, apis: f.apis }),
  ).toMatchObject({ confirmed: true, closed: true, node: { nodeTitle: 'Later edit' } });
  expect(f.apis.setNodeInfo).not.toHaveBeenCalled();
});

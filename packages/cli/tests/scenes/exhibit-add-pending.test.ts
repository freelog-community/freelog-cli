/** Drive the registered exhibit add and recovery commands through the SDK with an isolated transport. */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../../src/bin/program';
import * as tty from '../../src/core/tty';
import { onlineResource } from '../../src/domain/resource/online';
import { getAuthSearchCwd, setAuthSearchCwd } from '../../src/local/auth';
import { createIdentity } from '../../src/local/identity';
import * as operations from '../../src/local/remoteOperations';
import { FUtil } from '../../src/platform/api';
import { bootstrapPlatform } from '../../src/platform/bootstrap';
import { loginDomainWorkspace, useDomainWorkspace } from '../helpers/domain-workspace';

const originalAdapter = FUtil.Axios.defaults.adapter;
const { AxiosError } = createRequire(new URL('../../../tools-lib/package.json', import.meta.url))('axios');
const node = (nodeId: number) => ({
  nodeId,
  nodeTitle: `节点 ${nodeId}`,
  nodeName: `node${nodeId}`,
  ownerUserId: 7,
  status: 1,
});
const exhibit = {
  presentableId: 'previous-exhibit',
  presentableName: 'previous',
  presentableTitle: '已上架展品',
  nodeId: 12,
  onlineStatus: 1,
  subjectType: 1,
  version: '1.0.0',
  policies: [],
  resourceInfo: { resourceId: 'source', resourceType: ['图片'] },
};
const source = {
  resourceId: 'source',
  resourceName: 'alice/source',
  resourceTitle: '来源资源',
  subjectType: 1,
  resourceTypeCode: 'RT005001',
  latestVersion: '1.0.0',
  policies: [{ policyId: 'free', policyName: '免费策略', policyText: 'FOR PUBLIC', status: 1 }],
  baseUpcastResources: [],
};
const ok = (data: unknown) => ({ ret: 0, errCode: 0, data });

describe('展品签入与主 CLI 恢复记录边界', () => {
  let cwd: string;
  let homeDir: string;
  let secondCwd: string;
  let previousAuthCwd: string;
  useDomainWorkspace((workspace) => ({ cwd, homeDir } = workspace));
  const scope = (): operations.RemoteOperationScope => ({ env: 'test', userId: 7, homeDir });

  beforeEach(async () => {
    previousAuthCwd = getAuthSearchCwd();
    vi.spyOn(os, 'homedir').mockReturnValue(homeDir);
    secondCwd = path.join(cwd, 'separate-project');
    mkdirSync(secondCwd);
    await loginDomainWorkspace(cwd, homeDir);
    await loginDomainWorkspace(secondCwd, homeDir);
    bootstrapPlatform();
  });

  afterEach(() => {
    FUtil.Axios.defaults.adapter = originalAdapter;
    setAuthSearchCwd(previousAuthCwd);
  });

  function startPending(target = scope()) {
    const record = operations.createRemoteOperation(target, {
      kind: 'exhibit-shelf',
      targetType: 2,
      sourceId: '12',
      targetId: exhibit.presentableId,
      onlineStatus: 1,
      policyIds: [],
      previousIds: [],
      requestSha256: 'a'.repeat(64),
      previousStateSha256: 'b'.repeat(64),
    });
    return operations.markRemoteOperationSending(target, record);
  }

  function mockPlatform({ reuse = false } = {}) {
    const post = vi.fn(async (_body: unknown): Promise<unknown> => ok({ presentableId: 'new-exhibit' }));
    FUtil.Axios.defaults.adapter = async (config) => {
      const { method, url } = config;
      let data: unknown;
      if (method === 'get' && url === '/v2/nodes') data = ok({ dataList: [node(12), node(13)], totalItem: 2 });
      else if (method === 'get' && url === '/v2/nodes/12') data = ok(node(12));
      else if (method === 'get' && url === '/v2/nodes/13') data = ok(node(13));
      else if (method === 'get' && url === '/v2/resources/source') data = ok(source);
      else if (method === 'get' && url === '/v2/resources/source/versions') {
        data = ok([{ resourceId: 'source', version: '1.0.0' }]);
      } else if (method === 'get' && url === '/v2/resources/types/getInfoByCode') {
        data = ok({ presentableConfig: { versionShowMode: 0 } });
      } else if (method === 'get' && url === '/v2/presentables/list') {
        data = ok(reuse ? [exhibit] : []);
      } else if (method === 'get' && url === '/v2/presentables/detail') data = ok(null);
      else if (method === 'get' && url === `/v2/presentables/${exhibit.presentableId}`) data = ok(exhibit);
      else if (method === 'post' && url === '/v2/presentables') data = await post(JSON.parse(config.data));
      else throw new Error(`Unexpected synthetic route: ${method} ${url}`);
      return { config, status: 200, statusText: 'OK', headers: {}, data };
    };
    return post;
  }

  async function command(args: string[], json = true, workspace = secondCwd) {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const success = vi.spyOn(console, 'log').mockImplementation((value) => stdout.push(String(value)));
    try {
      const code = await runCli([...args, '--env', 'test', '--cwd', workspace, ...(json ? ['--json'] : [])], {
        writeOut: (value) => stdout.push(value),
        writeErr: (value) => stderr.push(value),
      });
      return { code, stdout: stdout.join(''), stderr: stderr.join('') };
    } finally {
      success.mockRestore();
    }
  }

  const add = (id: number) => [
    'exhibit',
    'add',
    'source',
    '--node',
    String(id),
    '--name',
    'new-exhibit',
    '--sign-policy',
    'source=free',
    '--yes',
  ];

  it('同一个来源资源留有上下架待办时，注册的展品签入仍可实际提交', async () => {
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'source',
      name: 'source',
      typeCode: 'IMAGE',
      filePath: 'image.png',
      env: 'test',
    });
    await expect(
      onlineResource({
        cwd,
        homeDir,
        yes: true,
        apis: {
          info: async () => ok({ ...source, userId: 7, status: 4 }),
          update: async () => {
            throw new Error('connection lost');
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'SHELF_RESULT_UNKNOWN' });
    expect(operations.listResourceShelfOperations(scope())).toHaveLength(1);

    const post = mockPlatform();
    expect(await command(add(12), true, cwd)).toMatchObject({ code: 0 });
    expect(post).toHaveBeenCalledOnce();
    expect(operations.listResourceShelfOperations(scope())).toHaveLength(1);
  });

  it('跨目录存在同节点未决记录时仍可签入，原记录可独立核验和收尾', async () => {
    const record = startPending();
    const operationId = record.operation.operationId;
    const post = mockPlatform();
    const reads = vi.spyOn(operations, 'listRemoteOperations');
    post.mockImplementationOnce(async () => {
      expect(operations.isRemoteOperationLockHeld(scope())).toBe(false);
      return ok({ presentableId: 'new-exhibit' });
    });
    const created = await command(add(12));
    expect(created.code).toBe(0);
    expect(created.stderr).toBe('');
    expect(JSON.parse(created.stdout)).toMatchObject({ exhibitId: 'new-exhibit', nodeId: 12, reused: false });
    expect(reads).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ nodeId: 12 }));
    expect(operations.listRemoteOperations(scope())).toEqual([record]);

    const verified = await command(['exhibit', 'recover', operationId], true, cwd);
    expect(verified.code).toBe(0);
    expect(JSON.parse(verified.stdout)).toMatchObject({ confirmed: true, closed: false });
    const closed = await command(['exhibit', 'recover', operationId, '--apply', '--yes'], true, cwd);
    expect(closed.code).toBe(0);
    expect(JSON.parse(closed.stdout)).toMatchObject({ confirmed: true, closed: true });
    expect(operations.listRemoteOperations(scope())).toEqual([]);

    expect(post).toHaveBeenCalledOnce();
  });

  it('交互确认期间新增同节点记录时，仍向最终选中的节点提交一次', async () => {
    const post = mockPlatform();
    vi.spyOn(tty, 'isInteractive').mockReturnValue(true);
    const select = vi.spyOn(tty, 'selectQuestion').mockResolvedValue('12');
    let operationId = '';
    const confirm = vi.spyOn(tty, 'confirmWrite').mockImplementation(async () => {
      expect(operations.isRemoteOperationLockHeld(scope())).toBe(false);
      operationId = startPending().operation.operationId;
      return 'yes';
    });
    const created = await command(
      ['exhibit', 'add', 'source', '--name', 'new-exhibit', '--title', '新展品', '--sign-policy', 'source=free'],
      false,
    );
    expect(created.code).toBe(0);
    expect(JSON.parse(created.stdout)).toMatchObject({ exhibitId: 'new-exhibit', nodeId: 12, reused: false });
    expect(select).toHaveBeenCalledOnce();
    expect(confirm).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ nodeId: 12 }));
    expect(operations.listRemoteOperations(scope()).map((record) => record.operation.operationId)).toEqual([
      operationId,
    ]);
  });

  it('同节点已有展品管理操作仍会拦截，并保留原恢复入口', async () => {
    const record = startPending();
    const post = mockPlatform();
    const blocked = await command(['exhibit', 'offline', exhibit.presentableId, '--yes']);
    expect(blocked.code).toBe(6);
    expect(JSON.parse(blocked.stdout)).toMatchObject({
      code: 'REMOTE_OPERATION_PENDING',
      message: expect.stringContaining(`exhibit recover ${record.operation.operationId}`),
    });
    expect(post).not.toHaveBeenCalled();
    expect(operations.listRemoteOperations(scope())).toEqual([record]);
  });

  it('只读复用与用户取消均不检查未决记录或发送请求', async () => {
    startPending();
    let post = mockPlatform({ reuse: true });
    const reads = vi.spyOn(operations, 'listRemoteOperations');
    const reused = await command(['exhibit', 'add', 'source', '--node', '12', '--name', 'new-exhibit']);
    expect(reused.code).toBe(0);
    expect(JSON.parse(reused.stdout)).toMatchObject({ exhibitId: exhibit.presentableId, reused: true });
    expect(post).not.toHaveBeenCalled();

    post = mockPlatform();
    vi.spyOn(tty, 'isInteractive').mockReturnValue(true);
    vi.spyOn(tty, 'confirmWrite').mockRejectedValue(Object.assign(new Error('cancelled'), { name: 'ExitPromptError' }));
    const cancelled = await command(
      [
        'exhibit',
        'add',
        'source',
        '--node',
        '12',
        '--name',
        'new-exhibit',
        '--title',
        '新展品',
        '--sign-policy',
        'source=free',
      ],
      false,
    );
    expect(cancelled.code).toBe(8);
    expect(reads).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it('明确业务拒绝和提交后断连继续独立报错', async () => {
    const post = mockPlatform();
    post.mockResolvedValueOnce({ ret: 0, errCode: 77, msg: '平台拒绝此操作', data: null });
    const rejected = await command(add(12));
    expect(rejected.code).toBe(5);
    expect(rejected.stdout).toContain('平台拒绝此操作');
    post.mockRejectedValueOnce(new Error('SYNTHETIC_CONNECTION_LOST'));
    const unknown = await command(add(12));
    expect(unknown.code).toBe(6);
    expect(JSON.parse(unknown.stdout)).toMatchObject({ code: 'EXHIBIT_CREATE_UNKNOWN' });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it.each([
    [403, { msg: '无权操作该节点' }],
    [403, { msg: 'Authorization: Bearer synthetic-secret' }],
    [403, '<html>proxy response</html>'],
    [503, { msg: '平台暂不可用' }],
  ])('FLCLI-80 移交期间由授权包处理 HTTP %i，保留单次提交及查回提示', async (status, data) => {
    const post = mockPlatform();
    post.mockRejectedValueOnce(new AxiosError('private diagnostics', 'ERR_BAD_REQUEST', {}, {}, { status, data }));
    const result = await command(add(13));
    expect(result.code).toBe(6);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout)).toEqual({
      code: 'EXHIBIT_CREATE_UNKNOWN',
      message: '创建展品结果未确认，请查询节点展品，勿直接重试',
      category: 'result_unknown',
      outcome: 'unknown',
    });
    expect(result.stdout).not.toMatch(/synthetic-secret|private diagnostics|proxy response/u);
    expect(post).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ nodeId: 13 }));
    expect(operations.listRemoteOperations(scope())).toEqual([]);
    expect(operations.isRemoteOperationLockHeld(scope())).toBe(false);
  });
});

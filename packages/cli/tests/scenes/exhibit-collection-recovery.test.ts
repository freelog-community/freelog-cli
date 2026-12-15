/**
 * EC-R2/R3：只替换HTTP传输与系统凭据，不替换命令、领域或默认SDK。
 * 固定反例是平台已返回批量失败分区、随后目录GET失败；恢复不得丢结果或重发POST。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createProgram, runCli } from '../../src/bin/program';
import { bootstrapPlatform } from '../../src/platform/bootstrap';
import { FUtil } from '../../src/platform/api';
import { getAuthSearchCwd, setAuthSearchCwd } from '../../src/local/auth';
import { listRemoteOperations } from '../../src/local/remoteOperations';
import { resetEnvForTests } from '../../src/domain/env';
import { loginDomainWorkspace } from '../helpers/domain-workspace';
import { exhibit, member } from '../domain/exhibit/collection/collection-features-fixture';

const originalAdapter = FUtil.Axios.defaults.adapter;
let cwd: string, homeDir: string, previousAuthCwd: string;
let originalExitCode: typeof process.exitCode;
let stdout: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  previousAuthCwd = getAuthSearchCwd();
  originalExitCode = process.exitCode;
  cwd = mkdtempSync(path.join(os.tmpdir(), 'freelog-collection-command-'));
  homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-collection-command-home-'));
  vi.spyOn(os, 'homedir').mockReturnValue(homeDir);
  await loginDomainWorkspace(cwd, homeDir);
  bootstrapPlatform();
  stdout = vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  FUtil.Axios.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
  setAuthSearchCwd(previousAuthCwd);
  resetEnvForTests();
  process.exitCode = originalExitCode;
  rmSync(cwd, { recursive: true, force: true });
  rmSync(homeDir, { recursive: true, force: true });
});

async function command(args: string[], throughEntry = false) {
  stdout.mockClear();
  process.exitCode = 0;
  const argv = [...args, '--cwd', cwd, '--env', 'test', '--json'];
  if (throughEntry) {
    // 与bin/index一致：消费runCli返回码，不能只观察action尚未被入口覆盖的进程全局值。
    process.exitCode = await runCli(argv, { from: 'user' });
  } else {
    await createProgram().exitOverride().parseAsync(argv, { from: 'user' });
  }
  // 机器输出恰好一份JSON，过程提示不得混到stdout中。
  expect(stdout.mock.calls).toHaveLength(1);
  expect(stdout.mock.calls[0]).toHaveLength(1);
  return JSON.parse(String(stdout.mock.calls[0][0]));
}

it.each([
  { status: 'partial', failedIds: ['b'], expectedIds: ['a', 'base'] },
  { status: 'failed', failedIds: ['a', 'b'], expectedIds: ['base'] },
])('默认SDK批量添加$status后GET故障→只读恢复→apply保留失败明细且不重发', async ({ status, failedIds, expectedIds }) => {
  let rows = [member('base')];
  let failNextRead = false;
  const writes: { method: string; url: string; data: unknown }[] = [];
  const unexpected: string[] = [];
  FUtil.Axios.defaults.adapter = async (config) => {
    let data: unknown;
    const method = config.method;
    const url = config.url;
    if (method === 'get' && url === '/v2/nodes/12') {
      data = { nodeId: 12, ownerUserId: 7, status: 1, nodeTitle: '节点', nodeName: 'node' };
    } else if (method === 'get' && url?.startsWith('/v2/presentables/') && !url.includes('/catalogues/')) {
      const id = url.slice('/v2/presentables/'.length);
      expect(['collection', 'a', 'b']).toContain(id);
      data = exhibit(id);
    } else if (method === 'get' && url === '/v2/presentables/catalogues/collection/items') {
      expect(config.params).toEqual({
        skip: 0,
        limit: 50,
        sortField: 'sortId',
        sortType: 1,
        isLoadLatestVersionInfo: 1,
      });
      if (failNextRead) {
        failNextRead = false;
        throw new Error('SYNTHETIC_POST_ACK_READ_FAILURE');
      }
      data = { totalItem: rows.length, dataList: rows };
    } else if (method === 'post' && url === '/v2/presentables/catalogues/collection/items') {
      const body = JSON.parse(config.data);
      writes.push({ method, url, data: body });
      expect(writes).toHaveLength(1);
      expect(body).toEqual({ addCollectionItems: [{ presentableId: 'a' }, { presentableId: 'b' }] });
      if (status === 'partial') rows = [member('base'), member('a', 20)];
      failNextRead = true;
      data = { addFailedItems: failedIds.map((presentableId) => ({ presentableId, reason: '平台拒绝该成员' })) };
    } else {
      unexpected.push(`${method} ${url}`);
      throw new Error('UNEXPECTED_SYNTHETIC_REQUEST');
    }
    return { config, status: 200, statusText: 'OK', headers: {}, data: { ret: 0, errCode: 0, data } };
  };

  await expect(
    command(['exhibit', 'collection', 'item', 'add', 'collection', '--exhibit', 'a', '--exhibit', 'b', '--yes']),
  ).rejects.toMatchObject({ code: 'EXHIBIT_COLLECTION_WRITE_UNKNOWN' });
  expect(stdout.mock.calls).toHaveLength(0);
  const scope = { env: 'test' as const, userId: 7, homeDir };
  const pending = listRemoteOperations(scope);
  expect(pending).toHaveLength(1);
  const saved = pending[0];
  expect(saved.operation).toMatchObject({
    kind: 'exhibit-collection-edit',
    state: 'sending',
    collectionAction: 'add',
    collectionSelectionIds: ['a', 'b'],
    collectionOutcome: { failedIds },
  });
  const operationId = saved.operation.operationId;
  const expected = {
    action: 'add',
    confirmed: true,
    exhibitId: 'collection',
    operationId,
    businessResult: { status, failedIds, state: { collectionId: 'collection', nodeId: 12, exhibitIds: expectedIds } },
  };
  expect(await command(['exhibit', 'recover', operationId], true)).toEqual({ ...expected, closed: false });
  expect(process.exitCode).toBe(1);
  expect(listRemoteOperations(scope)).toEqual([saved]);
  expect(await command(['exhibit', 'recover', operationId, '--apply', '--yes'], true)).toEqual({
    ...expected,
    closed: true,
  });
  expect(process.exitCode).toBe(1);
  expect(listRemoteOperations(scope)).toEqual([]);
  expect(rows.map((row) => row.mountPresentableInfo.presentableId).sort()).toEqual(expectedIds);
  expect(writes).toEqual([
    {
      method: 'post',
      url: '/v2/presentables/catalogues/collection/items',
      data: { addCollectionItems: [{ presentableId: 'a' }, { presentableId: 'b' }] },
    },
  ]);
  expect(unexpected).toEqual([]);
});

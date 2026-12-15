/** FLCLI-63/66：贯穿真实参数解析、列表用例与 SDK，仅替换隔离凭据和传输。 */
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runCli } from '../../src/bin/program';
import { resetEnvForTests } from '../../src/domain/env';
import { getAuthSearchCwd, setAuthSearchCwd } from '../../src/local/auth';
import { FUtil } from '../../src/platform/api';
import { bootstrapPlatform } from '../../src/platform/bootstrap';
import { loginDomainWorkspace } from '../helpers/domain-workspace';

const commands = [
  ['exhibit', 'list'],
  ['node', 'list'],
  ['node', 'theme', 'list'],
  ['market', 'search'],
  ['exhibit', 'collection', 'list'],
  ['exhibit', 'collection', 'item', 'list', 'collection'],
];
const originalAdapter = FUtil.Axios.defaults.adapter;
let cwd: string;
let homeDir: string;
let previousAuthCwd: string;

beforeEach(async () => {
  previousAuthCwd = getAuthSearchCwd();
  cwd = mkdtempSync(path.join(os.tmpdir(), 'freelog-page-project-'));
  homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-page-home-'));
  vi.spyOn(os, 'homedir').mockReturnValue(homeDir);
  await loginDomainWorkspace(cwd, homeDir);
  bootstrapPlatform();
});

afterEach(() => {
  FUtil.Axios.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
  setAuthSearchCwd(previousAuthCwd);
  resetEnvForTests();
  rmSync(cwd, { recursive: true, force: true });
  rmSync(homeDir, { recursive: true, force: true });
});

async function command(args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const log = vi.spyOn(console, 'log').mockImplementation((text: string) => {
    out.push(text);
  });
  try {
    const status = await runCli([...args, '--json', '--env', 'test', '--cwd', cwd], {
      from: 'user',
      writeOut: (text) => out.push(text),
      writeErr: (text) => err.push(text),
    });
    expect(err).toEqual([]);
    expect(out).toHaveLength(1);
    return { status, output: JSON.parse(out[0]!) };
  } finally {
    log.mockRestore();
  }
}

it.each(commands.map((args) => ({ entry: args.join(' '), args })))(
  '$entry 拒绝非法最终页且零请求',
  async ({ args }) => {
    const adapter = vi.fn(async () => {
      throw new Error('UNEXPECTED_SYNTHETIC_REQUEST');
    });
    FUtil.Axios.defaults.adapter = adapter;
    for (const page of ['0', '-1', '1.5']) {
      expect(await command([...args, '--page', page])).toEqual({
        status: 2,
        output: { code: 'NODE_PAGE_INVALID', message: '页码须为正整数', category: 'input', outcome: 'error' },
      });
    }
    expect(adapter).not.toHaveBeenCalled();
  },
);

it('共用分页帮助明确从1开始和重复参数规则', async () => {
  for (const args of commands) {
    const out: string[] = [];
    expect(await runCli([...args, '--help'], { from: 'user', writeOut: (text) => out.push(text) })).toBe(0);
    expect(out.join('')).toMatch(/--page <n>\s+页码，从1开始，每页50条，重复指定时取最后一个值/u);
  }
});

it('展品列表重复页码由最后一个值决定，明确区分超范围与坏响应', async () => {
  let pageData: unknown = { totalItem: 0, dataList: [] };
  const requests: { method: string | undefined; url: string | undefined; skip?: number }[] = [];
  FUtil.Axios.defaults.adapter = async (config) => {
    requests.push({ method: config.method, url: config.url, skip: config.params?.skip });
    const node = { nodeId: 12, ownerUserId: 7, status: 1, nodeTitle: '节点', nodeName: 'node' };
    if (config.method !== 'get' || !['/v2/nodes/12', '/v2/presentables'].includes(config.url ?? ''))
      throw new Error('UNEXPECTED_SYNTHETIC_REQUEST');
    return {
      config,
      status: 200,
      statusText: 'OK',
      headers: {},
      data: { ret: 0, errCode: 0, data: config.url === '/v2/nodes/12' ? node : pageData },
    };
  };
  const args = ['exhibit', 'list', '--node', '12'];
  const nodeRead = { method: 'get', url: '/v2/nodes/12', skip: undefined };
  const pageRead = (skip: number) => ({ method: 'get', url: '/v2/presentables', skip });
  expect(await command([...args, '--page', '0', '--page=1'])).toEqual({
    status: 0,
    output: { page: 1, pageSize: 50, total: 0, hasPrevious: false, hasNext: false, data: [] },
  });
  expect(requests.splice(0)).toEqual([nodeRead, pageRead(0)]);
  expect(await command([...args, '--page=1', '--page', '0'])).toMatchObject({
    status: 2,
    output: { code: 'NODE_PAGE_INVALID', category: 'input' },
  });
  expect(requests).toEqual([]);
  expect(await command([...args, '--page', '2'])).toEqual({
    status: 2,
    output: { code: 'NODE_PAGE_INVALID', message: '页码超出当前列表范围', category: 'input', outcome: 'error' },
  });
  expect(requests.splice(0)).toEqual([nodeRead, pageRead(50)]);
  pageData = { totalItem: 1, dataList: [] };
  expect(await command([...args, '--page', '1'])).toEqual({
    status: 1,
    output: {
      code: 'EXHIBIT_LIST_INVALID',
      message: '分页结果不完整，已停止而不猜测下一页',
      category: 'other',
      outcome: 'error',
    },
  });
  expect(requests).toEqual([nodeRead, pageRead(0)]);
});

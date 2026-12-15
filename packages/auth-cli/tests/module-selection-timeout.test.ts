/** 真实SDK适配器验证正式命令读写的截止处理；合成运行上下文不登录、不联网。 */
import { FServiceAPI, FUtil } from '@freelog-cli/tools-lib2/node';
import { Command } from 'commander';
import { afterEach, expect, it, vi } from 'vitest';
import { AUTH_MODULE_PROTOCOL, type AuthRuntime } from '../src/module/contract.js';
import { AuthCommandError } from '../src/module/error.js';
import { registerAuthCommands } from '../src/module/register.js';

const originalAdapter = FUtil.Axios.defaults.adapter;
afterEach(() => {
  FUtil.Axios.defaults.adapter = originalAdapter;
  vi.useRealTimers();
});

const phases = [
  { name: 'nodeList', path: '/v2/nodes', args: ['--version', '1.0.0'] },
  { name: 'source', path: '/v2/resources/source', args: ['--node', '12'] },
  { name: 'versions', path: '/v2/resources/source/versions', args: ['--node', '12'] },
  { name: 'create', path: '/v2/presentables', args: ['--node', '12', '--sign-policy', 'source=policy'], write: true },
];

it.each(phases)('$name request aborts the real SDK at 15s with the correct outcome', async (phase) => {
  vi.useFakeTimers();
  const source = {
    resourceId: 'source',
    resourceName: 'author/source',
    resourceTitle: 'Source',
    subjectType: 1,
    resourceTypeCode: 'RT006',
    latestVersion: '1.0.0',
    status: 1,
    policies: [{ policyId: 'policy', policyName: 'Free', policyText: 'FOR PUBLIC', status: 1 }],
    baseUpcastResources: [],
  };
  let release: (() => void) | undefined;
  let signal: { readonly aborted?: boolean } | undefined;
  let timeout: number | undefined;
  let openRequests = 0;
  const requests: { url: string; method: string | undefined }[] = [];
  FUtil.Axios.defaults.adapter = async (config) => {
    const url = config.url ?? '';
    requests.push({ url, method: config.method });
    if (url === phase.path) {
      signal = config.signal;
      timeout = config.timeout;
      openRequests++;
      return new Promise((_resolve, reject) => {
        let closed = false;
        release = () => {
          if (closed) return;
          closed = true;
          openRequests--;
          reject(new Error('synthetic stalled SDK read closed'));
        };
        config.signal?.addEventListener?.('abort', release);
      });
    }
    const node = { nodeId: 12, ownerUserId: 7, status: 1, nodeName: 'node', nodeTitle: 'Node' };
    let data: unknown;
    if (url === '/v2/nodes/12') data = node;
    else if (url === '/v2/resources/source') data = source;
    else if (url === '/v2/resources/source/versions') data = [{ resourceId: 'source', version: '1.0.0' }];
    else if (url === '/v2/resources/types/getInfoByCode') data = { presentableConfig: { versionShowMode: 0 } };
    else if (url === '/v2/presentables/list') data = [];
    else if (url === '/v2/presentables/detail') data = null;
    else throw new Error('unexpected SDK request');
    return { config, status: 200, statusText: 'OK', headers: {}, data: { ret: 0, errCode: 0, data } };
  };
  const output = vi.fn();
  const create = vi.fn(() => {
    throw new Error('selection must not create a journal');
  });
  const runtime: AuthRuntime = {
    account: { env: 'test', userId: 7 },
    sdk: FServiceAPI,
    assertAccount: vi.fn(),
    yes: phase.write === true,
    prompts: {
      isInteractive: () => !phase.write,
      askInput: vi.fn(),
      selectQuestion: vi.fn(),
      selectMany: vi.fn(),
      confirmWrite: vi.fn(),
    },
    reporter: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
    journal: { withLock: (run) => run(), list: () => [], create, sending: vi.fn(), rejected: vi.fn(), close: vi.fn() },
  };
  const root = new Command('freelog-cli');
  const exhibit = root.command('exhibit');
  registerAuthCommands({
    protocolVersion: AUTH_MODULE_PROTOCOL,
    register: (_parent, command) => {
      exhibit.addCommand(command);
    },
    options: () => ({ yes: phase.write }),
    runtime: () => runtime,
    output,
  });
  let settled = false;
  const task = root.parseAsync(['exhibit', 'add', 'source', '--name', 'demo', ...phase.args], { from: 'user' }).then(
    () => {
      settled = true;
      return 'SUCCESS';
    },
    (error: unknown) => {
      settled = true;
      return error;
    },
  );
  try {
    await vi.advanceTimersByTimeAsync(15001);
    expect(settled).toBe(true);
    const error = await task;
    expect(error).toBeInstanceOf(AuthCommandError);
    expect(error).toMatchObject(
      phase.write
        ? { code: 'EXHIBIT_CREATE_UNKNOWN', category: 'result_unknown' }
        : { code: 'AUTH_REQUEST_TIMEOUT', category: 'other' },
    );
    expect(timeout).toBe(15000);
    expect(signal?.aborted).toBe(true);
    expect(openRequests).toBe(0);
    expect(requests.filter((request) => request.url === phase.path)).toHaveLength(1);
    expect(requests.filter((request) => request.method !== 'get')).toEqual(
      phase.write ? [{ url: phase.path, method: 'post' }] : [],
    );
    expect(create).not.toHaveBeenCalled();
    expect(output).not.toHaveBeenCalled();
    expect(runtime.prompts.selectQuestion).not.toHaveBeenCalled();
    expect(runtime.prompts.askInput).not.toHaveBeenCalled();
    const count = requests.length;
    await vi.advanceTimersByTimeAsync(30000);
    expect(requests).toHaveLength(count);
  } finally {
    release?.();
    await task;
  }
});

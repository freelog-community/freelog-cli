import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loginAccount } from '../../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { addExhibit } from '../../helpers/auth-module';
import { FUtil } from '../../../src/platform/api';
import { listRemoteOperations } from '../../../src/local/remoteOperations';

let homeDir: string;
let previousAdapter: typeof FUtil.Axios.defaults.adapter;
beforeEach(async () => {
  previousAdapter = FUtil.Axios.defaults.adapter;
  homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-auth-sdk-read-'));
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
  FUtil.Axios.defaults.adapter = previousAdapter;
  vi.useRealTimers();
  resetEnvForTests();
  rmSync(homeDir, { recursive: true, force: true });
});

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
const node = { nodeId: 12, ownerUserId: 7, status: 1, nodeName: 'node', nodeTitle: 'Node' };
const phases = [
  { name: 'node', url: '/v2/nodes/12', data: node },
  { name: 'source', url: '/v2/resources/source', data: source },
  { name: 'duplicates', url: '/v2/presentables/list', data: [] },
  { name: 'versions', url: '/v2/resources/source/versions', data: [{ resourceId: 'source', version: '1.0.0' }] },
  { name: 'config', url: '/v2/resources/types/getInfoByCode', data: { presentableConfig: { versionShowMode: 0 } } },
  { name: 'name', url: '/v2/presentables/detail', data: null },
];

it.each(phases)(
  '$name receives the step deadline and cancels its actual SDK adapter before returning',
  async (phase) => {
    vi.useFakeTimers();
    let aborted = false;
    let openReads = 0;
    let signal: { readonly aborted?: boolean } | undefined;
    let timeout: number | undefined;
    let release: (() => void) | undefined;
    const requests: { method: string | undefined; url: string | undefined }[] = [];
    FUtil.Axios.defaults.adapter = async (config) => {
      requests.push({ method: config.method, url: config.url });
      const route = phases.find(({ url }) => url === config.url);
      if (config.method !== 'get' || !route) throw new Error('Unexpected exhibit SDK request');
      if (route === phase) {
        signal = config.signal;
        timeout = config.timeout;
        openReads++;
        return new Promise((_resolve, reject) => {
          let closed = false;
          release = () => {
            if (closed) return;
            closed = true;
            openReads--;
            reject(new Error('synthetic adapter closed'));
          };
          config.signal?.addEventListener?.('abort', () => {
            aborted = true;
            release?.();
          });
        });
      }
      return { config, status: 200, statusText: 'OK', headers: {}, data: { ret: 0, errCode: 0, data: route.data } };
    };
    let settled = false;
    const task = addExhibit({
      cwd: homeDir,
      homeDir,
      node: 12,
      source: 'source',
      name: 'demo',
      version: '1.0.0',
      yes: true,
      signPolicies: ['source=policy'],
    })
      .catch((error: unknown) => error)
      .finally(() => {
        settled = true;
      });
    try {
      await vi.advanceTimersByTimeAsync(15001);
      expect(settled).toBe(true);
      expect(await task).toMatchObject({ code: 'AUTH_REQUEST_TIMEOUT', category: 'other' });
      expect(timeout).toBe(15000);
      expect(signal?.aborted).toBe(true);
      expect(aborted).toBe(true);
      expect(openReads).toBe(0);
      expect(requests.filter(({ url }) => url === phase.url)).toEqual([{ method: 'get', url: phase.url }]);
      expect(requests.filter(({ method }) => method !== 'get')).toEqual([]);
      expect(listRemoteOperations({ homeDir, env: 'test', userId: 7 })).toEqual([]);
      const requestsAtDeadline = requests.length;
      await vi.advanceTimersByTimeAsync(30000);
      expect(requests).toHaveLength(requestsAtDeadline);
      expect(listRemoteOperations({ homeDir, env: 'test', userId: 7 })).toEqual([]);
    } finally {
      release?.();
      await vi.advanceTimersByTimeAsync(15001);
      await task;
    }
  },
);

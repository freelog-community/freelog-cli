import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loginAccount } from '../../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { addExhibit } from '../../helpers/auth-module';
import { listRemoteOperations } from '../../../src/local/remoteOperations';
import { headlessPrompts } from '../../../src/core/headlessInteraction';
import type { ExhibitApis } from '../../../src/domain/exhibit/access';
import { FUtil } from '../../../src/platform/api';

let homeDir: string;
let previousAdapter: typeof FUtil.Axios.defaults.adapter;
beforeEach(async () => {
  previousAdapter = FUtil.Axios.defaults.adapter;
  homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-auth-deadline-'));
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

const ok = (data: unknown) => ({ ret: 0, errCode: 0, data });
const source = {
  resourceId: 'source',
  resourceName: 'author/source',
  resourceTitle: 'Source',
  subjectType: 1 as const,
  resourceTypeCode: 'RT006',
  latestVersion: '1.0.0',
  status: 1,
  policies: [{ policyId: 'policy', policyName: 'Free', policyText: 'FOR PUBLIC', status: 1 }],
  baseUpcastResources: [],
};
const node = { nodeId: 12, ownerUserId: 7, status: 1, nodeTitle: 'Node', nodeName: 'node' };
const phases = ['initial-node', 'source', 'duplicates', 'versions', 'config', 'name', 'post'] as const;
type Phase = (typeof phases)[number];

/** A deferred external boundary; resolving it late must never resume a timed-out use case's writes. */
function fixture(phase: Phase) {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const calls: Phase[] = [];
  const respond = (key: Phase, data: unknown) => async () => {
    calls.push(key);
    if (phase === key) await pending;
    return ok(data);
  };
  const post = vi.fn(respond('post', { presentableId: 'exhibit' }));
  const apis: ExhibitApis = {
    nodeDetails: respond('initial-node', node),
    resourceInfo: respond('source', source),
    resourceVersions: respond('versions', [{ resourceId: 'source', version: '1.0.0' }]),
    presentableList: respond('duplicates', []),
    presentableDetails: respond('name', null),
    typeInfo: respond('config', { presentableConfig: { versionShowMode: 0 } }),
    createPresentable: post,
  };
  return { apis, calls, post, release };
}

it.each(phases)('bounds %s and ignores a late adapter response', async (phase) => {
  vi.useFakeTimers();
  const f = fixture(phase);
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
    apis: f.apis,
  }).then(
    (value) => {
      settled = true;
      return { value };
    },
    (error: unknown) => {
      settled = true;
      return { error };
    },
  );
  try {
    await vi.advanceTimersByTimeAsync(15001);
    expect(settled).toBe(true);
    const afterPost = phase === 'post';
    expect(await task).toMatchObject({
      error: afterPost
        ? { code: 'EXHIBIT_CREATE_UNKNOWN', category: 'result_unknown' }
        : { code: 'AUTH_REQUEST_TIMEOUT', category: 'other' },
    });
    expect(f.post).toHaveBeenCalledTimes(afterPost ? 1 : 0);
    expect(f.calls.filter((key) => key === phase)).toHaveLength(1);
    expect(listRemoteOperations({ homeDir, env: 'test', userId: 7 })).toEqual([]);
    const callsAtDeadline = [...f.calls];
    f.release();
    await vi.advanceTimersByTimeAsync(30000);
    expect(f.calls).toEqual(callsAtDeadline);
    expect(listRemoteOperations({ homeDir, env: 'test', userId: 7 })).toEqual([]);
  } finally {
    f.release();
    await vi.advanceTimersByTimeAsync(15001);
    await task;
  }
});

it('aborts the real SDK create transport at the deadline and leaves no journal', async () => {
  vi.useFakeTimers();
  const f = fixture('post');
  delete f.apis.createPresentable;
  let aborted = false;
  let release: (() => void) | undefined;
  const requests: { method: string | undefined; url: string | undefined; timeout: number | undefined }[] = [];
  FUtil.Axios.defaults.adapter = async (config) => {
    requests.push({ method: config.method, url: config.url, timeout: config.timeout });
    return new Promise((_resolve, reject) => {
      release = () => reject(new Error('synthetic cancellation'));
      config.signal?.addEventListener?.('abort', () => {
        aborted = true;
        release?.();
      });
    });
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
    apis: f.apis,
  })
    .catch((error: unknown) => error)
    .finally(() => {
      settled = true;
    });
  try {
    await vi.advanceTimersByTimeAsync(15001);
    expect(settled).toBe(true);
    expect(await task).toMatchObject({ code: 'EXHIBIT_CREATE_UNKNOWN', category: 'result_unknown' });
    expect(aborted).toBe(true);
    expect(requests).toEqual([{ method: 'post', url: '/v2/presentables', timeout: 15000 }]);
    expect(listRemoteOperations({ homeDir, env: 'test', userId: 7 })).toEqual([]);
    const callsAtDeadline = [...f.calls];
    await vi.advanceTimersByTimeAsync(30000);
    expect(requests).toHaveLength(1);
    expect(f.calls).toEqual(callsAtDeadline);
  } finally {
    release?.();
    await vi.advanceTimersByTimeAsync(15001);
    await task;
  }
});

it('headless explicit fields without yes give the required confirmation flag, not an invented user cancellation', async () => {
  const f = fixture('post');
  await expect(
    addExhibit({
      cwd: homeDir,
      homeDir,
      source: 'source',
      node: 12,
      name: 'demo',
      title: 'Source',
      version: '1.0.0',
      signPolicies: ['source=policy'],
      prompts: headlessPrompts,
      apis: f.apis,
    }),
  ).rejects.toMatchObject({ code: 'FORM_NEED_YES', message: expect.stringContaining('--yes') });
  expect(f.post).not.toHaveBeenCalled();
  expect(listRemoteOperations({ homeDir, env: 'test', userId: 7 })).toEqual([]);
});

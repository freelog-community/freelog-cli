import { describe, expect, it, vi } from 'vitest';
import { collectResourceToNodeForm } from '../src/domain/resource-to-node/interact.js';
import { createPresentable } from '../src/api/presentables.js';
import { fetchResourceInfo } from '../src/api/resources.js';
import { createHttpClient } from '../src/http/client.js';
import { resolveApiBaseUrl } from '../src/http/env.js';
import type { HttpClient } from '../src/http/client.js';
import type { ResourceToNodeContext } from '../src/domain/resource-to-node/load.js';
import type { CreatePresentableBody } from '../src/types.js';

const policy = { policyId: 'paid', policyName: '按次', status: 1, policyText: '每次支付0.1元后可用' };
const ctx: ResourceToNodeContext = {
  resource: {
    resourceId: 'rid',
    resourceName: 'u/demo',
    resourceTitle: '标题',
    resourceTypeCode: 'image',
    subjectType: 1,
    policies: [policy],
  },
  enabledPolicies: [policy],
  autoUpdateStatus: 0,
  nodeId: 9,
  nodeLabel: 'node',
  version: '1.0.0',
};
const body: CreatePresentableBody = {
  nodeId: 9,
  resourceId: 'rid',
  version: '1.0.0',
  presentableTitle: '标题',
  presentableName: 'demo',
  autoUpdateStatus: 0,
  batchSignContracts: [{ resourceId: 'rid', subjectType: 1, policyIds: ['paid'] }],
  authExcludedItems: [],
};

describe('host integration boundaries', () => {
  it('bounds a stalled transport and signals abort without a second POST', async () => {
    vi.useFakeTimers();
    try {
      let signal: AbortSignal | null | undefined;
      const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        signal = init?.signal;
        return new Promise<Response>(() => {});
      });
      const client = createHttpClient({ token: 'synthetic', env: 'dev', fetchImpl });
      const result = client.post('/v2/presentables', body).catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(15000);
      expect(await result).toMatchObject({ code: 'HTTP_ERROR', details: { phase: 'timeout' } });
      expect(signal?.aborted).toBe(true);
      expect(fetchImpl).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
  it.each([
    { subjectType: 1, label: '普通资源' },
    { subjectType: 4, label: '资源合集' },
  ] as const)('identifies $label in confirmation and keeps the full selected terms', async ({ subjectType, label }) => {
    const prompts = { inputText: vi.fn(), selectMany: vi.fn(), confirmAction: vi.fn(async (_message: string) => true) };
    const http: HttpClient = { get: async () => null as never, post: vi.fn() };
    await collectResourceToNodeForm({
      http,
      ctx: { ...ctx, resource: { ...ctx.resource, subjectType } },
      prompts,
      presentableTitle: '标题',
      presentableName: 'demo',
      policyIds: ['paid'],
    });
    expect(prompts.inputText).not.toHaveBeenCalled();
    expect(prompts.selectMany).not.toHaveBeenCalled();
    expect(prompts.confirmAction).toHaveBeenCalledOnce();
    expect(prompts.confirmAction.mock.calls[0]?.[0]).toContain(policy.policyText);
    expect(prompts.confirmAction.mock.calls[0]?.[0]).toContain(`${label}: rid(标题)\n来源版本: 1.0.0`);
  });

  it('keeps translated policy terms when loading source choices', async () => {
    const http: HttpClient = { get: async () => [ctx.resource] as never, post: vi.fn() };
    expect((await fetchResourceInfo(http, 'rid')).policies).toEqual([policy]);
  });

  it.each([{}, { presentableId: '', nodeId: 9 }, { presentableId: 'pid', nodeId: 10 }])(
    'treats malformed create success as unknown and never retries: %j',
    async (response) => {
      const post = vi.fn(async () => response as never);
      const http: HttpClient = { get: vi.fn(), post };
      await expect(createPresentable(http, body)).rejects.toMatchObject({ code: 'CREATE_RESULT_UNKNOWN' });
      expect(post).toHaveBeenCalledOnce();
    },
  );

  it('does not route the default test transport to dev', () => {
    expect(() => resolveApiBaseUrl('test')).toThrowError();
  });

  it.each([
    { ret: 1, errCode: 0, data: 'invalid' },
    { ret: 0, errCode: 9, data: 'invalid' },
  ])('rejects contradictory success envelopes: %j', async (payload) => {
    const client = createHttpClient({
      token: 'synthetic',
      env: 'dev',
      fetchImpl: vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 })),
    });
    await expect(client.get('/v2/test')).rejects.toMatchObject({ code: 'API_ERROR' });
  });

  it('does not retain raw transport causes that may contain credentials', async () => {
    const client = createHttpClient({
      token: 'synthetic',
      env: 'dev',
      fetchImpl: vi.fn(async () => {
        throw Object.assign(new Error('transport'), { authorization: 'secret-test-token' });
      }),
    });
    let failure: unknown;
    try {
      await client.post('/v2/presentables', body);
    } catch (error) {
      failure = error;
    }
    expect(failure).toMatchObject({ code: 'HTTP_ERROR' });
    expect(JSON.stringify(failure)).not.toContain('secret-test-token');
  });
});

import { describe, expect, it, vi } from 'vitest';
import { createAuthSession } from '../src/session.js';
import type { AuthPrompts } from '../src/ui/prompts.js';
import type { HttpClient } from '../src/http/client.js';

function mockHttp(handlers: Record<string, (init?: RequestInit) => unknown>): HttpClient {
  return {
    async get(path, query) {
      const key = `GET ${path}`;
      const handler = handlers[key];
      if (!handler) throw new Error(`unexpected ${key}`);
      return handler({ method: 'GET', query } as never) as never;
    },
    async post(path, body) {
      const key = `POST ${path}`;
      const handler = handlers[key];
      if (!handler) throw new Error(`unexpected ${key}`);
      return handler({ method: 'POST', body } as never) as never;
    },
  };
}

const prompts: AuthPrompts = {
  inputText: vi.fn(async (_m, d) => d ?? ''),
  selectMany: vi.fn(async () => ['p1']),
  confirmAction: vi.fn(async () => true),
};

describe('scene dispatch and resourceToNode', () => {
  it('rejects unimplemented scenes', async () => {
    const session = createAuthSession({
      token: 't',
      env: 'dev',
      http: mockHttp({}),
      prompts,
    });
    await expect(session.run({ scene: 'resourcesPool' })).rejects.toMatchObject({
      code: 'SCENE_NOT_IMPLEMENTED',
    });
  });

  it('stops when same-source exhibit exists without posting', async () => {
    const post = vi.fn();
    const session = createAuthSession({
      token: 't',
      env: 'dev',
      prompts,
      http: mockHttp({
        'GET /v2/resources/list': () => [
          {
            resourceId: 'rid',
            resourceTitle: 'T',
            resourceName: 'u/n',
            resourceTypeCode: 'image',
            subjectType: 1,
            policies: [{ policyId: 'p1', policyName: 'free', policyText: 'FOR PUBLIC', status: 1 }],
          },
        ],
        'GET /v2/presentables/resolveResources/rid': () => [{ presentableId: 'exist', nodeId: 9 }],
        'POST /v2/presentables': post,
      }),
    });
    await expect(
      session.run({ scene: 'resourceToNode', resourceId: 'rid', nodeId: 9, version: '1.0.0' }),
    ).rejects.toMatchObject({
      code: 'EXHIBIT_EXISTS',
      details: {
        resourceId: 'rid',
        nodeId: 9,
        existingPresentables: [{ presentableId: 'exist', nodeId: 9 }],
      },
    });
    expect(post).not.toHaveBeenCalled();
  });

  it('returns NO_ENABLED_POLICY for host when no enabled policies', async () => {
    const post = vi.fn();
    const session = createAuthSession({
      token: 't',
      env: 'dev',
      prompts,
      http: mockHttp({
        'GET /v2/resources/list': () => [
          {
            resourceId: 'rid',
            resourceTitle: 'T',
            resourceName: 'u/n',
            resourceTypeCode: 'image',
            subjectType: 1,
            policies: [{ policyId: 'p0', policyName: 'off', status: 0 }],
          },
        ],
        'GET /v2/presentables/resolveResources/rid': () => [],
        'GET /v2/resources/types/getInfoByCode': () => ({
          presentableConfig: { versionShowMode: 1 },
        }),
        'POST /v2/presentables': post,
      }),
    });
    await expect(
      session.run({ scene: 'resourceToNode', resourceId: 'rid', nodeId: 9, version: '1.0.0' }),
    ).rejects.toMatchObject({
      code: 'NO_ENABLED_POLICY',
      details: { resourceId: 'rid', nodeId: 9 },
    });
    expect(post).not.toHaveBeenCalled();
  });

  it('creates presentable for main resource only', async () => {
    const session = createAuthSession({
      token: 't',
      env: 'dev',
      prompts,
      http: mockHttp({
        'GET /v2/resources/list': () => [
          {
            resourceId: 'rid',
            resourceTitle: 'T',
            resourceName: 'u/n',
            resourceTypeCode: 'image',
            subjectType: 1,
            policies: [{ policyId: 'p1', policyName: 'free', policyText: 'FOR PUBLIC', status: 1 }],
          },
        ],
        'GET /v2/presentables/resolveResources/rid': () => [],
        'GET /v2/resources/types/getInfoByCode': () => ({
          presentableConfig: { versionShowMode: 1 },
        }),
        'GET /v2/presentables/detail': () => null,
        'GET /v2/nodes/9': () => ({ nodeId: 9, nodeName: 'demo-node', nodeTitle: 'Demo' }),
        'POST /v2/presentables': (_init) => {
          const body = (_init as { body: unknown }).body as {
            authExcludedItems: unknown;
            batchSignContracts: unknown;
          };
          expect(body.authExcludedItems).toEqual([]);
          expect(body.batchSignContracts).toEqual([{ resourceId: 'rid', subjectType: 1, policyIds: ['p1'] }]);
          return { presentableId: 'pid', nodeId: 9 };
        },
      }),
    });
    const result = await session.run({
      scene: 'resourceToNode',
      resourceId: 'rid',
      nodeId: 9,
      version: '1.0.0',
      presentableName: 'demo',
      policyIds: ['p1'],
      yes: true,
    });
    expect(result).toEqual({ presentableId: 'pid', nodeId: 9 });
  });
});

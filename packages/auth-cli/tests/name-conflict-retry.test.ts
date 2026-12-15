import { describe, expect, it, vi } from 'vitest';
import { collectResourceToNodeForm, resolveAvailablePresentableName } from '../src/domain/resource-to-node/interact.js';
import { AuthCliError } from '../src/errors.js';
import type { AuthPrompts } from '../src/ui/prompts.js';
import type { HttpClient } from '../src/http/client.js';
import type { ResourceToNodeContext } from '../src/domain/resource-to-node/load.js';

describe('interactive name conflict retry', () => {
  it('re-prompts until name is available', async () => {
    const taken = new Set(['used']);
    const http: HttpClient = {
      async get(path, query) {
        if (path !== '/v2/presentables/detail') throw new Error(path);
        const name = String(query?.presentableName ?? '');
        if (taken.has(name)) return { presentableId: 'x', presentableName: name, nodeId: 9 } as never;
        return null as never;
      },
      post: async () => {
        throw new Error('unexpected post');
      },
    };
    const prompts: AuthPrompts = {
      inputText: vi.fn(async () => 'fresh'),
      selectMany: vi.fn(async () => []),
      confirmAction: vi.fn(async () => true),
    };

    const name = await resolveAvailablePresentableName({
      http,
      nodeId: 9,
      prompts,
      initialName: 'used',
    });
    expect(name).toBe('fresh');
    expect(prompts.confirmAction).toHaveBeenCalledTimes(1);
    expect(prompts.inputText).toHaveBeenCalledTimes(1);
  });

  it('cancels when user declines retry', async () => {
    const http: HttpClient = {
      async get() {
        return { presentableId: 'x', presentableName: 'used', nodeId: 9 } as never;
      },
      post: async () => {
        throw new Error('unexpected post');
      },
    };
    const prompts: AuthPrompts = {
      inputText: vi.fn(async () => 'fresh'),
      selectMany: vi.fn(async () => []),
      confirmAction: vi.fn(async () => false),
    };

    await expect(
      resolveAvailablePresentableName({
        http,
        nodeId: 9,
        prompts,
        initialName: 'used',
      }),
    ).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(prompts.inputText).not.toHaveBeenCalled();
  });

  it('yes with name and policies skips all prompts', async () => {
    const http: HttpClient = {
      async get() {
        return null as never;
      },
      post: async () => {
        throw new Error('unexpected post');
      },
    };
    const prompts: AuthPrompts = {
      inputText: vi.fn(async (_message, defaultValue) => defaultValue ?? ''),
      selectMany: vi.fn(async () => ['p1']),
      confirmAction: vi.fn(async () => true),
    };
    const ctx: ResourceToNodeContext = {
      resource: {
        resourceId: 'rid',
        resourceTitle: '标题',
        resourceName: 'u/demo',
        resourceTypeCode: 'image',
        subjectType: 1,
        policies: [{ policyId: 'p1', policyName: 'free', policyText: 'FOR PUBLIC', status: 1 }],
      },
      enabledPolicies: [{ policyId: 'p1', policyName: 'free', policyText: 'FOR PUBLIC', status: 1 }],
      autoUpdateStatus: 1,
      nodeId: 9,
      nodeLabel: 'demo-node',
      version: '1.0.0',
    };

    const form = await collectResourceToNodeForm({
      http,
      ctx,
      prompts,
      presentableTitle: '标题',
      presentableName: 'prefilled',
      policyIds: ['p1'],
      yes: true,
    });

    expect(prompts.inputText).not.toHaveBeenCalled();
    expect(prompts.selectMany).not.toHaveBeenCalled();
    expect(prompts.confirmAction).not.toHaveBeenCalled();
    expect(form.presentableName).toBe('prefilled');
    expect(form.policyIds).toEqual(['p1']);
  });

  it('yes without presentableName uses resource short-name default and accepts multiple policies', async () => {
    const http: HttpClient = {
      async get() {
        return null as never;
      },
      post: async () => {
        throw new Error('unexpected post');
      },
    };
    const prompts: AuthPrompts = {
      inputText: vi.fn(async (_message, defaultValue) => defaultValue ?? ''),
      selectMany: vi.fn(async () => ['p1']),
      confirmAction: vi.fn(async () => true),
    };
    const ctx: ResourceToNodeContext = {
      resource: {
        resourceId: 'rid',
        resourceTitle: '标题',
        resourceName: 'u/demo',
        resourceTypeCode: 'image',
        subjectType: 1,
        policies: [
          { policyId: 'p1', policyName: 'free', policyText: 'FOR PUBLIC', status: 1 },
          { policyId: 'p2', policyName: 'paid', policyText: '支付0.1元', status: 1 },
        ],
      },
      enabledPolicies: [
        { policyId: 'p1', policyName: 'free', policyText: 'FOR PUBLIC', status: 1 },
        { policyId: 'p2', policyName: 'paid', policyText: '支付0.1元', status: 1 },
      ],
      autoUpdateStatus: 1,
      nodeId: 9,
      nodeLabel: 'demo-node',
      version: '1.0.0',
    };

    const form = await collectResourceToNodeForm({
      http,
      ctx,
      prompts,
      policyIds: ['p1', 'p2'],
      yes: true,
    });

    expect(prompts.inputText).not.toHaveBeenCalled();
    expect(form.presentableName).toBe('demo');
    expect(form.policyIds).toEqual(['p1', 'p2']);
  });

  it('without yes uses explicit name without re-prompting and still confirms', async () => {
    const http: HttpClient = {
      async get() {
        return null as never;
      },
      post: async () => {
        throw new Error('unexpected post');
      },
    };
    const prompts: AuthPrompts = {
      inputText: vi.fn(async (_message, defaultValue) => defaultValue ?? ''),
      selectMany: vi.fn(async () => ['p1']),
      confirmAction: vi.fn(async () => true),
    };
    const ctx: ResourceToNodeContext = {
      resource: {
        resourceId: 'rid',
        resourceTitle: '标题',
        resourceName: 'u/demo',
        resourceTypeCode: 'image',
        subjectType: 1,
        policies: [{ policyId: 'p1', policyName: 'free', policyText: 'FOR PUBLIC', status: 1 }],
      },
      enabledPolicies: [{ policyId: 'p1', policyName: 'free', policyText: 'FOR PUBLIC', status: 1 }],
      autoUpdateStatus: 1,
      nodeId: 9,
      nodeLabel: 'demo-node',
      version: '1.0.0',
    };

    const form = await collectResourceToNodeForm({
      http,
      ctx,
      prompts,
      presentableTitle: '标题',
      presentableName: 'prefilled',
      policyIds: ['p1'],
    });

    expect(prompts.inputText).not.toHaveBeenCalled();
    expect(prompts.confirmAction).toHaveBeenCalledOnce();
    expect(form.presentableName).toBe('prefilled');
  });

  it('confirmation summary uses id(name) for node, resource, and policies', async () => {
    const http: HttpClient = {
      async get() {
        return null as never;
      },
      post: async () => {
        throw new Error('unexpected post');
      },
    };
    const prompts: AuthPrompts = {
      inputText: vi.fn(async (_message, defaultValue) => defaultValue ?? ''),
      selectMany: vi.fn(async () => ['p1']),
      confirmAction: vi.fn(async () => true),
    };
    const ctx: ResourceToNodeContext = {
      resource: {
        resourceId: 'rid',
        resourceTitle: '标题',
        resourceName: 'u/demo',
        resourceTypeCode: 'image',
        subjectType: 1,
        policies: [{ policyId: 'p1', policyName: 'free', policyText: 'FOR PUBLIC', status: 1 }],
      },
      enabledPolicies: [{ policyId: 'p1', policyName: 'free', policyText: 'FOR PUBLIC', status: 1 }],
      autoUpdateStatus: 1,
      nodeId: 9,
      nodeLabel: 'demo-node',
      version: '1.0.0',
    };

    await collectResourceToNodeForm({
      http,
      ctx,
      prompts,
      presentableTitle: '标题',
      presentableName: 'prefilled',
      policyIds: ['p1'],
    });

    expect(prompts.confirmAction).toHaveBeenCalledWith(
      expect.stringMatching(
        /节点: 9\(demo-node\)[\s\S]*普通资源: rid\(标题\)\n来源版本: 1\.0\.0[\s\S]*策略: p1\(free\)/,
      ),
      false,
    );
  });

  it('does not loop on query invalid', async () => {
    const http: HttpClient = {
      async get() {
        throw new AuthCliError('denied', 'API_ERROR', { errCode: 403 });
      },
      post: async () => {
        throw new Error('unexpected post');
      },
    };
    const prompts: AuthPrompts = {
      inputText: vi.fn(async () => 'fresh'),
      selectMany: vi.fn(async () => []),
      confirmAction: vi.fn(async () => true),
    };

    await expect(
      resolveAvailablePresentableName({
        http,
        nodeId: 9,
        prompts,
        initialName: 'demo',
      }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_NAME_QUERY_INVALID' });
    expect(prompts.confirmAction).not.toHaveBeenCalled();
  });
});

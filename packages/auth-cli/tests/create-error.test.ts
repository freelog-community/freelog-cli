import { describe, expect, it, vi } from 'vitest';
import { createPresentable } from '../src/api/presentables.js';
import { AuthCliError } from '../src/errors.js';
import type { HttpClient } from '../src/http/client.js';
import type { CreatePresentableBody } from '../src/types.js';

const body: CreatePresentableBody = {
  nodeId: 9,
  resourceId: 'rid',
  version: '1.0.0',
  presentableTitle: 'T',
  presentableName: 'demo',
  autoUpdateStatus: 1,
  batchSignContracts: [{ resourceId: 'rid', subjectType: 1, policyIds: ['p1'] }],
  authExcludedItems: [],
};

describe('create presentable errors', () => {
  it('returns presentableId on success and does not retry', async () => {
    const post = vi.fn(async () => ({ presentableId: 'pid', nodeId: 9 }) as never);
    const http: HttpClient = {
      get: async () => {
        throw new Error('unexpected get');
      },
      post,
    };
    await expect(createPresentable(http, body)).resolves.toEqual({ presentableId: 'pid', nodeId: 9 });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('surfaces HTTP_ERROR on transport failure without retry or verify', async () => {
    const post = vi.fn(async () => {
      throw new AuthCliError('network', 'HTTP_ERROR', { phase: 'transport', path: '/v2/presentables' });
    });
    const http: HttpClient = {
      get: async () => {
        throw new Error('unexpected get');
      },
      post,
    };
    await expect(createPresentable(http, body)).rejects.toMatchObject({
      code: 'HTTP_ERROR',
      details: expect.objectContaining({
        intent: expect.objectContaining({ resourceId: 'rid', nodeId: 9 }),
      }),
    });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('maps clear business rejection to CREATE_FAILED without retry', async () => {
    const post = vi.fn(async () => {
      throw new AuthCliError('denied', 'API_ERROR', { errCode: 33, ret: 1, path: '/v2/presentables' });
    });
    const http: HttpClient = {
      get: async () => {
        throw new Error('unexpected get');
      },
      post,
    };
    await expect(createPresentable(http, body)).rejects.toMatchObject({ code: 'CREATE_FAILED' });
    expect(post).toHaveBeenCalledTimes(1);
  });
});

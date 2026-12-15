import { describe, expect, it, vi } from 'vitest';
import { findPresentableByName } from '../src/api/presentables.js';
import { AuthCliError } from '../src/errors.js';
import type { HttpClient } from '../src/http/client.js';
import { assertPresentableNameAvailable } from '../src/domain/resource-to-node/form.js';

function mockHttp(getImpl: (path: string) => Promise<unknown>): HttpClient {
  return {
    get: async (path) => getImpl(path) as never,
    post: async () => {
      throw new Error('unexpected post');
    },
  };
}

describe('presentable name lookup', () => {
  it.each([undefined, false, [], {}, { presentableId: '' }])('rejects malformed success data: %j', async (response) => {
    const http = mockHttp(async () => response);
    await expect(assertPresentableNameAvailable(http, 9, 'demo')).rejects.toMatchObject({
      code: 'EXHIBIT_NAME_QUERY_INVALID',
    });
  });
  it('treats successful null as available', async () => {
    const http = mockHttp(async () => null);
    await expect(findPresentableByName(http, 9, 'demo')).resolves.toBeNull();
    await expect(assertPresentableNameAvailable(http, 9, 'demo')).resolves.toBeUndefined();
  });

  it('does not treat HTTP 404 as available', async () => {
    const http = mockHttp(async () => {
      throw new AuthCliError('missing', 'HTTP_ERROR', { status: 404, path: '/v2/presentables/detail' });
    });
    await expect(findPresentableByName(http, 9, 'demo')).rejects.toMatchObject({
      code: 'EXHIBIT_NAME_QUERY_INVALID',
      details: expect.objectContaining({ causeCode: 'HTTP_ERROR' }),
    });
  });

  it('does not treat arbitrary API_ERROR as available', async () => {
    const http = mockHttp(async () => {
      throw new AuthCliError('denied', 'API_ERROR', { errCode: 403, ret: 1, path: '/v2/presentables/detail' });
    });
    await expect(findPresentableByName(http, 9, 'demo')).rejects.toMatchObject({
      code: 'EXHIBIT_NAME_QUERY_INVALID',
      details: expect.objectContaining({ causeCode: 'API_ERROR', nodeId: 9, presentableName: 'demo' }),
    });
  });

  it('aborts create path when name query fails with business error', async () => {
    const post = vi.fn();
    const http: HttpClient = {
      async get(path) {
        if (path === '/v2/presentables/detail') {
          throw new AuthCliError('denied', 'API_ERROR', { errCode: 403 });
        }
        throw new Error(`unexpected ${path}`);
      },
      post,
    };
    await expect(assertPresentableNameAvailable(http, 9, 'demo')).rejects.toMatchObject({
      code: 'EXHIBIT_NAME_QUERY_INVALID',
    });
    expect(post).not.toHaveBeenCalled();
  });

  it('reports conflict when detail object exists', async () => {
    const http = mockHttp(async () => ({ presentableId: 'p1', presentableName: 'demo', nodeId: 9 }));
    await expect(assertPresentableNameAvailable(http, 9, 'demo')).rejects.toMatchObject({
      code: 'EXHIBIT_NAME_CONFLICT',
    });
  });
});

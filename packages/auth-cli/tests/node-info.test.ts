import { describe, expect, it } from 'vitest';
import { fetchNodeInfo } from '../src/api/nodes.js';
import type { HttpClient } from '../src/http/client.js';

describe('fetchNodeInfo', () => {
  it('returns nodeName and nodeTitle', async () => {
    const http: HttpClient = {
      async get(path) {
        expect(path).toBe('/v2/nodes/9');
        return { nodeId: 9, nodeName: 'n', nodeTitle: 'T' } as never;
      },
      post: async () => {
        throw new Error('unexpected post');
      },
    };
    await expect(fetchNodeInfo(http, 9)).resolves.toEqual({
      nodeId: 9,
      nodeName: 'n',
      nodeTitle: 'T',
    });
  });

  it('throws NODE_NOT_FOUND when identity missing', async () => {
    const http: HttpClient = {
      async get() {
        return null as never;
      },
      post: async () => {
        throw new Error('unexpected post');
      },
    };
    await expect(fetchNodeInfo(http, 9)).rejects.toMatchObject({ code: 'NODE_NOT_FOUND' });
  });
});

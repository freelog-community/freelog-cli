import { describe, expect, it } from 'vitest';
import { resolveApiBaseUrl } from '../src/http/env.js';

describe('env host mapping', () => {
  it('maps dev explicitly and requires host transport for test', () => {
    expect(resolveApiBaseUrl('dev')).toBe('https://api.devfreelog.com');
    expect(() => resolveApiBaseUrl('test')).toThrow();
  });

  it('maps prod to api.freelog.cn', () => {
    expect(resolveApiBaseUrl('prod')).toBe('https://api.freelog.cn');
  });
});

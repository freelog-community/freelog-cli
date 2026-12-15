import { describe, expect, it } from 'vitest';
import { authorizationHeader } from '../src/http/client.js';

describe('authorizationHeader', () => {
  it('prefixes bare tokens with Bearer', () => {
    expect(authorizationHeader('abc')).toBe('Bearer abc');
  });

  it('keeps tokens that already include a scheme', () => {
    expect(authorizationHeader('Bearer abc')).toBe('Bearer abc');
    expect(authorizationHeader('JWT abc.def')).toBe('JWT abc.def');
  });
});

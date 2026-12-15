import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { getAuthSearchCwd, setAuthSearchCwd } from '../../src/local/auth';
import { resolveCwd } from '../../src/local/context';

const previous = getAuthSearchCwd();
afterEach(() => setAuthSearchCwd(previous));

describe('invocation working directory', () => {
  it('explicit cwd takes precedence over the authentication search root', () => {
    setAuthSearchCwd(path.resolve('synthetic-search-root'));
    expect(resolveCwd('synthetic-explicit-root')).toBe(path.resolve('synthetic-explicit-root'));
  });

  it('missing or empty explicit cwd uses the current configured root, not the login module', () => {
    for (const name of ['first-search', 'second-search']) {
      const root = path.resolve(name);
      setAuthSearchCwd(root);
      expect(resolveCwd()).toBe(root);
      expect(resolveCwd('')).toBe(root);
    }
  });
});

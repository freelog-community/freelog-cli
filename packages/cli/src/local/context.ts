import path from 'node:path';
import { getAuthSearchCwd } from './auth';

/** Resolve explicit cwd first; otherwise use the invocation's configured authentication search root. */
export function resolveCwd(cwd?: string): string {
  return path.resolve(cwd || getAuthSearchCwd());
}

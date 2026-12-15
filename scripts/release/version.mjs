import { createRequire } from 'node:module';

const semver = createRequire(new URL('../../packages/cli/package.json', import.meta.url))('semver');

/** Only these exact release versions can select a write destination. */
export function releaseVersion(value) {
  if (typeof value !== 'string' || !/^\d+\.\d+\.\d+(?:-rc\.[1-9]\d*)?$/u.test(value)) return null;
  if (semver.valid(value) !== value) return null;
  const [core, rc] = value.split('-');
  return { core, npmTag: rc ? 'next' : 'latest' };
}

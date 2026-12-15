/** CI cost routing only: unknown history or files retain the full single-platform check. */
import { appendFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const conservative = () => ({ source: true, quality: true, package: false });

export function classifyChanges(files) {
  if (!Array.isArray(files) || !files.length) return conservative();
  const result = { source: false, quality: false, package: false };
  for (const file of files) {
    if (
      typeof file !== 'string' ||
      !file ||
      file.includes('\\') ||
      file.includes('\0') ||
      file.startsWith('/') ||
      file.split('/').some((part) => part === '..' || part === '.')
    )
      return conservative();
    if (file === 'packages/cli/README.md') result.package = true;
    else if (
      (file.startsWith('docs/') ||
        file.startsWith('packages/cli/engineering/') ||
        file.startsWith('packages/auth-cli/docs/') ||
        file.startsWith('.omx/plans/') ||
        file === 'README.md') &&
      file.endsWith('.md')
    )
      continue;
    else if (/^packages\/(cli|tools-lib)\/(src|test|tests)\//.test(file)) result.source = true;
    else {
      result.source = true;
      result.quality = true;
    }
  }
  return result;
}

export function changedFiles(base, head, spawn = spawnSync) {
  const valid = (value) => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value) && !/^0+$/.test(value);
  if (!valid(base) || !valid(head)) return null;
  // Keep deletion paths: rename detection would hide source moved into docs.
  const result = spawn('git', ['diff', '--no-renames', '--name-only', '-z', base, head, '--'], {
    encoding: 'utf8',
    shell: false,
    timeout: 15_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  if (
    result.error ||
    result.signal ||
    result.status !== 0 ||
    typeof result.stdout !== 'string' ||
    (result.stdout && !result.stdout.endsWith('\0'))
  )
    return null;
  return result.stdout ? result.stdout.slice(0, -1).split('\0') : [];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = classifyChanges(changedFiles(process.env.CI_BASE_SHA, process.env.CI_HEAD_SHA));
  const output =
    Object.entries(result)
      .map(([key, value]) => `${key}=${value}`)
      .join('\n') + '\n';
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output);
  process.stdout.write(output);
}

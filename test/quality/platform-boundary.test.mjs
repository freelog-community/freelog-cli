import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../..', import.meta.url));
const adapter = 'packages/cli/src/platform/os/';

// Deliberately bounded syntax guard; evidence fields and matrix comparisons are not OS adapters.
function containsOsAdapter(source) {
  return /process\.platform\s*(?:===|!==)\s*['"](?:win32|darwin|linux)['"]|(?:report\.)?platform\s*(?:===|!==)\s*['"](?:win32|darwin|linux)['"]|useConptyDll|\bspawnSync\(['"](?:pnpm|npm)['"]/u.test(
    source,
  );
}

function files(directory) {
  return readdirSync(path.join(root, directory), { withFileTypes: true }).flatMap((entry) => {
    const relative = `${directory}/${entry.name}`;
    if (['node_modules', 'dist'].includes(entry.name) || relative === 'test/quality') return [];
    return entry.isDirectory() ? files(relative) : /\.(?:ts|mjs)$/u.test(entry.name) ? [relative] : [];
  });
}

test('runtime OS adapters live only in the shared directory, across CLI, scripts and test apparatus', () => {
  // Fixed quarantine is an acceptance obligation, not a low-level compatibility implementation.
  const contracts = new Set(['test/acceptance/account-login-evidence.mjs']);
  const outside = ['packages/cli/src', 'packages/cli/scripts', 'scripts', 'test']
    .flatMap(files)
    .filter((file) => !file.startsWith(adapter) && !contracts.has(file))
    .filter((file) => containsOsAdapter(readFileSync(path.join(root, file), 'utf8')));
  assert.deepEqual(outside, []);
});

test('boundary guard rejects scattered compatibility but accepts explicit platform evidence', () => {
  for (const source of ["shell: process.platform === 'win32'", "platform !== 'darwin'", 'useConptyDll: true'])
    assert.equal(containsOsAdapter(source), true);
  for (const source of [
    'platform: process.platform',
    'report.platform === expected.platform',
    'path.win32.isAbsolute(input)',
  ])
    assert.equal(containsOsAdapter(source), false);
});

test('actual consumers of the shared process runner remain parseable standalone Node entries', () => {
  const consumers = ['test', 'scripts']
    .flatMap(files)
    .filter((file) => file.endsWith('.mjs'))
    .filter((file) => readFileSync(path.join(root, file), 'utf8').includes('import { runCommandSync }'));
  assert.ok(consumers.length > 0, 'consumer discovery must not silently become empty');
  for (const file of consumers) {
    const checked = spawnSync(process.execPath, ['--check', path.join(root, file)], {
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.equal(checked.status, 0, `actual entry must parse: ${file}`);
    assert.equal(Boolean(checked.error || checked.signal), false, `syntax check must complete: ${file}`);
  }
});

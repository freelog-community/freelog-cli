import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('actual npm pack excludes docs while retaining README, runtime and all license notices', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'freelog-package-contents-'));
  t.after(() => {
    assert.equal(path.dirname(root), tmpdir());
    assert.ok(path.basename(root).startsWith('freelog-package-contents-'));
    rmSync(root, { recursive: true, force: true });
  });
  const put = (file, contents) => {
    const target = path.join(root, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, contents);
    return target;
  };
  // Exercise the actual publishing allowlist against deliberately stale local build documentation.
  put('package/package.json', readFileSync(new URL('../../packages/cli/package.json', import.meta.url)));
  for (const file of ['LICENSE', 'LICENSE.thirdparty'])
    put(`package/${file}`, readFileSync(new URL(`../../packages/cli/${file}`, import.meta.url)));
  for (const file of [
    'README.md',
    'dist/bin/index.js',
    'dist/bin/index.js.map',
    'dist/docs/README.md',
    'dist/docs/nested/guide.md',
    'dist/docs/nested/metadata.js',
    'dist/docs/nested/image.png',
    'docs/design.md',
    'docs/nested/sample.json',
  ])
    put(`package/${file}`, `fixture: ${file}\n`);
  const nodeDirectory = path.dirname(process.execPath);
  const npm = [
    path.join(nodeDirectory, 'node_modules/npm/bin/npm-cli.js'),
    path.resolve(nodeDirectory, '../lib/node_modules/npm/bin/npm-cli.js'),
  ].find(existsSync);
  assert.ok(npm, 'npm must accompany the supported Node runtime');
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => /^(PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC)$/iu.test(key)),
  );
  Object.assign(env, {
    HOME: root,
    USERPROFILE: root,
    TEMP: root,
    TMP: root,
    NPM_CONFIG_USERCONFIG: put('user.npmrc', ''),
    NPM_CONFIG_GLOBALCONFIG: put('global.npmrc', ''),
    NPM_CONFIG_CACHE: path.join(root, 'cache'),
    NPM_CONFIG_UPDATE_NOTIFIER: 'false',
  });
  const result = spawnSync(process.execPath, [npm, 'pack', '--json', '--offline', '--ignore-scripts'], {
    cwd: path.join(root, 'package'),
    env,
    encoding: 'utf8',
    timeout: 30_000,
    windowsHide: true,
  });
  assert.equal(result.error?.code ?? null, null);
  assert.equal(result.signal, null);
  assert.equal(result.status, 0, result.stderr);
  const [packed] = JSON.parse(result.stdout);
  assert.deepEqual(packed.files.map(({ path: file }) => file).sort(), [
    'LICENSE',
    'LICENSE.thirdparty',
    'README.md',
    'dist/bin/index.js',
    'dist/bin/index.js.map',
    'package.json',
  ]);
  assert.ok(existsSync(path.join(root, 'package/dist/docs/nested/guide.md')), 'packing must preserve local docs');
  assert.ok(existsSync(new URL('../../packages/cli/README.md', import.meta.url)), 'source README must remain');
});

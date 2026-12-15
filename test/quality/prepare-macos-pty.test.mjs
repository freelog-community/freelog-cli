import test from 'node:test';
import assert from 'node:assert/strict';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { prepareMacosPty } from '../acceptance/prepare-macos-pty.mjs';
const require = createRequire(import.meta.url);
function fixture(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-mac-pty-mode-')));
  t.after(() => {
    assert.equal(path.dirname(realpathSync(root)), realpathSync(tmpdir()));
    assert.match(path.basename(root), /^freelog-mac-pty-mode-/u);
    rmSync(root, { recursive: true });
  });
  const packageRoot = path.join(root, 'node_modules/node-pty'),
    nativeDirectory = path.join(packageRoot, 'prebuilds/darwin-arm64');
  mkdirSync(nativeDirectory, { recursive: true });
  writeFileSync(path.join(packageRoot, 'package.json'), JSON.stringify({ name: 'node-pty', version: '1.1.0' }));
  const helper = path.join(nativeDirectory, 'spawn-helper');
  copyFileSync(
    path.join(path.dirname(require.resolve('node-pty/package.json')), 'prebuilds/darwin-arm64/spawn-helper'),
    helper,
  );
  let mode = 0o644;
  const changes = [];
  const input = {
    platform: 'darwin',
    arch: 'arm64',
    repoRoot: root,
    packageRoot,
    nativeDirectory,
    env: { GITHUB_ACTIONS: 'true', RUNNER_OS: 'macOS', GITHUB_WORKSPACE: root },
    permissions: {
      mode: () => mode,
      executable: () => Boolean(mode & 0o111),
      chmod: (file, next) => {
        changes.push({ file, next });
        mode = next;
      },
    },
  };
  return {
    input,
    helper,
    changes,
    root,
    mode: (value) => {
      mode = value;
    },
  };
}
test('non-darwin is a no-op without touching paths or permissions', () => {
  assert.deepEqual(prepareMacosPty({ platform: 'win32' }), { status: 'NOT_APPLICABLE', platform: 'win32' });
});
test('CI-owned exact official helper gets only missing execute bits, bytes unchanged; second call is no-op', (t) => {
  const f = fixture(t),
    before = readFileSync(f.helper);
  assert.equal(prepareMacosPty(f.input).afterMode, '755');
  assert.deepEqual(f.changes, [{ file: f.helper, next: 0o755 }]);
  assert.deepEqual(readFileSync(f.helper), before);
  assert.equal(prepareMacosPty(f.input).changed, false);
  assert.equal(f.changes.length, 1);
});
for (const kind of ['not-ci', 'wrong-runner', 'workspace', 'architecture', 'version', 'bytes', 'outside'])
  test(`reject ${kind} before chmod`, (t) => {
    const f = fixture(t);
    if (kind === 'not-ci') f.input.env.GITHUB_ACTIONS = 'false';
    if (kind === 'wrong-runner') f.input.env.RUNNER_OS = 'Linux';
    if (kind === 'workspace') f.input.env.GITHUB_WORKSPACE = path.dirname(f.root);
    if (kind === 'architecture') f.input.arch = 'other';
    if (kind === 'version')
      writeFileSync(path.join(f.input.packageRoot, 'package.json'), '{"name":"node-pty","version":"other"}');
    if (kind === 'bytes') writeFileSync(f.helper, 'untrusted helper');
    if (kind === 'outside') f.input.nativeDirectory = f.root;
    assert.throws(() => prepareMacosPty(f.input), /MAC_PTY_/u);
    assert.equal(f.changes.length, 0);
  });
test('an aliased native directory is rejected without chmod', (t) => {
  const f = fixture(t),
    alias = path.join(f.input.packageRoot, 'alias');
  symlinkSync(f.input.nativeDirectory, alias, process.platform === 'win32' ? 'junction' : 'dir');
  f.input.nativeDirectory = alias;
  assert.throws(() => prepareMacosPty(f.input), /MAC_PTY_HELPER_PATH/u);
  assert.equal(f.changes.length, 0);
});
test('permission repair must really enable X_OK and preserve other mode bits', (t) => {
  const f = fixture(t);
  f.mode(0o640);
  assert.equal(prepareMacosPty(f.input).afterMode, '751');
  const g = fixture(t);
  g.input.permissions.chmod = () => {};
  assert.throws(() => prepareMacosPty(g.input), /MAC_PTY_VERIFY/u);
});

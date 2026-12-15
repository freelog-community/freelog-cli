import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';

const json = (name) => JSON.parse(readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8'));

test('version planning is connected without enabling an alternate npm writer', () => {
  const scripts = json('package.json').scripts;
  assert.equal(scripts.changeset, 'changeset');
  assert.equal(scripts['changeset:status'], 'changeset status');
  assert.equal(
    scripts['version-packages'],
    'changeset version && pnpm install --lockfile-only --ignore-scripts --no-frozen-lockfile',
  );
  assert.equal(scripts.release, 'node scripts/release/cli.mjs publish');
  const config = json('.changeset/config.json');
  assert.equal(config.baseBranch, 'master');
  assert.deepEqual(config.fixed, []);
  assert.deepEqual(config.linked, []);
  assert.deepEqual(config.privatePackages, { version: true, tag: false });
});

const require = createRequire(import.meta.url);
const cliPackage = require.resolve('@changesets/cli/package.json');
const cliMetadata = JSON.parse(readFileSync(cliPackage, 'utf8'));
const cliBin = path.resolve(path.dirname(cliPackage), cliMetadata.bin.changeset);
const publicCli = '@freelog/cli',
  auth = '@freelog-cli/auth-cli',
  future = '@freelog-cli/future-public',
  internal = '@freelog-cli/tools-lib2';
const putJson = (file, data) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
};

test('the minimum development Node version satisfies the locked release-tool dependencies', () => {
  const minimum = '22.14.0';
  assert.equal(json('package.json').engines.node, `>=${minimum}`);
  const semver = createRequire(new URL('../../packages/cli/package.json', import.meta.url))('semver');
  assert.ok(semver.satisfies(minimum, cliMetadata.engines.node));
  // This direct Changesets dependency has a stricter engine than Changesets itself.
  const name = '@pnpm/deps.graph-sequencer';
  const manifest = createRequire(cliPackage)
    .resolve.paths(name)
    .map((dir) => path.join(dir, name, 'package.json'))
    .find((file) => existsSync(file));
  assert.ok(manifest, 'Locked release-tool dependency must be installed');
  const dependency = JSON.parse(readFileSync(manifest, 'utf8'));
  assert.equal(dependency.name, name);
  assert.ok(
    semver.satisfies(minimum, dependency.engines.node),
    'The declared Node baseline must satisfy the actual locked dependency',
  );
});

function workspace(t, dependencyKind = 'devDependencies') {
  const root = mkdtempSync(path.join(tmpdir(), 'freelog-changesets-'));
  t.after(() => {
    assert.equal(path.dirname(root), tmpdir());
    assert.ok(path.basename(root).startsWith('freelog-changesets-'));
    rmSync(root, { recursive: true, force: true });
  });
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      /^(PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|TEMP|TMP)$/iu.test(key),
    ),
  );
  Object.assign(env, {
    HOME: root,
    USERPROFILE: root,
    APPDATA: root,
    LOCALAPPDATA: root,
    XDG_CONFIG_HOME: root,
    NODE_OPTIONS: '',
    NO_COLOR: '1',
  });
  const run = (program, args, expected = 0) => {
    const result = spawnSync(program, args, {
      cwd: root,
      env,
      encoding: 'utf8',
      timeout: 30_000,
      maxBuffer: 500_000,
      windowsHide: true,
    });
    assert.equal(result.error?.code ?? null, null, 'Isolated version command failed to start or timed out');
    assert.equal(result.signal, null, 'Isolated version command was terminated');
    assert.equal(result.status, expected, `Isolated version command failed: ${result.stdout}${result.stderr}`);
    return result;
  };
  const config = json('.changeset/config.json');
  putJson(path.join(root, 'package.json'), {
    name: 'synthetic-version-workspace',
    private: true,
    packageManager: 'pnpm@10.15.0',
  });
  writeFileSync(path.join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n  - 'packages/templates/*'\n");
  putJson(path.join(root, '.changeset/config.json'), config);
  const manifest = (name) => path.join(root, 'packages', name, 'package.json');
  putJson(manifest('cli'), {
    name: publicCli,
    version: '0.10.0',
    [dependencyKind]: { [future]: '^1.0.0' },
    devDependencies: {
      ...(dependencyKind === 'devDependencies' ? { [future]: '^1.0.0' } : {}),
      [auth]: 'workspace:^',
      [internal]: 'workspace:^',
    },
  });
  putJson(manifest('future'), { name: future, version: '1.0.0' });
  putJson(manifest('internal'), { name: internal, version: '0.3.0', private: true });
  putJson(manifest('auth'), { name: auth, version: '0.1.0', private: true });
  for (const name of config.ignore) putJson(manifest(`templates/${name.split('/')[1]}`), { name, version: '4.0.0' });
  for (const args of [
    ['init', '--quiet', '--initial-branch=master'],
    ['config', 'user.name', 'Synthetic version test'],
    ['config', 'user.email', 'synthetic@example.invalid'],
    ['config', 'core.autocrlf', 'false'],
    ['add', '.'],
    ['commit', '--quiet', '-m', 'Synthetic baseline'],
  ])
    run('git', args);
  return {
    root,
    config,
    manifest,
    read: (name) => JSON.parse(readFileSync(manifest(name), 'utf8')),
    change: (releases, text = 'Synthetic user-visible improvement.') => {
      writeFileSync(
        path.join(root, '.changeset/planned-change.md'),
        `---\n${Object.entries(releases)
          .map(([name, bump]) => `"${name}": ${bump}`)
          .join('\n')}\n---\n\n${text}\n`,
      );
    },
    version: (expected) => run(process.execPath, [cliBin, 'version'], expected),
    status: () => {
      const file = path.join(root, 'status.json');
      run(process.execPath, [cliBin, 'status', '--output', file]);
      return JSON.parse(readFileSync(file, 'utf8'));
    },
  };
}

test('real Changesets versions the CLI without aligning other packages or changing templates', (t) => {
  const w = workspace(t);
  w.change({ [publicCli]: 'patch' }, 'Improve the CLI workflow.');
  assert.deepEqual(
    w
      .status()
      .releases.map((r) => [r.name, r.newVersion])
      .sort(),
    [[publicCli, '0.10.1']],
  );
  assert.equal(w.read('cli').version, '0.10.0');
  w.version();
  assert.equal(w.read('cli').version, '0.10.1');
  assert.match(readFileSync(path.join(w.root, 'packages/cli/CHANGELOG.md'), 'utf8'), /Improve the CLI workflow\./u);
  for (const name of ['auth', 'internal']) {
    assert.equal(w.read(name).version, name === 'auth' ? '0.1.0' : '0.3.0');
    assert.equal(w.read(name).private, true);
    assert.equal(existsSync(path.join(w.root, `packages/${name}/CHANGELOG.md`)), false);
  }
  for (const name of w.config.ignore) assert.equal(w.read(`templates/${name.split('/')[1]}`).version, '4.0.0');
  assert.equal(existsSync(path.join(w.root, '.changeset/planned-change.md')), false);
  w.version(1);
  assert.equal(w.read('cli').version, '0.10.1', 'An already-consumed plan must not bump again');
});

test('a future public devDependency can version independently and does not silently bump the bundled CLI', (t) => {
  const w = workspace(t);
  w.change({ [future]: 'major' });
  w.version();
  assert.equal(w.read('future').version, '2.0.0');
  assert.equal(w.read('cli').version, '0.10.0');
});

for (const [name, packageName, newVersion] of [
  ['auth', auth, '0.1.1'],
  ['internal', internal, '0.3.1'],
]) {
  test(`a private ${name} patch versions independently without silently bumping the CLI`, (t) => {
    const w = workspace(t);
    w.change({ [packageName]: 'patch' });
    assert.deepEqual(
      w.status().releases.map((r) => [r.name, r.newVersion]),
      [[packageName, newVersion]],
    );
    w.version();
    assert.equal(w.read('cli').version, '0.10.0');
    assert.equal(w.read('auth').version, name === 'auth' ? '0.1.1' : '0.1.0');
    assert.equal(w.read('internal').version, name === 'internal' ? '0.3.1' : '0.3.0');
    assert.equal(w.read(name).private, true);
    assert.match(
      readFileSync(path.join(w.root, `packages/${name}/CHANGELOG.md`), 'utf8'),
      /Synthetic user-visible improvement\./u,
    );
  });
}

test('an explicitly affected CLI and private packages keep independent version numbers in one plan', (t) => {
  const w = workspace(t);
  w.change({ [publicCli]: 'patch', [auth]: 'minor', [internal]: 'patch' });
  assert.deepEqual(
    w
      .status()
      .releases.map((r) => [r.name, r.newVersion])
      .sort(),
    [
      [auth, '0.2.0'],
      [publicCli, '0.10.1'],
      [internal, '0.3.1'],
    ].sort(),
  );
  w.version();
  assert.equal(w.read('cli').version, '0.10.1');
  assert.equal(w.read('auth').version, '0.2.0');
  assert.equal(w.read('internal').version, '0.3.1');
});

test('an empty tooling changeset satisfies the plan check without inventing a product release', (t) => {
  const w = workspace(t);
  w.change({}, 'Only repository release tooling changed.');
  assert.deepEqual(w.status().releases, []);
  w.version();
  assert.equal(w.read('cli').version, '0.10.0');
  assert.equal(w.read('future').version, '1.0.0');
  assert.equal(existsSync(path.join(w.root, 'packages/cli/CHANGELOG.md')), false);
});

test('a future public runtime dependency breaking its range propagates to its consumer', (t) => {
  const w = workspace(t, 'dependencies');
  w.change({ [future]: 'major' });
  w.version();
  assert.equal(w.read('future').version, '2.0.0');
  assert.equal(w.read('cli').version, '0.10.1');
  assert.equal(w.read('cli').dependencies[future], '^2.0.0');
});

test('an ignored template cannot share a release plan with the managed CLI', (t) => {
  const w = workspace(t);
  w.change({ [publicCli]: 'patch', [w.config.ignore[0]]: 'patch' });
  w.version(1);
  assert.equal(w.read('cli').version, '0.10.0');
  assert.equal(w.read(`templates/${w.config.ignore[0].split('/')[1]}`).version, '4.0.0');
});

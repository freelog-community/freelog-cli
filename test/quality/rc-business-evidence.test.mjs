import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { verifyRcBusinessEvidence } from '../../scripts/release/rc-business-evidence.mjs';

const tar = createRequire(new URL('../../packages/cli/package.json', import.meta.url))('tar');
const hash = (bytes, algorithm) => createHash(algorithm).update(bytes).digest('hex');
const packageName = '@freelog/cli';
const version = '1.0.0-rc.1';
const manifest = { name: packageName, version, bin: { 'freelog-cli': './dist/bin/index.js' } };

function setup(t) {
  const tmp = realpathSync(os.tmpdir());
  const root = mkdtempSync(path.join(tmp, 'freelog-rc-fixture-'));
  t.after(() => {
    assert.equal(path.dirname(root), tmp);
    assert.match(path.basename(root), /^freelog-rc-fixture-/u);
    assert.equal(realpathSync(root), root);
    rmSync(root, { recursive: true, force: true });
  });
  function git(...argv) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key)));
    return execFileSync('git', argv, { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  }
  function put(file, text) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  git('init', '--quiet');
  git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.test',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '--allow-empty',
    '--quiet',
    '-m',
    'Synthetic RC fixture',
  );
  git('-c', 'tag.gpgSign=false', 'tag', `${packageName}@${version}`);
  const sourceRevision = { commit: git('rev-parse', 'HEAD'), tree: git('rev-parse', 'HEAD^{tree}'), clean: true };
  const directory = path.join(root, '.artifacts', 'release', 'fixture');
  const archiveDirectory = path.join(root, 'archive-fixture');
  const archiveBin = '/* package bin */\n';
  put(path.join(archiveDirectory, 'package', 'package.json'), JSON.stringify(manifest));
  put(path.join(archiveDirectory, 'package', 'dist', 'bin', 'index.js'), archiveBin);
  const tarballPath = path.join(directory, `freelog-cli-${version}.tgz`);
  mkdirSync(directory, { recursive: true });
  tar.c({ file: tarballPath, cwd: archiveDirectory, gzip: true, sync: true }, ['package']);
  const tarballSha512 = hash(readFileSync(tarballPath), 'sha512');
  const integrity = `sha512-${Buffer.from(tarballSha512, 'hex').toString('base64')}`;
  const installRoot = path.join(directory, 'install');
  const cliBin = path.join(installRoot, 'node_modules', packageName, 'dist', 'bin', 'index.js');
  put(cliBin, archiveBin);
  put(path.join(installRoot, 'node_modules', packageName, 'package.json'), JSON.stringify(manifest));
  const candidateFile = path.join(directory, 'candidate.json');
  const createdAt = new Date(Date.now() - 60_000).toISOString();
  const publishedAt = new Date(Date.now() - 1_000).toISOString();
  const candidate = {
    schemaVersion: 2,
    packageName,
    version,
    createdAt,
    repoRoot: root,
    sourceFingerprint: 'a'.repeat(64),
    purpose: 'release',
    sourceRevision,
    tarballPath,
    tarballSha512,
    cliBin,
    installRoot,
    binSha256: hash(archiveBin, 'sha256'),
  };
  put(
    path.join(directory, 'publication.json'),
    JSON.stringify({
      schemaVersion: 2,
      state: 'VERIFIED',
      version,
      npmTag: 'next',
      purpose: 'release',
      packageName,
      registry: 'https://registry.npmjs.org/',
      candidateFile,
      sourceFingerprint: candidate.sourceFingerprint,
      sourceRevision,
      tarballSha512,
      integrity,
      finishedAt: publishedAt,
    }),
  );
  return {
    candidate,
    put,
    save: () => put(candidateFile, JSON.stringify(candidate)),
    verify: (overrides = {}) =>
      verifyRcBusinessEvidence({
        repoRoot: root,
        rcCandidateFile: candidateFile,
        rcVersion: version,
        rcCommit: sourceRevision.commit,
        publishedAt,
        integrity,
        ...overrides,
      }),
  };
}

test('historical RC rejects stale evidence and a different tagged tree or npm integrity', async (t) => {
  const fixture = setup(t);
  fixture.save();
  await assert.rejects(fixture.verify({ integrity: 'sha512-incorrect' }), /npm integrity/u);
  fixture.candidate.sourceRevision.tree = 'a'.repeat(40);
  fixture.save();
  await assert.rejects(fixture.verify(), /tagged commit or tree differs/u);
  fixture.candidate.createdAt = new Date(Date.now() - 172_800_000).toISOString();
  fixture.save();
  await assert.rejects(fixture.verify(), /historical candidate identity or age differs/u);
});

test('rewriting local candidate bin information cannot substitute a different executable for npm bytes', async (t) => {
  const fixture = setup(t);
  const modified = '/* replacement installed bin */\n';
  fixture.put(fixture.candidate.cliBin, modified);
  fixture.candidate.binSha256 = hash(modified, 'sha256');
  fixture.save();
  await assert.rejects(fixture.verify(), /npm archive does not match the RC executable identity/u);
});

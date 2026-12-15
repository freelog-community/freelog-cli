import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { classifyChanges, changedFiles } from '../../scripts/ci/change-scope.mjs';

test('docs stay static; the shipped root README still requires package verification', () => {
  assert.deepEqual(classifyChanges(['packages/cli/engineering/研发规范/README.md', 'README.md']), {
    source: false,
    quality: false,
    package: false,
  });
  assert.deepEqual(classifyChanges(['docs/单资源/01.md']), { source: false, quality: false, package: false });
  assert.equal(classifyChanges(['packages/cli/README.md']).package, true);
});

test('module design and collaboration docs stay static without hiding code changes', () => {
  for (const file of [
    'packages/cli/engineering/研发规范/模块协作与文档职责.md',
    'packages/cli/engineering/产品设计/COMMANDS.md',
    'packages/auth-cli/docs/产品设计/授权服务.md',
  ]) {
    assert.deepEqual(classifyChanges([file]), { source: false, quality: false, package: false }, file);
    assert.equal(classifyChanges([file, 'packages/auth-cli/src/index.ts']).source, true, file);
  }
});

test('paused CI permits only explicit manual dispatch and never push or PR triggers', () => {
  const read = (name) => readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), 'utf8');
  const quick = read('ci-quick.yml');
  const full = read('ci.yml');
  for (const workflow of [quick, full]) {
    const triggers = workflow.split('permissions:')[0];
    assert.match(triggers, /on:\s+workflow_dispatch:/);
    assert.doesNotMatch(triggers, /(?:push|pull_request|schedule|workflow_run|repository_dispatch):/);
  }
  assert.match(quick, /name: Quick checks/);
  assert.match(quick, /run: pnpm verify:quick/);
  assert.match(quick, /run: pnpm test:quality/);
  assert.match(quick, /run: pnpm --fail-if-no-match --filter @freelog\/cli verify:package/);
  for (const workflow of [quick, full]) {
    assert.doesNotMatch(workflow, /pull_request_target|continue-on-error|run:.*npm publish/);
    for (const match of workflow.matchAll(/uses: ([^\s]+)@([^\s]+)/g)) assert.match(match[2], /^[a-f0-9]{40}$/);
    assert.match(workflow, /contents: read/);
    assert.match(workflow, /cancel-in-progress: true/);
    assert.match(workflow, /persist-credentials: false/);
  }
});
test('source and harness changes retain their distinct verification obligations', () => {
  assert.deepEqual(classifyChanges(['packages/cli/src/index.ts']), { source: true, quality: false, package: false });
  for (const file of [
    'test/quality/new.test.mjs',
    'scripts/release/core.mjs',
    '.github/workflows/ci.yml',
    'package.json',
    'pnpm-lock.yaml',
    '.changeset/config.json',
    'unclassified.bin',
  ]) {
    assert.deepEqual(classifyChanges([file]), { source: true, quality: true, package: false }, file);
  }
});
test('missing baseline, empty diff and malformed paths fail conservatively', () => {
  for (const files of [null, [], ['../README.md'], [''], ['/README.md'], ['docs\\a.md']]) {
    assert.deepEqual(classifyChanges(files), { source: true, quality: true, package: false });
  }
});

test('renaming source into documentation retains source deletion checks', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'freelog-ci-rename-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, 'temporary Git operation failed');
    return result.stdout.trim();
  };
  git('init', '--quiet');
  git('config', 'user.name', 'CI regression');
  git('config', 'user.email', 'ci@example.invalid');
  mkdirSync(path.join(root, 'packages/cli/src'), { recursive: true });
  mkdirSync(path.join(root, 'docs'));
  writeFileSync(path.join(root, 'packages/cli/src/moved.ts'), 'export const value = 1;\n');
  git('add', '.');
  git('-c', 'core.hooksPath=', 'commit', '--quiet', '-m', 'source');
  const base = git('rev-parse', 'HEAD');
  renameSync(path.join(root, 'packages/cli/src/moved.ts'), path.join(root, 'docs/moved.md'));
  git('add', '.');
  git('-c', 'core.hooksPath=', 'commit', '--quiet', '-m', 'move');
  const files = changedFiles(base, git('rev-parse', 'HEAD'), (tool, args, options) =>
    spawnSync(tool, args, { ...options, cwd: root }),
  );
  assert.ok(files.includes('packages/cli/src/moved.ts'));
  assert.equal(classifyChanges(files).source, true);
});
test('NUL paths preserve spaces/newlines and validated revisions never enter a shell', () => {
  const revision = 'a'.repeat(40);
  let called = false;
  const files = changedFiles(revision, 'b'.repeat(40), (_tool, args, options) => {
    called = true;
    assert.deepEqual(args, ['diff', '--no-renames', '--name-only', '-z', revision, 'b'.repeat(40), '--']);
    assert.equal(options.shell, false);
    return { status: 0, stdout: 'docs/a b.md\0docs/a\nb.md\0' };
  });
  assert.equal(called, true);
  assert.deepEqual(files, ['docs/a b.md', 'docs/a\nb.md']);
  assert.equal(
    changedFiles('$(secret)', revision, () => {
      throw Error('must not spawn');
    }),
    null,
  );
  assert.equal(changedFiles('0'.repeat(40), revision), null);
  assert.equal(
    changedFiles(revision, revision, () => ({ status: 1 })),
    null,
  );
});

test('CI最终汇总always运行，按固定attempt逐个拒绝非success矩阵与关键步骤', async () => {
  const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const section = workflow.slice(workflow.indexOf('  quality-summary:'));
  assert.match(section, /if: \$\{\{ always\(\) \}\}/u);
  assert.match(section, /needs: \[offline-quality, portable-package, portable-smoke\]/u);
  const match = section.match(/node --input-type=module <<'NODE'\r?\n([\s\S]+?)\r?\n\s+NODE/u);
  assert.ok(match, '汇总必须真实读取各matrix job，不能只测needs聚合文本');
  const program = match[1]
    .split(/\r?\n/u)
    .map((line) => line.replace(/^ {10}/u, ''))
    .join('\n');
  const execute = new Function('process', 'fetch', `return (async () => { ${program}\n})();`);
  const revision = 'a'.repeat(40);
  const names = [
    'ubuntu-latest / Node 22',
    'ubuntu-latest / Node 24',
    'windows-latest / Node 22',
    'windows-latest / Node 24',
    'macos-latest / Node 22',
    'macos-latest / Node 24',
  ];
  const data = {
    run: { id: 40, run_attempt: 2, head_sha: revision },
    jobs: names.map((name, index) => ({
      id: index + 1,
      name,
      run_id: 40,
      head_sha: revision,
      status: 'completed',
      conclusion: 'success',
      steps: ['Install locked dependencies', 'Offline quality gates'].map((name) => ({
        name,
        status: 'completed',
        conclusion: 'success',
      })),
    })),
  };

  const summaryFetch = async (url) =>
    new Response(
      JSON.stringify(url.includes('/jobs?') ? { total_count: data.jobs.length, jobs: data.jobs } : data.run),
    );
  const processFixture = {
    env: { GITHUB_RUN_ID: '40', GITHUB_RUN_ATTEMPT: '2', MATRIX_RESULT: 'success', GITHUB_TOKEN: 'test-only' },
  };
  await execute(processFixture, summaryFetch);
  data.jobs[0].conclusion = 'skipped';
  await assert.rejects(execute(processFixture, summaryFetch), /non-success|success|matrix/iu);
  data.jobs[0].conclusion = 'success';
  data.jobs[0].steps[1].conclusion = 'neutral';
  await assert.rejects(execute(processFixture, summaryFetch), /non-success|success|matrix/iu);
});

test('CI只pack一次，六格下载同一tarball，summary同时核精确报告而非只信needs布尔', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const pack = workflow.slice(workflow.indexOf('  portable-package:'), workflow.indexOf('  portable-smoke:'));
  const smoke = workflow.slice(workflow.indexOf('  portable-smoke:'), workflow.indexOf('  quality-summary:'));
  const summary = workflow.slice(workflow.indexOf('  quality-summary:'));
  assert.equal((pack.match(/npm pack /gu) ?? []).length, 1);
  assert.match(pack, /npm pack \.\/packages\/cli --ignore-scripts --pack-destination \.artifacts\/portable-input/u);
  assert.match(pack, /make-manifest --input \.artifacts\/portable-input --source/u);
  assert.match(smoke, /needs: \[portable-package\]/u);
  assert.match(smoke, /os: \[ubuntu-latest, windows-latest, macos-latest\]/u);
  assert.match(smoke, /node: \[22, 24\]/u);
  assert.match(smoke, /name: portable-package-\$\{\{ github\.run_attempt \}\}/u);
  assert.match(smoke, /portable-package-smoke\.mjs run --input/u);
  assert.match(smoke, /if: \$\{\{ always\(\) \}\}/u);
  assert.match(smoke, /if-no-files-found: error/u);
  for (const section of [pack, smoke, summary]) assert.match(section, /include-hidden-files: true/u);
  assert.match(summary, /PORTABLE_RESULT: \$\{\{ needs\.portable-smoke\.result \}\}/u);
  assert.match(summary, /portable-package-smoke\.mjs summarize --input/u);
  assert.match(summary, /pattern: portable-report-\*-\$\{\{ github\.run_attempt \}\}/u);
  assert.doesNotMatch(`${pack}\n${smoke}`, /npm publish|release:publish|release\/cli\.mjs publish/u);
});

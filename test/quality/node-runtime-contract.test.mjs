import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MIN_NODE_VERSION, isSupportedNodeVersion } from '../../packages/cli/src/core/nodeVersion.mjs';

const read = (name) => readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8');
const migrationPlan = '.changeset/require-supported-node-lts.md';
const migrationHistory = 'packages/cli/CHANGELOG.md';

/** Changesets consumes a plan once; the exact release's minor history then becomes its durable evidence. */
export function readNodeMigrationRecord(readText) {
  const minimum = new RegExp(`Node\\.js\\s*${MIN_NODE_VERSION.replaceAll('.', '\\.')}\\b(?![\\dA-Za-z_.-])`, 'u');
  const planned = readText(migrationPlan);
  if (planned !== null) {
    const parts = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/u.exec(planned);
    assert(parts, 'Node migration plan must retain Changesets frontmatter.');
    assert.match(parts[1], /^[ \t]*["']@freelog\/cli["']:[ \t]*minor[ \t]*$/mu);
    assert.match(parts[2], minimum, 'Node migration plan must state the exact runtime minimum.');
    return 'planned-minor';
  }
  const changelog = readText(migrationHistory);
  assert.equal(typeof changelog, 'string', 'A pending Node minor plan or its consumed 0.6.0 history is required.');
  const releases = changelog
    .split(/^## /mu)
    .slice(1)
    .filter((part) => part.split(/\r?\n/u)[0] === '0.6.0');
  assert.equal(releases.length, 1, 'Node migration must be recorded in the exact 0.6.0 release.');
  const minor = releases[0]
    .split(/^### /mu)
    .slice(1)
    .filter((part) => part.split(/\r?\n/u)[0] === 'Minor Changes');
  assert.equal(minor.length, 1, 'The consumed Node migration requires the 0.6.0 Minor Changes section.');
  assert(
    minor[0]
      .split(/^- /mu)
      .slice(1)
      .some((entry) => minimum.test(entry) && /CLI最低运行环境/u.test(entry)),
    'One 0.6.0 minor entry must describe the CLI minimum Node runtime migration.',
  );
  return 'consumed-0.6.0-minor';
}

function readOptionalMigration(name) {
  try {
    return read(name);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

test('CLI, internal SDK and development manifests share the current runtime minimum and Node types', () => {
  for (const name of ['package.json', 'packages/cli/package.json', 'packages/tools-lib/package.json']) {
    assert.equal(JSON.parse(read(name)).engines.node, `>=${MIN_NODE_VERSION}`, name);
  }
  for (const name of ['cli', 'tools-lib']) {
    assert.match(JSON.parse(read(`packages/${name}/package.json`)).devDependencies['@types/node'], /^\^22\./u);
  }
  assert.match(read('packages/cli/tsup.config.ts'), /target:\s*'node22'/u);
});

test('runtime version contract rejects old, incomplete and nonstable values and accepts the exact boundary', () => {
  for (const version of [
    '18.20.8',
    '20.19.0',
    '21.7.3',
    '22.0.0',
    '22.13.9',
    'v22.13.9',
    '22.14',
    '022.14.0',
    '22.14.0-beta.1',
    '',
    null,
    {},
    '999999999999999999999.0.0',
  ]) {
    assert.equal(isSupportedNodeVersion(version), false, 'Unsupported runtime value must be rejected');
  }
  for (const version of ['22.14.0', 'v22.14.0', '22.14.1', '22.18.0', '24.0.0', '26.0.0']) {
    assert.equal(isSupportedNodeVersion(version), true, version);
  }
});

test('installation and packaged usage entrypoints state the same minimum', () => {
  for (const name of [
    'README.md',
    'packages/cli/README.md',
    'docs/README.md',
    'docs/快速上手.md',
    'docs/版本记录.md',
    'packages/cli/engineering/研发规范/01-开发规范.md',
  ]) {
    assert.ok(read(name).includes(MIN_NODE_VERSION), name);
    assert.doesNotMatch(read(name), /(?:要求|前置条件[：:]).{0,15}Node\.js\s*20\+/u, name);
  }
  readNodeMigrationRecord(readOptionalMigration);
});

test('Node migration reader supports the pending minor and exact consumed release without restoring a plan', () => {
  const body = `CLI最低运行环境调整为Node.js${MIN_NODE_VERSION}，停止对Node20及更旧版本的支持。`;
  const plan = `---\n"@freelog/cli": minor\n---\n\n${body}\n`;
  const history = `# @freelog/cli\n\n## 0.6.0\n\n### Minor Changes\n\n- de2c709: ${body}\n\n### Patch Changes\n\n- Other fix.\n`;
  const reader = (pending, notes) => (file) =>
    file === migrationPlan ? pending : file === migrationHistory ? notes : null;
  assert.equal(readNodeMigrationRecord(reader(plan, null)), 'planned-minor');
  assert.equal(readNodeMigrationRecord(reader(null, history)), 'consumed-0.6.0-minor');
  assert.equal(readNodeMigrationRecord(reader(plan.replaceAll('\n', '\r\n'), null)), 'planned-minor');
  assert.equal(readNodeMigrationRecord(reader(null, history.replaceAll('\n', '\r\n'))), 'consumed-0.6.0-minor');
  for (const [pending, notes] of [
    [null, null],
    [plan.replace(': minor', ': patch'), history],
    [plan.replace(MIN_NODE_VERSION, '22.0.0'), history],
    [plan.replace(MIN_NODE_VERSION, `${MIN_NODE_VERSION}-beta.1`), history],
    [null, history.replace('## 0.6.0', '## 0.6.1')],
    [null, history.replace('### Minor Changes', '### Patch Changes')],
    [null, history.replace(MIN_NODE_VERSION, '22.0.0')],
    [null, history.replace(MIN_NODE_VERSION, `${MIN_NODE_VERSION}.1`)],
    [null, history.replace('CLI最低运行环境', 'Unrelated Node mention')],
    [null, `## 0.6.0\n\n### Minor Changes\n\n- Other change.\n\n${history.replace('## 0.6.0', '## 0.7.0')}`],
    [null, `${history}\n${history}`],
  ])
    assert.throws(() => readNodeMigrationRecord(reader(pending, notes)));
});

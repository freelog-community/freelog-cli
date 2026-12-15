import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import { scopedReleaseCase } from '../acceptance/scoped-release-case.mjs';
import { evaluateScopedRelease, scopedConsoleRequest } from '../acceptance/scoped-release-evidence.mjs';

const clock = (seconds) => new Date(Date.UTC(2026, 11, 2, 1, 0, seconds)).toISOString();

function fixture(version = '0.11.0') {
  // These are synthetic assertions for the validator, never a dev acceptance run.
  const runId = 'scoped-test-1';
  const sample = `qa-${createHash('sha256').update(runId).digest('hex').slice(0, 16)}`;
  const filename = `${sample}.png`;
  const title = `CLI ${version} 验收 ${sample}`;
  const account = { username: 'freelog-synthetic', userId: 123 };
  const image = { id: 'a'.repeat(24), version: '1.0.0', title, filename };
  const exhibit = {
    id: 'b'.repeat(24),
    name: `ex-${sample}`,
    resourceName: `${account.username}/${sample}`,
    policyName: `验收免费${sample.slice(-8)}`,
    title,
    nodeId: 80000557,
  };
  const storage = { id: 'c'.repeat(24), bucketName: 'audio-parse-test-20261118', filename, sha1: 'e'.repeat(40) };
  const collection = { id: 'd'.repeat(24), title: '验收合集', itemResourceTitle: '已编辑的验收单品' };
  const binSha256 = '1'.repeat(64);
  const sourceFingerprint = '2'.repeat(64);
  const tarballSha512 = '3'.repeat(128);
  const cliBin = path.resolve('candidate/install/node_modules/@freelog/cli/dist/bin/index.js');
  const evidenceDir = path.resolve('candidate/evidence', runId);
  const cli = [];
  const reads = [];
  let step = 2;
  const action = (label, command, stdoutJson, extra) => {
    cli.push({
      label,
      command,
      at: clock(step++),
      exitCode: 0,
      ...(stdoutJson === undefined ? {} : { stdoutJson }),
      ...extra,
    });
  };
  const read = (label, fields) => reads.push({ label, at: clock(step++), fields });
  const selector = ['--resource', `id:${image.id}`];
  const collectionSelector = ['--resource', `id:${collection.id}`];
  const stored = {
    userId: account.userId,
    objectId: storage.id,
    bucketName: storage.bucketName,
    objectName: filename,
    sha1: storage.sha1,
    resourceTypeCode: '',
  };
  const versionResult = {
    resourceId: image.id,
    resourceTypeCode: 'RT005001',
    filename,
    fileSha1: storage.sha1,
    version: image.version,
    userId: account.userId,
  };
  const policyId = '4'.repeat(32);
  const template = { id: '6a9fc973272256003047ec1d', fingerprint: '5'.repeat(64), parameters: [] };
  const detail = {
    presentableId: exhibit.id,
    nodeId: exhibit.nodeId,
    presentableName: exhibit.name,
    presentableTitle: title,
    resourceId: image.id,
    version: image.version,
    onlineStatus: 0,
  };
  const add = ['exhibit', 'add', image.id, '--node', String(exhibit.nodeId), '--name', exhibit.name];

  read('primary identity', account);
  action('primary CLI login', ['login']);
  read('isolated CLI identity', account);
  action('inspect type', ['type', 'info', 'RT005001'], { code: 'RT005001', status: 1, isTerminate: true });
  read('owned collection baseline', {
    resourceId: collection.id,
    resourceTitle: collection.title,
    resourceName: `${account.username}/qa-collection-path-test`,
    userId: account.userId,
    subjectType: 4,
    status: 1,
  });
  action('author collection log page', ['collection', 'log', 'list', ...collectionSelector], [{ logId: 'log1' }]);
  action(
    'author collection log all',
    ['collection', 'log', 'list', '--all', '--yes', ...collectionSelector],
    [{ logId: 'log1' }, { logId: 'log2' }],
  );
  action(
    'author collection current items',
    ['collection', 'item', 'list', ...collectionSelector],
    [{ itemId: 'item1', itemTitle: '另一目录标签', resourceTitle: collection.itemResourceTitle }],
  );
  action(
    'read own test storage buckets',
    ['storage', 'bucket', 'list'],
    [{ userId: account.userId, bucketName: storage.bucketName }],
  );
  action('list own nodes', ['node', 'list'], {
    data: [{ ownerUserId: account.userId, nodeId: exhibit.nodeId, status: 1 }],
  });
  action(
    'upload fresh sample',
    ['storage', 'upload', path.resolve('guided-use', filename), '--bucket', storage.bucketName, '--yes'],
    stored,
  );
  action('read upload', ['storage', 'show', storage.id], stored);
  action(
    'create storage-backed resource',
    ['create', '--name', sample, '--title', title, '--type', 'RT005001', '--storage-object', storage.id, '--yes'],
    { resourceId: image.id, name: sample, typeCode: 'RT005001' },
  );
  action('prepare storage-backed version', ['create-version', '--prepare', ...selector, '--yes'], {
    resourceId: image.id,
    outcome: 'prepared',
    draftRetained: true,
  });
  action(
    'add local field to replace',
    ['version', 'attr', 'add', `名称=验收草稿备注 键=qaNote 值=${sample}`, ...selector, '--yes'],
    {},
  );
  action('read draft before import', ['version', 'show', '--local', ...selector], {
    ...versionResult,
    customPropertyDescriptors: [{ key: 'qaNote', defaultValue: sample }],
  });
  action(
    'import selected storage attributes',
    ['version', 'draft', 'import-storage', storage.id, '--groups', 'attributes', ...selector, '--yes'],
    {
      imported: true,
      groups: ['attributes'],
    },
    { previewCount: 1 },
  );
  action('read prepared draft', ['version', 'show', '--local', ...selector], {
    ...versionResult,
    customPropertyDescriptors: [],
  });
  action('publish first version', ['create-version', ...selector, '--yes'], {
    resourceId: image.id,
    outcome: 'published',
    draftRetained: false,
    version: image.version,
  });
  action('read exact version', ['version', 'show', '--version', '1.0.0', ...selector], versionResult);
  read('read exact version independently', versionResult);
  action('find approved free image policy', ['policy', 'template', 'list', ...selector], { templates: [template] });
  action(
    'create free source policy',
    [
      'policy',
      'template',
      'apply',
      template.id,
      '--template-fingerprint',
      template.fingerprint,
      '--name',
      exhibit.policyName,
      ...selector,
      '--yes',
    ],
    {},
  );
  read('read source policy terms', {
    resourceId: image.id,
    resourceName: exhibit.resourceName,
    resourceTitle: title,
    userId: account.userId,
    baseUpcastResources: [],
    policies: [
      { policyId, policyName: exhibit.policyName, status: 1, policyText: 'FOR SELF Initial Permit: terminate' },
    ],
  });
  action('publish sample visibility for signing', ['online', ...selector, '--yes'], {
    resourceId: image.id,
    status: 1,
    changed: true,
  });
  read('confirm approved node before signing', { nodeId: exhibit.nodeId, ownerUserId: account.userId, status: 1 });
  action(
    'sign test source once',
    [...add, '--version', image.version, '--sign-policy', `${image.id}=${policyId}`, '--yes'],
    {
      exhibitId: exhibit.id,
      nodeId: exhibit.nodeId,
      resourceId: image.id,
      version: image.version,
      reused: false,
      paymentPerformed: false,
    },
  );
  action('read created exhibit', ['exhibit', 'show', exhibit.id], detail);
  action('keep already created exhibit', add, {
    exhibitId: exhibit.id,
    nodeId: exhibit.nodeId,
    reused: true,
    onlineStatus: 0,
  });
  action('read exhibit after reuse', ['exhibit', 'show', exhibit.id], detail);
  read('read exhibit independently', detail);

  const dev = {
    image,
    exhibit,
    storage,
    collection,
    account,
    observations: {
      runId,
      startedAt: clock(1),
      completedAt: clock(step++),
      source: { version, binSha256, sourceFingerprint, tarballSha512 },
      cli,
      reads,
    },
  };
  const rows = {
    image: [
      `24 link Description: ${title}, Value: console.devfreelog.com/resource/details/${image.id}`,
      '31 text 版本 1.0.0',
      `37 text ${filename}`,
    ],
    exhibit: [
      '25 text 未上架',
      `29 heading ${title}, Value: 2`,
      `34 text 图片/照片 | 展品授权标识：本人节点/${exhibit.name}`,
      `38 text ${exhibit.resourceName}`,
      `59 text ${account.username} ｜图片 / 照片 \uE6A1 ${exhibit.policyName}`,
    ],
    storage: [`36 heading ${storage.bucketName}, Value: 1`, `110 text ${storage.bucketName}/${filename}`],
    collection: [
      `24 link Description: ${collection.title}, Value: console.devfreelog.com/resource/collectionDetails/${collection.id}`,
      `49 link Description: ${collection.itemResourceTitle} 更多信息： ${collection.itemResourceTitle} | 阅读/文章 | 发布时间 2026-12-02, Help: 点击查看单品合约或处理授权`,
    ],
  };
  const requestedAt = clock(step++);
  const browser = Object.entries(rows).map(([kind, pageRows], index) => {
    const request = scopedConsoleRequest({
      kind,
      runId,
      nonce: (index + 6).toString(16).repeat(32),
      cliBin,
      binSha256,
      requestedAt,
      expiresAt: clock(150),
      dev,
    });
    const {
      expected: ignoredExpected,
      requestedAt: ignoredRequested,
      expiresAt: ignoredExpires,
      ...identity
    } = request;
    assert.ok(ignoredExpected && ignoredRequested && ignoredExpires);
    const capture = {
      ...identity,
      startedAt: clock(step++),
      finishedAt: clock(step++),
      axState: [
        `Browser tab: 3, Title: "Freelog", URL: "${request.url}".`,
        `1 AXWebArea Freelog, URL: ${request.url.slice('https://'.length)}`,
        ...pageRows,
      ].join('\n'),
    };
    return { request, capture };
  });
  return {
    runId,
    evidenceDir,
    cliBin,
    binSha256,
    sourceFingerprint,
    tarballSha512,
    startedAt: clock(0),
    finishedAt: clock(step++),
    dev,
    browser,
  };
}

const action = (o, label) => o.dev.observations.cli.find((entry) => entry.label === label);
const read = (o, label) => o.dev.observations.reads.find((entry) => entry.label === label);

test('scoped release recomputes all obligations from a complete, linked dev and browser trace', () => {
  const observation = fixture();
  const result = evaluateScopedRelease(observation);
  assert.equal(result.id, scopedReleaseCase.id);
  assert.deepEqual(
    result.assertions.filter(({ passed }) => !passed),
    [],
  );
  assert.equal(result.status, 'PASS');
  assert.equal(result.observations, observation);
  assert.equal(Object.hasOwn(observation.browser[2].request.expected, 'sha1'), false);
});

test('a release candidate version is accepted by the same scoped evidence validation', () => {
  assert.equal(evaluateScopedRelease(fixture('1.0.0-rc.1')).status, 'PASS');
  assert.equal(evaluateScopedRelease(fixture('1.0.0-beta.1')).status, 'FAIL');
});

test('rejects spoofed success, mismatched reads, unsafe sign and a changed browser observation', () => {
  for (const [assertion, tamper] of [
    [
      'run-binding',
      (o) => {
        o.tarballSha512 = 'f'.repeat(128);
      },
    ],
    [
      'run-binding',
      (o) => {
        read(o, 'isolated CLI identity').fields = { ...o.dev.account, userId: 456 };
      },
    ],
    [
      'owned-collection',
      (o) => {
        action(o, 'author collection log all').stdoutJson = [];
      },
    ],
    [
      'storage-source',
      (o) => {
        action(o, 'read upload').stdoutJson = { ...action(o, 'read upload').stdoutJson, sha1: 'f'.repeat(40) };
      },
    ],
    [
      'version-publication',
      (o) => {
        action(o, 'import selected storage attributes').previewCount = 2;
      },
    ],
    [
      'version-publication',
      (o) => {
        read(o, 'read exact version independently').fields = {
          ...read(o, 'read exact version independently').fields,
          version: '1.1.0',
        };
      },
    ],
    [
      'first-signing-and-reuse',
      (o) => {
        read(o, 'read source policy terms').fields.policies[0].policyText = 'payment';
      },
    ],
    [
      'first-signing-and-reuse',
      (o) => {
        action(o, 'keep already created exhibit').stdoutJson.reused = false;
      },
    ],
    [
      'browser-observations',
      (o) => {
        o.browser.pop();
      },
    ],
    [
      'browser-observations',
      (o) => {
        o.browser[3].capture.axState = o.browser[3].capture.axState.replaceAll(
          o.dev.collection.itemResourceTitle,
          '其他单品',
        );
      },
    ],
    [
      'browser-observations',
      (o) => {
        o.browser[2].request.expected.id = 'f'.repeat(24);
      },
    ],
    [
      'browser-observations',
      (o) => {
        o.browser[2].capture.startedAt = o.browser[0].capture.startedAt;
      },
    ],
  ]) {
    const observation = fixture();
    tamper(observation);
    observation.status = 'PASS';
    const result = evaluateScopedRelease(observation);
    assert.equal(result.status, 'FAIL', assertion);
    assert.equal(result.assertions.find(({ id }) => id === assertion).passed, false, assertion);
  }
});

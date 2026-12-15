/** Source-fixed predicates for the affected storage, image, exhibit and collection journey. */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { releaseVersion } from '../../scripts/release/version.mjs';
import { lifecycleResult } from './dev-lifecycle-evidence.mjs';
import { pureFreePolicy } from './exhibit-lifecycle-evidence.mjs';
import { scopedConsolePageUrl, validateScopedConsolePage } from './scoped-console-page.mjs';

import { scopedReleaseCase } from './scoped-release-case.mjs';

const pageFields = Object.freeze({
  image: ['id', 'version', 'title', 'filename'],
  exhibit: ['id', 'name', 'resourceName', 'policyName', 'title'],
  storage: ['id', 'bucketName', 'filename'],
  collection: ['id', 'title', 'itemResourceTitle'],
});
const pageKinds = Object.keys(pageFields);
const commandOrder = [
  'primary CLI login',
  'inspect type',
  'author collection log page',
  'author collection log all',
  'author collection current items',
  'read own test storage buckets',
  'list own nodes',
  'upload fresh sample',
  'read upload',
  'create storage-backed resource',
  'prepare storage-backed version',
  'add local field to replace',
  'read draft before import',
  'import selected storage attributes',
  'read prepared draft',
  'publish first version',
  'read exact version',
  'find approved free image policy',
  'create free source policy',
  'publish sample visibility for signing',
  'sign test source once',
  'read created exhibit',
  'keep already created exhibit',
  'read exhibit after reuse',
];
const readOrder = [
  'primary identity',
  'isolated CLI identity',
  'owned collection baseline',
  'read exact version independently',
  'read source policy terms',
  'confirm approved node before signing',
  'read exhibit independently',
];
const approvedNodeId = 80000557;
const approvedBucket = 'audio-parse-test-20261118';
const approvedTemplate = '6a9fc973272256003047ec1d';
const id = (value) => typeof value === 'string' && /^[a-f0-9]{24}$/u.test(value);
const policyId = (value) =>
  typeof value === 'string' && /^[A-Za-z0-9_.-]+$/u.test(value) && !['.', '..'].includes(value);
const text = (value) => typeof value === 'string' && value.length > 0 && value.length <= 1_000;
const sha1 = (value) => typeof value === 'string' && /^[a-f0-9]{40}$/u.test(value);
const positiveInteger = (value) => Number.isSafeInteger(value) && value > 0;
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const iso = (value) =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;

export function scopedConsoleRequest({ kind, runId, nonce, cliBin, binSha256, requestedAt, expiresAt, dev }) {
  if (!Object.hasOwn(pageFields, kind)) throw new Error('Unknown scoped Console page.');
  const expected = Object.fromEntries(pageFields[kind].map((key) => [key, dev?.[kind]?.[key]]));
  if (!id(expected.id) || !Object.values(expected).every(text)) throw new Error('Incomplete scoped Console target.');
  return {
    kind,
    url: scopedConsolePageUrl(kind, expected),
    runId,
    nonce,
    cliBin,
    binSha256,
    requestedAt,
    expiresAt,
    expected,
  };
}

function runBinding(observation) {
  const { runId, cliBin, binSha256, evidenceDir, sourceFingerprint, tarballSha512, startedAt, finishedAt, dev } =
    observation;
  const trace = dev?.observations;
  if (
    typeof runId !== 'string' ||
    !/^[A-Za-z0-9-]{1,80}$/u.test(runId) ||
    typeof cliBin !== 'string' ||
    !path.isAbsolute(cliBin) ||
    typeof evidenceDir !== 'string' ||
    !path.isAbsolute(evidenceDir) ||
    path.basename(evidenceDir) !== runId ||
    typeof binSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/u.test(binSha256) ||
    !/^[a-f0-9]{64}$/u.test(sourceFingerprint ?? '') ||
    !/^[a-f0-9]{128}$/u.test(tarballSha512 ?? '') ||
    trace?.runId !== runId ||
    trace.source?.binSha256 !== binSha256 ||
    trace.source?.sourceFingerprint !== sourceFingerprint ||
    trace.source?.tarballSha512 !== tarballSha512 ||
    !releaseVersion(trace.source?.version) ||
    ![startedAt, finishedAt, trace.startedAt, trace.completedAt].every(iso) ||
    startedAt > trace.startedAt ||
    trace.startedAt > trace.completedAt ||
    trace.completedAt > finishedAt ||
    Date.parse(finishedAt) - Date.parse(startedAt) > 1_800_000 ||
    !positiveInteger(dev.account?.userId) ||
    !/^freelog[a-z0-9_-]+$/iu.test(dev.account?.username ?? '')
  )
    return false;
  const ordered = (events, labels) =>
    Array.isArray(events) &&
    equal(
      events.map((event) => event?.label),
      labels,
    ) &&
    events.every(
      (event, index) =>
        object(event) &&
        iso(event.at) &&
        event.at >= (events[index - 1]?.at ?? trace.startedAt) &&
        event.at <= trace.completedAt,
    );
  return ordered(trace.cli, commandOrder) && ordered(trace.reads, readOrder);
}

function validateDev(dev) {
  const checks = {};
  const commands = new Map(dev.observations.cli.map((row) => [row.label, row]));
  const reads = new Map(dev.observations.reads.map((row) => [row.label, row]));
  const sampleName = `qa-${createHash('sha256').update(dev.observations.runId).digest('hex').slice(0, 16)}`;
  const check = (name, fn) => {
    try {
      checks[name] = fn() === true;
    } catch {
      checks[name] = false;
    }
  };
  const cli = (label, command) => {
    const row = commands.get(label);
    if (row?.exitCode !== 0 || !equal(row.command, command)) throw new Error('Scoped command differs.');
    return row.stdoutJson;
  };
  const read = (label) => reads.get(label)?.fields;
  const ownedBy = (row) => row?.userId === dev.account.userId;
  const selector = (resourceId) => ['--resource', `id:${resourceId}`];
  const readBetween = (label, earlier, later) =>
    reads.get(label).at >= commands.get(earlier).at &&
    (later === undefined || reads.get(label).at <= commands.get(later).at);

  check('run-binding', () => {
    const login = commands.get('primary CLI login');
    return (
      cli('primary CLI login', ['login']) === undefined &&
      !Object.hasOwn(login, 'stdoutJson') &&
      equal(read('primary identity'), dev.account) &&
      equal(read('isolated CLI identity'), dev.account) &&
      reads.get('primary identity').at <= login.at &&
      readBetween('isolated CLI identity', 'primary CLI login', 'inspect type')
    );
  });

  check('owned-collection', () => {
    const { collection } = dev;
    const target = selector(collection.id);
    const baseline = read('owned collection baseline');
    const first = cli('author collection log page', ['collection', 'log', 'list', ...target]);
    const all = cli('author collection log all', ['collection', 'log', 'list', '--all', '--yes', ...target]);
    const items = cli('author collection current items', ['collection', 'item', 'list', ...target]);
    return (
      id(collection.id) &&
      text(collection.title) &&
      text(collection.itemResourceTitle) &&
      readBetween('owned collection baseline', 'inspect type', 'author collection log page') &&
      ownedBy(baseline) &&
      baseline.subjectType === 4 &&
      baseline.resourceId === collection.id &&
      baseline.resourceTitle === collection.title &&
      baseline.resourceName?.startsWith(`${dev.account.username}/qa-collection-path-`) &&
      Array.isArray(first) &&
      first.length > 0 &&
      Array.isArray(all) &&
      all.length >= first.length &&
      equal(all.slice(0, first.length), first) &&
      Array.isArray(items) &&
      items[0]?.resourceTitle === collection.itemResourceTitle &&
      text(items[0].itemId)
    );
  });

  check('storage-source', () => {
    const { storage } = dev;
    const type = cli('inspect type', ['type', 'info', 'RT005001']);
    const buckets = cli('read own test storage buckets', ['storage', 'bucket', 'list']);
    const file = commands.get('upload fresh sample')?.command?.[2];
    if (typeof file !== 'string' || !path.isAbsolute(file) || path.basename(file) !== storage.filename) return false;
    const uploaded = cli('upload fresh sample', ['storage', 'upload', file, '--bucket', storage.bucketName, '--yes']);
    const stored = cli('read upload', ['storage', 'show', storage.id]);
    return (
      id(storage.id) &&
      storage.bucketName === approvedBucket &&
      storage.filename === `${sampleName}.png` &&
      sha1(storage.sha1) &&
      type?.code === 'RT005001' &&
      type.status === 1 &&
      type.isTerminate === true &&
      Array.isArray(buckets) &&
      buckets.some((row) => ownedBy(row) && row.bucketName === storage.bucketName) &&
      [uploaded, stored].every(
        (row) =>
          ownedBy(row) &&
          row.objectId === storage.id &&
          row.bucketName === storage.bucketName &&
          row.objectName === storage.filename &&
          row.sha1 === storage.sha1,
      )
    );
  });

  check('version-publication', () => {
    const { image, storage } = dev;
    const target = selector(image.id);
    const created = cli('create storage-backed resource', [
      'create',
      '--name',
      sampleName,
      '--title',
      image.title,
      '--type',
      'RT005001',
      '--storage-object',
      storage.id,
      '--yes',
    ]);
    const prepared = cli('prepare storage-backed version', ['create-version', '--prepare', ...target, '--yes']);
    cli('add local field to replace', [
      'version',
      'attr',
      'add',
      `名称=验收草稿备注 键=qaNote 值=${sampleName}`,
      ...target,
      '--yes',
    ]);
    const before = cli('read draft before import', ['version', 'show', '--local', ...target]);
    const imported = cli('import selected storage attributes', [
      'version',
      'draft',
      'import-storage',
      storage.id,
      '--groups',
      'attributes',
      ...target,
      '--yes',
    ]);
    const after = cli('read prepared draft', ['version', 'show', '--local', ...target]);
    const published = cli('publish first version', ['create-version', ...target, '--yes']);
    const version = cli('read exact version', ['version', 'show', '--version', '1.0.0', ...target]);
    const independent = read('read exact version independently');
    return (
      id(image.id) &&
      image.version === '1.0.0' &&
      image.title === `CLI ${dev.observations.source.version} 验收 ${sampleName}` &&
      image.filename === storage.filename &&
      created?.resourceId === image.id &&
      created.name === sampleName &&
      created.typeCode === 'RT005001' &&
      prepared?.resourceId === image.id &&
      prepared.outcome === 'prepared' &&
      prepared.draftRetained === true &&
      [before, after, version].every((row) => row?.resourceTypeCode === 'RT005001') &&
      [before, after, version, independent].every(
        (row) => row?.resourceId === image.id && row.filename === image.filename && row.fileSha1 === storage.sha1,
      ) &&
      Array.isArray(before.customPropertyDescriptors) &&
      Array.isArray(after.customPropertyDescriptors) &&
      before.customPropertyDescriptors.some((row) => row?.key === 'qaNote' && row.defaultValue === sampleName) &&
      !after.customPropertyDescriptors.some((row) => row?.key === 'qaNote') &&
      imported?.imported === true &&
      equal(imported.groups, ['attributes']) &&
      commands.get('import selected storage attributes')?.previewCount === 1 &&
      published?.resourceId === image.id &&
      published.outcome === 'published' &&
      published.draftRetained === false &&
      published.version === image.version &&
      ownedBy(version) &&
      ownedBy(independent) &&
      version.version === image.version &&
      independent.version === image.version &&
      readBetween('read exact version independently', 'read exact version', 'find approved free image policy')
    );
  });

  check('first-signing-and-reuse', () => {
    const { image, exhibit } = dev;
    const target = selector(image.id);
    const nodes = cli('list own nodes', ['node', 'list']);
    const templates = cli('find approved free image policy', ['policy', 'template', 'list', ...target]);
    const template = templates?.templates?.find((row) => row.id === approvedTemplate && equal(row.parameters, []));
    if (!template || !/^[a-f0-9]{64}$/u.test(template.fingerprint)) return false;
    cli('create free source policy', [
      'policy',
      'template',
      'apply',
      approvedTemplate,
      '--template-fingerprint',
      template.fingerprint,
      '--name',
      exhibit.policyName,
      ...target,
      '--yes',
    ]);
    const source = read('read source policy terms');
    const policies = source?.policies?.filter((row) => row?.status === 1 && row.policyName === exhibit.policyName);
    if (
      source?.policies?.length !== 1 ||
      policies?.length !== 1 ||
      !policyId(policies[0].policyId) ||
      !pureFreePolicy(policies[0].policyText)
    )
      return false;
    const online = cli('publish sample visibility for signing', ['online', ...target, '--yes']);
    const nodeBeforeSigning = read('confirm approved node before signing');
    const add = ['exhibit', 'add', image.id, '--node', String(exhibit.nodeId), '--name', exhibit.name];
    const created = cli('sign test source once', [
      ...add,
      '--version',
      image.version,
      '--sign-policy',
      `${image.id}=${policies[0].policyId}`,
      '--yes',
    ]);
    const detail = cli('read created exhibit', ['exhibit', 'show', exhibit.id]);
    const reused = cli('keep already created exhibit', add);
    const again = cli('read exhibit after reuse', ['exhibit', 'show', exhibit.id]);
    const independent = read('read exhibit independently');
    const matchingDetail = (row) =>
      row?.presentableId === exhibit.id &&
      row.nodeId === exhibit.nodeId &&
      row.presentableName === exhibit.name &&
      row.presentableTitle === exhibit.title &&
      row.resourceId === image.id &&
      row.version === image.version &&
      row.onlineStatus === 0;
    return (
      id(exhibit.id) &&
      exhibit.nodeId === approvedNodeId &&
      exhibit.name === `ex-${sampleName}` &&
      exhibit.policyName === `验收免费${sampleName.slice(-8)}` &&
      exhibit.title === image.title &&
      Array.isArray(nodes?.data) &&
      nodes.data.some(
        (row) => row.nodeId === exhibit.nodeId && row.ownerUserId === dev.account.userId && row.status === 1,
      ) &&
      nodeBeforeSigning?.nodeId === exhibit.nodeId &&
      nodeBeforeSigning.ownerUserId === dev.account.userId &&
      nodeBeforeSigning.status === 1 &&
      readBetween(
        'confirm approved node before signing',
        'publish sample visibility for signing',
        'sign test source once',
      ) &&
      ownedBy(source) &&
      source.resourceId === image.id &&
      source.resourceName === exhibit.resourceName &&
      exhibit.resourceName === `${dev.account.username}/${sampleName}` &&
      source.resourceTitle === image.title &&
      equal(source.baseUpcastResources, []) &&
      readBetween('read source policy terms', 'create free source policy', 'publish sample visibility for signing') &&
      online?.resourceId === image.id &&
      online.status === 1 &&
      online.changed === true &&
      created?.exhibitId === exhibit.id &&
      created.nodeId === exhibit.nodeId &&
      created.resourceId === image.id &&
      created.version === image.version &&
      created.reused === false &&
      created.paymentPerformed === false &&
      reused?.exhibitId === exhibit.id &&
      reused.nodeId === exhibit.nodeId &&
      reused.reused === true &&
      reused.onlineStatus === 0 &&
      matchingDetail(detail) &&
      matchingDetail(independent) &&
      equal(detail, again) &&
      readBetween('read exhibit independently', 'read exhibit after reuse')
    );
  });

  return checks;
}

function browserMatches(observation) {
  const { browser, dev, runId, cliBin, binSha256, finishedAt } = observation;
  if (!Array.isArray(browser) || browser.length !== pageKinds.length) return false;
  const nonces = new Set();
  let previous = dev.observations.completedAt;
  return browser.every((entry, index) => {
    const kind = pageKinds[index];
    const request = entry?.request;
    try {
      if (
        !request ||
        nonces.has(request.nonce) ||
        !equal(
          request,
          scopedConsoleRequest({
            kind,
            runId,
            cliBin,
            binSha256,
            dev,
            nonce: request.nonce,
            requestedAt: request.requestedAt,
            expiresAt: request.expiresAt,
          }),
        )
      )
        return false;
      const projected = validateScopedConsolePage(request, entry.capture);
      if (
        request.requestedAt < dev.observations.completedAt ||
        projected.startedAt < previous ||
        projected.finishedAt > finishedAt ||
        projected.actualUrl !== request.url
      )
        return false;
      nonces.add(request.nonce);
      previous = projected.finishedAt;
      return true;
    } catch {
      return false;
    }
  });
}

export function evaluateScopedRelease(observation = {}) {
  const binding = object(observation) && runBinding(observation);
  if (!binding) return lifecycleResult(scopedReleaseCase, observation, {});
  const { dev } = observation;
  const checks = validateDev(dev);
  checks['browser-observations'] = browserMatches(observation);
  return lifecycleResult(scopedReleaseCase, observation, checks);
}

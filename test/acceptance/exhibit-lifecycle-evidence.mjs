/** Node-side acceptance is independent of author publication; same-run sources are prerequisites only. */
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { loadConsoleRoundtripPrerequisite } from './console-roundtrip-evidence.mjs';
import { evaluateCollectionLifecycleCase, validateCollectionLifecycleFiles } from './collection-lifecycle-evidence.mjs';
import { lifecycleBinding, lifecycleResult, requiredActions } from './dev-lifecycle-evidence.mjs';
import { exhibitTrace } from './exhibit-lifecycle-trace.mjs';

const descriptor = (kind) =>
  Object.freeze({
    id: `EXHIBIT.LIFECYCLE.${kind.toUpperCase()}`,
    script: 'verify-exhibit-lifecycle.mjs',
    kind: 'product-case',
    required: true,
    parentRule: 'COMMAND.PARAMETER_CONTRACT',
    title: `Node exhibit ${kind}: explicit licensing, consumer policy/shelf and source version controls`,
    assertionIds: Object.freeze([
      'run-binding',
      'commands',
      'same-run-sources',
      'owned-node-preserved',
      'node-contract',
      'idempotent',
      'consumer-policy-shelf',
      ...(kind === 'image' ? ['version-auto'] : ['unsupported-version']),
      'source-restored',
    ]),
    designRefs: [
      { path: 'packages/cli/engineering/产品设计/节点与展品/发行后编辑与主题管理.md', section: '展示版本与自动更新' },
      { path: 'packages/cli/engineering/产品设计/节点与展品/README.md', section: '节点展品签约与管理' },
    ],
  });
export const exhibitLifecycleCases = Object.freeze(['image', 'collection'].map(descriptor));
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
function boundCase(file, caseId, evidenceDir, runId, installed, evaluate) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || realpathSync(file) !== file || stat.size > 5_000_000)
    throw new Error('Unsafe prerequisite suite.');
  const bytes = readFileSync(file),
    report = JSON.parse(bytes),
    leaf = report.cases?.find((c) => c.id === caseId),
    o = leaf?.observations;
  const rawFile = `${file}.${caseId.replace(/[^A-Za-z0-9_-]/gu, '_')}.evidence.json`,
    rawStat = lstatSync(rawFile);
  if (!rawStat.isFile() || rawStat.isSymbolicLink() || realpathSync(rawFile) !== rawFile || rawStat.size > 5_000_000)
    throw new Error('Unsafe prerequisite sidecar.');
  const raw = readFileSync(rawFile),
    parsed = JSON.parse(raw),
    checked = evaluate(o);
  if (
    !rawStat.isFile() ||
    rawStat.isSymbolicLink() ||
    realpathSync(rawFile) !== rawFile ||
    rawStat.size > 5_000_000 ||
    report.schemaVersion !== 1 ||
    parsed.schemaVersion !== 1 ||
    leaf?.status !== 'PASS' ||
    leaf.evidenceRef?.path !== rawFile ||
    leaf.evidenceRef.sha256 !== hash(raw) ||
    leaf.evidenceRef.runId !== runId ||
    parsed.runId !== runId ||
    parsed.caseId !== caseId ||
    !equal(parsed.observations, o) ||
    !equal(parsed.assertions, leaf.assertions) ||
    o?.runId !== runId ||
    o.evidenceDir !== evidenceDir ||
    o.cliBin !== installed.cliBin ||
    o.binSha256 !== installed.binSha256 ||
    checked.status !== 'PASS' ||
    !equal(checked.assertions, leaf.assertions)
  )
    throw new Error('Same-run prerequisite binding/semantic evidence differs.');
  return { observations: o, reference: { file, sha256: hash(bytes), caseId, rawFile, rawSha256: hash(raw) } };
}
export function pureFreePolicy(text) {
  return (
    typeof text === 'string' &&
    /^\s*FOR\s+(?:SELF|PUBLIC)\s+Initial\s+(?:Permit|Full)\s*:\s*terminate\s*$/u.test(
      text.replace(/\/\/[^\r\n]*/gu, ''),
    )
  );
}
export function loadExhibitSources(evidenceDir, runId, installed) {
  const image = loadConsoleRoundtripPrerequisite({ evidenceDir, runId, installed, kind: 'image' });
  const bind = loadConsoleRoundtripPrerequisite({ evidenceDir, runId, installed, kind: 'image-bind' });
  const loaded = boundCase(
      path.join(evidenceDir, 'verify-collection-lifecycle.mjs.json'),
      'COLLECTION.LIFECYCLE.FIRST_UPDATE',
      evidenceDir,
      runId,
      installed,
      (o) => evaluateCollectionLifecycleCase('COLLECTION.LIFECYCLE.FIRST_UPDATE', o),
    ),
    o = loaded.observations;
  validateCollectionLifecycleFiles(o);
  if (bind.source.resourceId !== image.source.resourceId)
    throw new Error('Bind lifecycle belongs to a different image.');
  return {
    image: {
      resourceId: image.source.resourceId,
      retainedArtifact: image.source.retainedArtifact,
      prerequisite: image.prerequisite,
      bindPrerequisite: bind.prerequisite,
    },
    collection: { resourceId: o.collectionIdentity.resourceId, ...loaded.reference },
  };
}
export function validateExhibitPrerequisites(o) {
  const loaded = loadExhibitSources(o.evidenceDir, o.runId, o);
  if (!equal(loaded, o.facts.prerequisites)) throw new Error('Source prerequisite files changed.');
}
const contractFacts = (rows) =>
  rows
    ?.map(({ contractId, subjectId, subjectType, licenseeId, licenseeIdentityType, policyId, status }) => ({
      contractId,
      subjectId,
      subjectType,
      licenseeId: String(licenseeId),
      licenseeIdentityType,
      policyId,
      status,
    }))
    .sort((a, b) => a.contractId.localeCompare(b.contractId));
export function exhibitSnapshot(row) {
  return Object.fromEntries(
    [
      'presentableId',
      'nodeId',
      'presentableName',
      'presentableTitle',
      'version',
      'onlineStatus',
      'autoUpdateStatus',
      'subjectType',
    ].map((k) => [k, row[k] ?? null]),
  );
}
export function evaluateExhibitLifecycle(id, o) {
  const leaf = exhibitLifecycleCases.find((item) => item.id === id);
  if (!leaf) throw new Error('Unknown exhibit lifecycle case.');
  const kind = id.endsWith('IMAGE') ? 'image' : 'collection',
    f = o?.facts ?? {},
    s = f.exhibits?.[kind] ?? {},
    subject = kind === 'image' ? 1 : 4,
    checks = lifecycleBinding(o);
  const before = f.nodeBefore,
    after = f.nodeAfter,
    normalize = (node) => node && Object.fromEntries(Object.entries(node).filter(([key]) => key !== 'updateDate'));
  checks.commands &&= requiredActions(
    o,
    [
      'add',
      'same-source-add',
      'show',
      'templates',
      'policy-apply',
      'policy-list',
      'policy-off',
      'policy-on',
      'online',
      'last-policy',
      'offline',
      'source-restore',
    ].map((label) => `${kind}-${label}`),
  );
  checks.commands &&= exhibitTrace(kind, o);
  checks['same-run-sources'] =
    s.resourceId === f.prerequisites?.[kind]?.resourceId &&
    s.baseline?.userId === o.owner?.userId &&
    s.baseline?.subjectType === subject &&
    s.baseline?.status === 4;
  checks['owned-node-preserved'] =
    Number.isSafeInteger(before?.nodeId) &&
    before.ownerUserId === o.owner?.userId &&
    before.nodeType === 0 &&
    before.status === 1 &&
    equal(normalize(before), normalize(after)) &&
    f.originalExhibits?.every((row) =>
      equal(
        row,
        f.finalOriginalExhibits?.find((next) => next.presentableId === row.presentableId),
      ),
    ) &&
    !(o.actions ?? []).some((a) => a.argv[0] === 'node' && a.argv[1] === 'create');
  checks['node-contract'] =
    s.contractsBefore?.length === 0 &&
    s.contractsCreated?.length === 1 &&
    s.contractsCreated.every(
      (c) =>
        typeof c.contractId === 'string' &&
        Boolean(c.contractId.trim()) &&
        c.subjectId === s.resourceId &&
        c.subjectType === subject &&
        String(c.licenseeId) === String(before?.nodeId) &&
        c.licenseeIdentityType === 2 &&
        c.policyId === s.sourcePolicy?.policyId &&
        c.status === 0 &&
        c.authStatus === 1,
    ) &&
    pureFreePolicy(s.sourcePolicy?.policyText) &&
    s.created?.reused === false &&
    s.created?.paymentPerformed === false &&
    s.created.nodeId === before?.nodeId &&
    s.created.resourceId === s.resourceId &&
    s.created.version === '1.0.0' &&
    s.initial?.presentableId === s.created.exhibitId &&
    s.initial.nodeId === before.nodeId &&
    s.initial.resourceInfo?.resourceId === s.resourceId &&
    s.initial.version === s.created.version;
  checks.idempotent =
    s.reused?.exhibitId === s.created?.exhibitId &&
    s.reused?.reused === true &&
    equal(contractFacts(s.contractsCreated), contractFacts(s.contractsReused)) &&
    equal(contractFacts(s.contractsCreated), contractFacts(s.contractsFinal));
  checks['consumer-policy-shelf'] =
    s.consumerPolicy?.status === 1 &&
    pureFreePolicy(s.consumerPolicy?.policyText) &&
    s.online?.onlineStatus === 1 &&
    s.offline?.onlineStatus === 0 &&
    s.final?.onlineStatus === 0 &&
    s.policyOff?.policies?.find((p) => p.policyId === s.consumerPolicy.policyId)?.status === 0 &&
    s.policyOn?.policies?.find((p) => p.policyId === s.consumerPolicy.policyId)?.status === 1 &&
    o.actions.some((a) => a.label === `${kind}-last-policy` && a.expectedError === 'EXHIBIT_LAST_POLICY');
  if (kind === 'image')
    checks['version-auto'] =
      requiredActions(o, [
        'image-version-set',
        'image-version-return',
        'image-auto-off',
        'image-auto-on',
        'image-auto-final-off',
        'image-final-fixed-version',
      ]) &&
      s.versionSet?.version === '1.2.0' &&
      s.versionRead?.version === '1.2.0' &&
      s.versionSet.autoUpdateStatus === s.initial?.autoUpdateStatus &&
      s.autoOff?.autoUpdateStatus === 0 &&
      s.autoOn?.autoUpdateStatus === 1 &&
      s.final?.autoUpdateStatus === 0 &&
      s.final.version === '1.0.0' &&
      [
        'presentableId',
        'nodeId',
        'presentableName',
        'presentableTitle',
        'tags',
        'coverImages',
        'presentableIntro',
        'rewriteProperty',
      ].every((key) => equal(s.final[key], s.initial?.[key]));
  else
    checks['unsupported-version'] = ['collection-version-rejected', 'collection-auto-rejected'].every((label) =>
      (o.actions ?? []).some((a) => a.label === label && a.expectedError === 'EXHIBIT_VERSION_UNSUPPORTED'),
    );
  checks['source-restored'] =
    s.restored?.status === 4 &&
    [
      'resourceId',
      'resourceName',
      'resourceTitle',
      'resourceTypeCode',
      'subjectType',
      'latestVersion',
      'intro',
      'tags',
      'coverImages',
      'baseUpcastResources',
    ].every((key) => equal(s.restored?.[key], s.baseline?.[key])) &&
    s.baseline?.policies?.every((p) =>
      s.restored?.policies?.some(
        (next) =>
          next.policyId === p.policyId &&
          next.policyName === p.policyName &&
          next.status === p.status &&
          next.policyText === p.policyText,
      ),
    );
  return lifecycleResult(leaf, o, checks);
}

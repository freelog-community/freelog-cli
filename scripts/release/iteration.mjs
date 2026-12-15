/** Frozen iteration plan and candidate evidence consistency; not operator authentication. */
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { acceptanceCatalog } from '../../test/acceptance/catalog.mjs';
import { consoleRoundtripCases } from '../../test/acceptance/console-roundtrip-evidence.mjs';
import { projectConsoleBrowserCapture } from '../../test/acceptance/console-browser-capture.mjs';
import { validateScopedConsolePage } from '../../test/acceptance/scoped-console-page.mjs';
import { scopedReleaseCase } from '../../test/acceptance/scoped-release-case.mjs';
import { sameSourceRevision, validSourceRevision } from './source-revision.mjs';
import { releaseVersion } from './version.mjs';

const semver = createRequire(new URL('../../packages/cli/package.json', import.meta.url))('semver');
export const ITERATION_PLAN_PATH = 'packages/cli/engineering/工作记录/迭代/发布计划.json';
const AGE = 86_400_000,
  MAX_BYTES = 2_000_000;
// Acceptance aggregates the observations of every selected case, including installed recovery matrices.
const MAX_ACCEPTANCE_BYTES = 32 * 1024 * 1024;
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value) => typeof value === 'string' && value.trim().length > 0 && value.length <= 4000;
// eslint-disable-next-line no-control-regex -- Deliberately recognize or reject ANSI/control characters in terminal data.
const id = (value) => text(value) && value.length <= 200 && !/[\s\u0000-\u001f]/u.test(value);
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const check = (condition, code) => {
  if (!condition) throw new Error(`ITERATION_${code}`);
};
function shape(value, keys, code) {
  check(
    object(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key)),
    code,
  );
}
function array(value, code, nonempty = false) {
  check(Array.isArray(value) && value.length <= 2000 && (!nonempty || value.length > 0), code);
}
function unique(values, code) {
  array(values, code);
  check(new Set(values).size === values.length, code);
}
function sameSet(actual, expected, code) {
  unique(actual, code);
  check(actual.length === expected.length && actual.every((value) => expected.includes(value)), code);
}
function time(value, code) {
  const date = Date.parse(value);
  check(text(value) && Number.isFinite(date), code);
  return date;
}
function inside(root, file) {
  const relative = path.relative(root, file);
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}
function bytes(file, root, code, limit = MAX_BYTES) {
  check(
    typeof file === 'string' &&
      path.isAbsolute(file) &&
      file === path.resolve(file) &&
      inside(root, file) &&
      existsSync(file) &&
      lstatSync(file).isFile() &&
      !lstatSync(file).isSymbolicLink() &&
      realpathSync(file) === file &&
      lstatSync(file).size <= limit,
    code,
  );
  return readFileSync(file);
}
function json(file, root, code, limit) {
  const data = bytes(file, root, code, limit);
  let value;
  try {
    value = JSON.parse(data.toString('utf8'));
  } catch {
    check(false, code);
  }
  return { bytes: data, value };
}
function reference(ref, root, code, limit = MAX_BYTES) {
  shape(ref, ['path', 'sha256'], code);
  check(/^[a-f0-9]{64}$/u.test(ref.sha256 ?? ''), code);
  const data = bytes(ref.path, root, code, limit);
  check(hash(data) === ref.sha256, code);
  return data;
}
function url(value, code, allowSearch = false) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    check(false, code);
  }
  check(
    text(value) &&
      parsed.protocol === 'https:' &&
      !parsed.username &&
      !parsed.password &&
      (allowSearch || !parsed.search) &&
      !parsed.hash,
    code,
  );
  return parsed;
}
function sourceRef(file, root) {
  check(
    text(file) &&
      /^(?:docs\/|packages\/(?:cli\/engineering|auth-cli\/docs)\/)/u.test(file) &&
      file.endsWith('.md') &&
      !file.includes('\\') &&
      !file.split('/').some((part) => ['.', '..', ''].includes(part)),
    'DESIGN_REF',
  );
  bytes(path.resolve(root, file), root, 'DESIGN_REF');
}
const roundtripBrowserIds = consoleRoundtripCases.map((item) => item.id);
const browserIds = [...roundtripBrowserIds, scopedReleaseCase.id];
const caseIds = acceptanceCatalog.filter((item) => item.kind !== 'legacy-suite').map((item) => item.id);
const kinds = ['implementation', 'verification', 'browser', 'deployment', 'review', 'release-notes'];
const observedConsole = 'observed-console';
function planCheck(plan, candidate, root) {
  const hasPromotion = object(plan) && Object.hasOwn(plan, 'promotion');
  shape(
    plan,
    [
      'schemaVersion',
      'id',
      'acceptanceScope',
      'packageName',
      'baseVersion',
      'targetVersion',
      'bump',
      'confirmation',
      'changes',
      'browser',
      'dependencies',
      'tasks',
      'notesFile',
      ...(hasPromotion ? ['promotion'] : []),
    ],
    'PLAN_SHAPE',
  );
  check(['full', 'iteration'].includes(plan.acceptanceScope), 'ACCEPTANCE_SCOPE');
  const scoped = plan.acceptanceScope === 'iteration';
  check(
    plan.schemaVersion === 1 &&
      id(plan.id) &&
      plan.packageName === candidate.packageName &&
      plan.packageName === '@freelog/cli',
    'PLAN_ID',
  );
  const base = releaseVersion(plan.baseVersion);
  const targetRelease = releaseVersion(plan.targetVersion);
  check(
    base?.npmTag === 'latest' &&
      targetRelease &&
      ['patch', 'minor', 'major'].includes(plan.bump) &&
      semver.inc(plan.baseVersion, plan.bump) === targetRelease.core &&
      plan.targetVersion === candidate.version,
    'VERSION',
  );
  if (hasPromotion) {
    shape(plan.promotion, ['rcVersion', 'rcCommit'], 'PROMOTION');
    const rc = releaseVersion(plan.promotion.rcVersion);
    check(
      scoped &&
        targetRelease.npmTag === 'latest' &&
        rc?.npmTag === 'next' &&
        rc.core === plan.targetVersion &&
        typeof plan.promotion.rcCommit === 'string' &&
        /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(plan.promotion.rcCommit),
      'PROMOTION',
    );
  }
  shape(plan.confirmation, ['by', 'at', 'reference'], 'CONFIRMATION');
  check(
    text(plan.confirmation.by) &&
      text(plan.confirmation.reference) &&
      time(plan.confirmation.at, 'CONFIRMATION') <= time(candidate.createdAt, 'CANDIDATE_TIME'),
    'CONFIRMATION',
  );
  array(plan.changes, 'CHANGES', true);
  unique(
    plan.changes.map((change) => change?.id),
    'CHANGES',
  );
  let requiredBump = 0;
  for (const change of plan.changes) {
    shape(change, ['id', 'kind', 'summary', 'designRefs', 'affected', 'unaffected'], 'CHANGE_SHAPE');
    check(
      id(change.id) && ['breaking', 'feature', 'fix', 'internal'].includes(change.kind) && text(change.summary),
      'CHANGE',
    );
    for (const key of ['designRefs', 'affected', 'unaffected']) {
      array(change[key], 'CHANGE', true);
      unique(change[key], 'CHANGE');
      check(change[key].every(text), 'CHANGE');
    }
    for (const file of change.designRefs) sourceRef(file, root);
    requiredBump = Math.max(
      requiredBump,
      change.kind === 'breaking'
        ? semver.major(plan.baseVersion) === 0
          ? 2
          : 3
        : change.kind === 'feature'
          ? 2
          : change.kind === 'fix'
            ? 1
            : 0,
    );
  }
  check({ patch: 1, minor: 2, major: 3 }[plan.bump] >= requiredBump, 'VERSION_UNDERSTATED');
  shape(plan.browser, ['scope', 'reason', 'caseIds'], 'BROWSER_PLAN');
  unique(plan.browser.caseIds, 'BROWSER_PLAN');
  check(
    ['none', 'affected', 'full'].includes(plan.browser.scope) &&
      text(plan.browser.reason) &&
      plan.browser.caseIds.every((value) => (scoped ? browserIds : roundtripBrowserIds).includes(value)),
    'BROWSER_PLAN',
  );
  if (plan.browser.scope === 'none')
    check(
      plan.browser.caseIds.length === 0 && (scoped || plan.changes.every((change) => change.kind === 'internal')),
      'BROWSER_EXEMPTION',
    );
  else if (plan.browser.scope === 'full') sameSet(plan.browser.caseIds, roundtripBrowserIds, 'BROWSER_FULL');
  else check(plan.browser.caseIds.length > 0, 'BROWSER_PLAN');
  array(plan.dependencies, 'DEPENDENCIES');
  unique(
    plan.dependencies.map((dep) => dep?.id),
    'DEPENDENCIES',
  );
  for (const dep of plan.dependencies) {
    const keys = ['id', 'component', 'environment', 'url', 'requirement'];
    const hasEvidenceMode = object(dep) && Object.hasOwn(dep, 'evidenceMode');
    shape(dep, hasEvidenceMode ? [...keys, 'evidenceMode'] : keys, 'DEPENDENCY');
    check(
      id(dep.id) &&
        ['console', 'backend', 'runtime'].includes(dep.component) &&
        dep.environment === 'dev' &&
        text(dep.requirement) &&
        (!hasEvidenceMode ||
          (dep.evidenceMode === observedConsole && dep.component === 'console' && plan.browser.caseIds.length > 0)),
      'DEPENDENCY',
    );
    url(dep.url, 'DEPENDENCY_URL');
  }
  array(plan.tasks, 'TASKS', true);
  unique(
    plan.tasks.map((task) => task?.id),
    'TASKS',
  );
  for (const task of plan.tasks) {
    shape(task, ['id', 'title', 'required', 'kind', 'caseIds'], 'TASK_PLAN');
    unique(task.caseIds, 'TASK_CASES');
    check(
      id(task.id) &&
        text(task.title) &&
        typeof task.required === 'boolean' &&
        kinds.includes(task.kind) &&
        task.caseIds.every((value) => caseIds.includes(value)),
      'TASK_PLAN',
    );
    if (['verification', 'browser'].includes(task.kind))
      check(
        task.caseIds.length > 0 ||
          (scoped && task.kind === 'verification' && plan.changes.every((change) => change.kind === 'internal')),
        'TASK_CASES',
      );
    else check(task.caseIds.length === 0, 'TASK_CASES');
    if (task.kind === 'browser' || scoped)
      check(
        task.caseIds.every((value) =>
          task.kind === 'browser' ? plan.browser.caseIds.includes(value) : !browserIds.includes(value),
        ),
        'TASK_CASES',
      );
  }
  for (const kind of ['implementation', 'verification', 'review', 'release-notes'])
    check(
      plan.tasks.some((task) => task.kind === kind && task.required),
      'REQUIRED_TASKS',
    );
  if (plan.browser.scope !== 'none') {
    check(
      plan.dependencies.some((dep) => dep.component === 'console') &&
        plan.tasks.some((task) => task.kind === 'deployment' && task.required),
      'BROWSER_DEPENDENCY',
    );
    sameSet(
      [
        ...new Set(
          plan.tasks.filter((task) => task.kind === 'browser' && task.required).flatMap((task) => task.caseIds),
        ),
      ],
      plan.browser.caseIds,
      'BROWSER_TASKS',
    );
  }
  check(plan.notesFile === 'packages/cli/CHANGELOG.md', 'NOTES_PATH');
  const notes = bytes(path.join(root, plan.notesFile), root, 'NOTES_MISSING').toString('utf8').replaceAll('\r\n', '\n');
  const headings = [...notes.matchAll(/^## (.+)$/gmu)];
  const target = headings.filter((item) => item[1].trim() === plan.targetVersion);
  check(target.length === 1, 'NOTES_VERSION');
  const start = target[0].index + target[0][0].length;
  const next = headings.find((item) => item.index > target[0].index)?.index ?? notes.length;
  const section = notes.slice(start, next);
  check(
    plan.changes.every((change) => section.includes(change.summary)),
    'NOTES_CHANGE',
  );
}
/** The runner and release gate independently load the plan from candidate-bound source. */
export function readIterationPlan(candidate, repoRoot) {
  const source = json(path.join(repoRoot, ITERATION_PLAN_PATH), repoRoot, 'PLAN_MISSING');
  planCheck(source.value, candidate, repoRoot);
  return { plan: source.value, planSha256: hash(source.bytes) };
}

function observedConsoleTime(sample, origin) {
  shape(sample, ['observedAt', 'buildUrl', 'sha256'], 'DEPLOYMENT_RAW');
  const build = url(sample.buildUrl, 'DEPLOYMENT_BUILD_URL');
  check(
    build.origin === origin &&
      build.href === sample.buildUrl &&
      !/[?#]/u.test(sample.buildUrl) &&
      /^(?:\/[A-Za-z0-9._~-]+)*\/[A-Za-z0-9._~-]+\.js$/u.test(build.pathname),
    'DEPLOYMENT_BUILD_URL',
  );
  check(typeof sample.sha256 === 'string' && /^[a-f0-9]{64}$/u.test(sample.sha256), 'DEPLOYMENT_BUILD');
  return time(sample.observedAt, 'DEPLOYMENT_TIME');
}

/** The plan chooses what can witness readiness. An observed build does not attest a source revision. */
function deploymentWindow(raw, expected, created, recorded) {
  const observed = expected.evidenceMode === observedConsole;
  shape(
    raw,
    [
      'schemaVersion',
      'id',
      'component',
      'environment',
      'url',
      'status',
      'operator',
      ...(observed
        ? ['before', 'after']
        : ['buildId', 'observedBuildId', 'sourceRevision', 'deployedAt', 'readyAt', 'recheckedAt', 'sourceReference']),
    ],
    'DEPLOYMENT_RAW',
  );
  check(
    raw.schemaVersion === (observed ? 2 : 1) &&
      raw.id === expected.id &&
      raw.component === expected.component &&
      raw.environment === expected.environment &&
      raw.url === expected.url &&
      raw.status === 'READY' &&
      text(raw.operator),
    'DEPLOYMENT_READY',
  );
  const origin = url(raw.url, 'DEPENDENCY_URL').origin;
  let ready, rechecked;
  if (observed) {
    ready = observedConsoleTime(raw.before, origin);
    rechecked = observedConsoleTime(raw.after, origin);
    check(raw.before.buildUrl === raw.after.buildUrl && raw.before.sha256 === raw.after.sha256, 'DEPLOYMENT_BUILD');
  } else {
    check(
      text(raw.buildId) &&
        raw.observedBuildId === raw.buildId &&
        /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(raw.sourceRevision ?? '') &&
        text(raw.sourceReference),
      'DEPLOYMENT_READY',
    );
    const deployed = time(raw.deployedAt, 'DEPLOYMENT_TIME');
    ready = time(raw.readyAt, 'DEPLOYMENT_TIME');
    rechecked = time(raw.recheckedAt, 'DEPLOYMENT_TIME');
    check(deployed <= ready, 'DEPLOYMENT_TIME');
  }
  check(ready >= created && ready <= rechecked && rechecked <= recorded, 'DEPLOYMENT_TIME');
  return { component: raw.component, ready, rechecked, origin };
}

function validate(verified, { repoRoot, now = Date.now(), acceptance, delivery, expectedPlanSha256 }) {
  const { candidate, candidateFile } = verified;
  const directory = path.dirname(candidateFile);
  check(
    object(candidate) &&
      candidate.purpose === 'release' &&
      validSourceRevision(candidate.sourceRevision) &&
      candidate.sourceRevision.clean === true &&
      Number.isFinite(now),
    'EXPECTED_BINDING',
  );
  const { plan, planSha256 } = readIterationPlan(candidate, repoRoot);
  check(expectedPlanSha256 === undefined || expectedPlanSha256 === planSha256, 'PLAN_CHANGED');
  const loaded = json(path.join(directory, 'iteration.json'), directory, 'RECEIPT_MISSING'),
    record = loaded.value;
  shape(
    record,
    [
      'schemaVersion',
      'candidateFile',
      'purpose',
      'sourceRevision',
      'sourceFingerprint',
      'tarballSha512',
      'planSha256',
      'acceptanceSha256',
      'deliverySha256',
      'createdAt',
      'tasks',
      'deployments',
      'browserCases',
    ],
    'RECEIPT_SHAPE',
  );
  check(
    record.schemaVersion === 1 &&
      record.candidateFile === candidateFile &&
      record.purpose === candidate.purpose &&
      sameSourceRevision(record.sourceRevision, candidate.sourceRevision) &&
      record.sourceFingerprint === candidate.sourceFingerprint &&
      record.tarballSha512 === candidate.tarballSha512 &&
      record.planSha256 === planSha256,
    'BINDING',
  );
  const created = time(candidate.createdAt, 'CANDIDATE_TIME'),
    recorded = time(record.createdAt, 'TIME');
  check(created <= recorded && recorded <= now && now - created <= AGE, 'TIME');
  for (const [name, expected] of [
    ['acceptance', acceptance],
    ['delivery', delivery],
  ]) {
    const loadedReport = json(
      path.join(directory, `${name}.json`),
      directory,
      'REPORT_MISSING',
      name === 'acceptance' ? MAX_ACCEPTANCE_BYTES : undefined,
    );
    check(
      record[`${name}Sha256`] === hash(loadedReport.bytes) && isDeepStrictEqual(loadedReport.value, expected),
      'REPORT_BINDING',
    );
    const completed = time(loadedReport.value[name === 'acceptance' ? 'finishedAt' : 'createdAt'], 'REPORT_TIME');
    check(completed <= recorded, 'REPORT_TIME');
  }
  check(
    object(acceptance) && Array.isArray(acceptance.cases) && object(delivery) && Array.isArray(delivery.reviews),
    'REPORT_BINDING',
  );
  array(record.deployments, 'DEPLOYMENTS');
  sameSet(
    record.deployments.map((dep) => dep?.dependencyId),
    plan.dependencies.map((dep) => dep.id),
    'DEPLOYMENTS',
  );
  const deployments = new Map();
  for (const item of record.deployments) {
    shape(item, ['dependencyId', 'evidenceRef'], 'DEPLOYMENT_SHAPE');
    const expected = plan.dependencies.find((dep) => dep.id === item.dependencyId);
    let raw;
    try {
      raw = JSON.parse(reference(item.evidenceRef, directory, 'DEPLOYMENT_EVIDENCE').toString('utf8'));
    } catch (error) {
      if (error.message.startsWith('ITERATION_')) throw error;
      check(false, 'DEPLOYMENT_JSON');
    }
    deployments.set(expected.id, deploymentWindow(raw, expected, created, recorded));
  }
  array(record.browserCases, 'BROWSER_CASES');
  sameSet(
    record.browserCases.map((item) => item?.caseId),
    plan.browser.caseIds,
    'BROWSER_CASES',
  );
  check(
    plan.dependencies.every(
      (dep) => dep.evidenceMode !== observedConsole || record.browserCases.some((item) => item.dependencyId === dep.id),
    ),
    'BROWSER_DEPLOYMENT',
  );
  const accepted = (id) => acceptance.cases.filter((item) => item?.id === id);
  for (const item of record.browserCases) {
    shape(item, ['caseId', 'dependencyId'], 'BROWSER_CASE');
    const deployment = deployments.get(item.dependencyId);
    check(deployment?.component === 'console', 'BROWSER_DEPLOYMENT');
    const result = accepted(item.caseId);
    check(result.length === 1 && result[0].status === 'PASS', 'CASE_RESULT');
    const ref = result[0].evidenceRef;
    shape(ref, ['path', 'sha256', 'runId'], 'BROWSER_EVIDENCE');
    check(ref.runId === acceptance.runId, 'BROWSER_EVIDENCE');
    let raw;
    try {
      raw = JSON.parse(
        reference({ path: ref.path, sha256: ref.sha256 }, directory, 'BROWSER_EVIDENCE', 5_000_000).toString('utf8'),
      );
    } catch (error) {
      if (error.message.startsWith('ITERATION_')) throw error;
      check(false, 'BROWSER_JSON');
    }
    check(
      raw.schemaVersion === 1 &&
        raw.caseId === item.caseId &&
        raw.runId === acceptance.runId &&
        object(raw.observations),
      'BROWSER_EVIDENCE',
    );
    array(raw.observations.browser, 'BROWSER_RAW', true);
    const scopedPage = item.caseId === scopedReleaseCase.id;
    for (const entry of raw.observations.browser) {
      let projected;
      try {
        projected = scopedPage
          ? validateScopedConsolePage(entry.request, entry.capture)
          : projectConsoleBrowserCapture(entry.request, entry.capture);
      } catch {
        check(false, 'BROWSER_RAW');
      }
      check(
        entry.request.cliBin === candidate.cliBin &&
          entry.request.binSha256 === candidate.binSha256 &&
          url(projected.actualUrl, 'BROWSER_URL', true).origin === deployment.origin,
        'BROWSER_BINDING',
      );
      const frames = scopedPage ? [projected] : entry.capture.frames;
      array(frames, 'BROWSER_RAW', true);
      for (const frame of frames) {
        const start = time(frame.startedAt, 'BROWSER_TIME'),
          end = time(frame.finishedAt, 'BROWSER_TIME');
        check(
          start <= end &&
            start >= created &&
            end <= recorded &&
            [...deployments.values()].every((dep) => start >= dep.ready && end <= dep.rechecked),
          'BROWSER_AFTER_DEPLOYMENT',
        );
      }
      const capturedAt = time(scopedPage ? projected.finishedAt : projected.observedAt, 'BROWSER_TIME');
      check(
        capturedAt <= recorded && [...deployments.values()].every((dep) => capturedAt <= dep.rechecked),
        'BROWSER_TIME',
      );
    }
  }
  array(record.tasks, 'TASK_RESULTS');
  sameSet(
    record.tasks.map((task) => task?.id),
    plan.tasks.map((task) => task.id),
    'TASK_RESULTS',
  );
  for (const result of record.tasks) {
    shape(result, ['id', 'status', 'evidenceRefs', 'reason'], 'TASK_RESULT');
    const task = plan.tasks.find((task) => task.id === result.id);
    array(result.evidenceRefs, 'TASK_EVIDENCE');
    unique(
      result.evidenceRefs.map((ref) => JSON.stringify([ref?.path, ref?.sha256])),
      'TASK_EVIDENCE',
    );
    if (!task.required && result.status === 'DEFERRED') {
      check(text(result.reason) && result.evidenceRefs.length === 0, 'TASK_DEFERRED');
      continue;
    }
    check(result.status === 'DONE' && (result.reason === null || text(result.reason)), 'TASK_INCOMPLETE');
    for (const ref of result.evidenceRefs) reference(ref, directory, 'TASK_EVIDENCE');
    if (['implementation', 'review', 'release-notes'].includes(task.kind)) {
      check(
        result.evidenceRefs.length > 0 &&
          result.evidenceRefs.every((ref) =>
            delivery.reviews.some((review) => isDeepStrictEqual(ref, review.evidenceRef)),
          ),
        'TASK_REVIEW_EVIDENCE',
      );
    } else if (['verification', 'browser'].includes(task.kind)) {
      check(
        task.caseIds.every((id) => {
          const matches = accepted(id);
          return matches.length === 1 && matches[0].status === 'PASS';
        }),
        'TASK_CASE_RESULT',
      );
    } else check(deployments.size === plan.dependencies.length && deployments.size > 0, 'TASK_DEPLOYMENT');
  }
  return {
    plan,
    report: record,
    validation: {
      valid: true,
      taskCount: plan.tasks.length,
      browserCaseCount: plan.browser.caseIds.length,
      deploymentCount: deployments.size,
      productAcceptanceEvaluated: false,
      deploymentIdentityAuthenticated: false,
    },
  };
}
/** Called only after the applicable acceptance and independent delivery validators pass. */
export function readIterationEvidence(verified, options) {
  try {
    return validate(verified, options);
  } catch (error) {
    if (error instanceof Error && /^ITERATION_[A-Z_]+$/u.test(error.message)) throw error;
    // eslint-disable-next-line preserve-caught-error -- Do not retain raw transport/host errors that may contain credentials; keep the safe error projection.
    throw new Error('ITERATION_INVALID');
  }
}

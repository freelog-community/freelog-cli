import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { acceptanceCatalog, manifestSha256 } from '../acceptance/catalog.mjs';
import { selectIterationAcceptance } from '../acceptance/iteration-scope.mjs';
import { validateCandidateReport } from '../acceptance/protocol.mjs';

const themeForward = 'INTEROP.CLI_TO_CONSOLE.THEME_PUBLISHED';

const scopedLeaf = 'COLLECTION.EDIT.INSTALLED_MATRIX';
const scopedBrowser = 'INTEROP.CLI_TO_CONSOLE.RELEASE_SCOPE';

function plan(caseIds, browserIds = []) {
  return { tasks: [{ required: true, caseIds }], browser: { caseIds: browserIds } };
}

test('legacy status, unavailable dedicated cases and unknown IDs cannot be used to plan scoped proof', () => {
  for (const id of [
    'LEGACY.verify-scenarios',
    'VERSION.UPDATE_MATRIX',
    'UNKNOWN.CASE',
    'VERSION.LIFECYCLE.THEME_DIRECTORY',
  ]) {
    assert.throws(() => selectIterationAcceptance(plan([id])), /ITERATION_CASE_UNAVAILABLE/u);
  }
});

test('removed lifecycle prerequisites block dependent iteration tasks before scheduling', () => {
  for (const id of ['EXHIBIT.LIFECYCLE.IMAGE', 'RESOURCE.MANAGEMENT.THEME_LISTING_SHELF', themeForward]) {
    assert.throws(
      () => selectIterationAcceptance(plan([id], id === themeForward ? [id] : [])),
      /ITERATION_PREREQUISITE_UNAVAILABLE/u,
    );
  }
});

test('an internal-only plan with no required product cases schedules no producers', () => {
  assert.deepEqual(selectIterationAcceptance(plan([])), {
    scope: 'iteration',
    scripts: [],
    caseIds: [],
    browserCaseIds: [],
    needsTty: false,
  });
});

test('the scoped readback schedules after local regressions without the retired roundtrip prerequisite', () => {
  assert.deepEqual(selectIterationAcceptance(plan([scopedBrowser, scopedLeaf], [scopedBrowser])), {
    scope: 'iteration',
    scripts: ['verify-collection-edit.mjs', 'verify-scoped-release.mjs'],
    caseIds: [scopedLeaf, scopedBrowser],
    browserCaseIds: [scopedBrowser],
    needsTty: false,
  });
  assert.throws(() => selectIterationAcceptance(plan([scopedBrowser])), /ITERATION_BROWSER_PLAN/u);
  assert.throws(() => selectIterationAcceptance(plan([scopedLeaf], [scopedBrowser])), /ITERATION_BROWSER_PLAN/u);
});

// Synthetic protocol envelopes only. These fixtures never start the CLI, contact dev or create release approvals.
function reportFixture(t, caseIds) {
  const candidateDir = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-iteration-scope-')));
  t.after(() => rmSync(candidateDir, { recursive: true, force: true }));
  const runId = 'iteration-protocol';
  const evidenceDir = path.join(candidateDir, 'evidence', runId);
  mkdirSync(evidenceDir, { recursive: true });
  const startedAt = '2026-11-19T08:00:00.000Z';
  const finishedAt = '2026-11-19T08:01:00.000Z';
  const planSha256 = 'a'.repeat(64);
  const identity = {
    purpose: 'release',
    sourceRevision: { commit: 'a'.repeat(40), tree: 'b'.repeat(40), clean: true },
    sourceFingerprint: 'synthetic-source',
    tarballSha512: 'synthetic-package',
    cliBin: path.join(candidateDir, 'fake-bin.js'),
  };
  return {
    binding: { ...identity, candidateDir, now: Date.parse(finishedAt), iteration: { planSha256, caseIds } },
    report: {
      ...identity,
      schemaVersion: 2,
      scope: 'iteration',
      environment: 'dev',
      releaseEvidence: true,
      manifestSha256: manifestSha256(),
      runId,
      evidenceDir,
      startedAt,
      finishedAt,
      planSha256,
      cases: acceptanceCatalog.map(({ id }) => ({ id, status: 'NOT_TESTED', assertions: [], reason: 'Unselected' })),
    },
  };
}

test('an iteration report is bound to the independently selected release plan and scope', (t) => {
  const { binding, report } = reportFixture(t, []);
  assert.equal(validateCandidateReport(report, binding).caseCount, 0);
  assert.throws(
    () => validateCandidateReport({ ...report, planSha256: 'b'.repeat(64) }, binding),
    /not bound to the frozen release plan/u,
  );
  assert.throws(
    () => validateCandidateReport({ ...report, scope: 'full' }, binding),
    /Expected iteration acceptance scope/u,
  );
  const { iteration, ...withoutPlan } = binding;
  assert.ok(iteration);
  assert.throws(() => validateCandidateReport(report, withoutPlan), /not bound to the frozen release plan/u);
});

test('every selected case needs PASS and every out-of-scope case remains NOT_TESTED', (t) => {
  const { binding, report } = reportFixture(t, [scopedLeaf]);
  assert.throws(
    () => validateCandidateReport(report, binding),
    /Required acceptance cases are not PASS: COLLECTION\.EDIT\.INSTALLED_MATRIX=NOT_TESTED/u,
  );
  const missing = { ...report, cases: report.cases.filter((item) => item.id !== scopedLeaf) };
  assert.throws(() => validateCandidateReport(missing, binding), /Missing acceptance cases: COLLECTION\.EDIT/u);
  const altered = report.cases.find((item) => item.id === 'RESOURCE.MANAGEMENT.PNG_LISTING_SHELF');
  altered.status = 'FAIL';
  assert.throws(() => validateCandidateReport(report, binding), /Out-of-scope acceptance case reported as executed/u);
});

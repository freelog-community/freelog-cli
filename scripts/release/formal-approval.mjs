/** Stable promotion checks its own installed package and retains the RC's original evidence identity. */
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { readDeliveryEvidence } from './delivery.mjs';
import { readIterationPlan } from './iteration.mjs';
import { verifyProductionBoundary } from './production-boundary.mjs';
import { verifyRcBusinessEvidence } from './rc-business-evidence.mjs';

const scopeFields = [
  'packageName',
  'baseVersion',
  'bump',
  'acceptanceScope',
  'changes',
  'browser',
  'dependencies',
  'tasks',
];
const releaseFiles = new Set([
  'AGENTS.md',
  'README.md',
  'RELEASE.md',
  'packages/cli/AGENTS.md',
  'packages/cli/CHANGELOG.md',
  'packages/cli/package.json',
]);

function requireFact(condition, message) {
  if (!condition) throw new Error(message);
}

function git(repoRoot, args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^git_/iu.test(name)));
  env.GIT_NO_REPLACE_OBJECTS = '1';
  return execFileSync('git', args, { cwd: repoRoot, env, encoding: 'utf8', timeout: 20_000, windowsHide: true });
}

function releaseOnly(file) {
  return (
    releaseFiles.has(file) ||
    /^\.changeset\/[^/]+\.md$/u.test(file) ||
    /^packages\/cli\/engineering\/(?:工作记录|研发规范)\//u.test(file) ||
    /^(?:packages\/cli\/tests|scripts\/release|test\/quality)\//u.test(file)
  );
}

function readPromotion(verified) {
  const { candidate, candidateFile } = verified;
  const file = path.join(path.dirname(candidateFile), 'promotion.json');
  let info;
  try {
    info = lstatSync(file);
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Formal candidate requires a bound promotion.json', { cause: error });
    throw error;
  }
  requireFact(info.isFile() && info.size <= 8_192 && realpathSync(file) === file, 'Invalid formal promotion record');
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  requireFact(
    raw?.schemaVersion === 1 &&
      Object.keys(raw).length === 5 &&
      raw.candidateFile === candidateFile &&
      raw.tarballSha512 === candidate.tarballSha512 &&
      raw.commit === candidate.sourceRevision.commit &&
      typeof raw.rcCandidateFile === 'string' &&
      path.isAbsolute(raw.rcCandidateFile) &&
      raw.rcCandidateFile !== candidateFile,
    'Formal promotion record belongs to a different candidate or does not reference an RC',
  );
  return raw.rcCandidateFile;
}

function installedManifest(candidate) {
  return JSON.parse(readFileSync(path.resolve(path.dirname(candidate.cliBin), '../../package.json'), 'utf8'));
}

/** Changes to release tooling and notes can accompany promotion. Product code, runtime metadata and lock stay fixed. */
export function assertSameBusinessSource({ repoRoot, candidate, rc, rcManifest, plan, rcPlan }) {
  const rcCommit = rc.sourceRevision.commit;
  const commit = candidate.sourceRevision.commit;
  requireFact(
    [rcCommit, commit].every((value) => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(value ?? '')),
    'Formal promotion requires real source revisions',
  );
  git(repoRoot, ['merge-base', '--is-ancestor', rcCommit, commit]);
  const touched = git(repoRoot, ['diff', '--name-only', '--no-renames', '-z', rcCommit, commit, '--'])
    .split('\0')
    .filter(Boolean);
  requireFact(touched.every(releaseOnly), 'Formal candidate includes changes outside the accepted RC release scope');
  requireFact(
    scopeFields.every((key) => isDeepStrictEqual(plan[key], rcPlan[key])),
    'Formal scope differs from RC acceptance',
  );
  requireFact(candidate.binSha256 === rc.binSha256, 'Formal CLI runtime differs from the accepted RC bin');
  const { version: stableVersion, ...stableManifest } = installedManifest(candidate);
  const { version: rcVersion, ...expectedManifest } = rcManifest;
  requireFact(
    stableVersion === candidate.version &&
      rcVersion === rc.version &&
      isDeepStrictEqual(stableManifest, expectedManifest),
    'Formal installed package metadata differs from RC outside the version field',
  );
}

export async function checkFormalApproval(verified, { repoRoot, now, readRegistry, recheck }) {
  const { candidate } = verified;
  const { plan, planSha256 } = readIterationPlan(candidate, repoRoot);
  requireFact(plan.promotion, 'Formal release requires a published RC in the frozen iteration plan');
  const rcCandidateFile = readPromotion(verified);
  readDeliveryEvidence(verified, { repoRoot, now });
  const { rcVersion, rcCommit } = plan.promotion;
  const registry = readRegistry(rcVersion);
  const publishedAt = registry?.time?.[rcVersion];
  const integrity = registry?.['dist.integrity'];
  requireFact(
    typeof publishedAt === 'string' &&
      Number.isFinite(Date.parse(publishedAt)) &&
      Date.parse(publishedAt) <= Date.parse(candidate.createdAt) &&
      typeof integrity === 'string',
    'Formal release requires exact RC registry integrity and publication time',
  );
  const rc = await verifyRcBusinessEvidence({ repoRoot, rcCandidateFile, rcVersion, rcCommit, publishedAt, integrity });
  assertSameBusinessSource({ repoRoot, candidate, rc: rc.candidate, rcManifest: rc.manifest, plan, rcPlan: rc.plan });
  const boundary = await verifyProductionBoundary(candidate);
  requireFact(
    Number.isInteger(boundary.caseCount) && boundary.caseCount > 0,
    'Formal installed production checks are incomplete',
  );
  const current = recheck();
  requireFact(readPromotion(current) === rcCandidateFile, 'Formal RC evidence changed during verification');
  const delivery = readDeliveryEvidence(current, { repoRoot, now: Math.max(now, Date.now()) });
  return {
    ...current,
    delivery,
    iteration: { plan, planSha256 },
    formal: { rcVersion, rcCommit, publishedAt, integrity, rcCaseCount: rc.caseCount, boundary },
    validation: { valid: true, caseCount: rc.caseCount + boundary.caseCount },
    npmTag: 'latest',
  };
}

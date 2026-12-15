/** Synthetic records only: these helpers never constitute real iteration approval. */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const iterationFixtureCaseId = 'COMMAND.PARAMETER_CONTRACT';
export const iterationPlanPath = 'packages/cli/engineering/工作记录/迭代/发布计划.json';
export const iterationHash = (bytes) => createHash('sha256').update(bytes).digest('hex');
export function iterationWrite(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}
export function seedIterationPlan(
  root,
  { version = '0.5.8', baseVersion = '0.5.7', caseId = iterationFixtureCaseId, now = Date.now() } = {},
) {
  const plan = {
    schemaVersion: 1,
    id: 'SYNTHETIC-ITERATION',
    acceptanceScope: 'full',
    packageName: '@freelog/cli',
    baseVersion,
    targetVersion: version,
    bump: 'patch',
    confirmation: {
      by: '/fixture/user',
      at: new Date(now - 60_000).toISOString(),
      reference: 'Synthetic fixture only; no human approval occurred.',
    },
    changes: [
      {
        id: 'CHANGE',
        kind: 'internal',
        summary: 'Synthetic internal change.',
        designRefs: ['packages/cli/engineering/产品设计/synthetic-design.md'],
        affected: ['synthetic tool'],
        unaffected: ['online business data'],
      },
    ],
    browser: { scope: 'none', reason: 'Synthetic isolated internal-change fixture only.', caseIds: [] },
    dependencies: [],
    tasks: [
      { id: 'IMPLEMENT', title: 'Synthetic implementation', required: true, kind: 'implementation', caseIds: [] },
      { id: 'VERIFY', title: 'Synthetic verification', required: true, kind: 'verification', caseIds: [caseId] },
      { id: 'REVIEW', title: 'Synthetic review', required: true, kind: 'review', caseIds: [] },
      { id: 'NOTES', title: 'Synthetic notes', required: true, kind: 'release-notes', caseIds: [] },
    ],
    notesFile: 'packages/cli/CHANGELOG.md',
  };
  iterationWrite(path.join(root, iterationPlanPath), plan);
  mkdirSync(path.join(root, 'packages/cli/engineering/产品设计'), { recursive: true });
  writeFileSync(path.join(root, 'packages/cli/engineering/产品设计/synthetic-design.md'), '# Synthetic design\n');
  mkdirSync(path.join(root, 'packages/cli'), { recursive: true });
  writeFileSync(path.join(root, plan.notesFile), `# Changes\n\n## ${version}\n\n- ${plan.changes[0].summary}\n`);
  return plan;
}
export function writeIterationFixture(prepared, root, { acceptance, delivery, now = Date.now() } = {}) {
  const directory = path.dirname(prepared.candidateFile);
  const planBytes = readFileSync(path.join(root, iterationPlanPath)),
    plan = JSON.parse(planBytes);
  // Preserve conditional parsing/error behavior even though only file bytes are referenced below.
  if (acceptance == null) JSON.parse(readFileSync(path.join(directory, 'acceptance.json'), 'utf8'));
  delivery ??= JSON.parse(readFileSync(path.join(directory, 'delivery.json'), 'utf8'));
  const report = {
    schemaVersion: 1,
    candidateFile: prepared.candidateFile,
    purpose: prepared.candidate.purpose,
    sourceRevision: prepared.candidate.sourceRevision,
    sourceFingerprint: prepared.candidate.sourceFingerprint,
    tarballSha512: prepared.candidate.tarballSha512,
    planSha256: iterationHash(planBytes),
    acceptanceSha256: iterationHash(readFileSync(path.join(directory, 'acceptance.json'))),
    deliverySha256: iterationHash(readFileSync(path.join(directory, 'delivery.json'))),
    createdAt: new Date(now).toISOString(),
    tasks: plan.tasks.map((task) => ({
      id: task.id,
      status: 'DONE',
      evidenceRefs: ['implementation', 'review', 'release-notes'].includes(task.kind)
        ? delivery.reviews.map((review) => structuredClone(review.evidenceRef))
        : [],
      reason: null,
    })),
    deployments: [],
    browserCases: [],
  };
  iterationWrite(path.join(directory, 'iteration.json'), report);
  return report;
}

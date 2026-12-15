/** Synthetic oracle controls only; these observations never establish installed execution. */
import path from 'node:path';
import { expectedCliError, expectedCliExit } from '../../acceptance/cli-failure-expectations.mjs';
import {
  formManifest,
  formSpec,
  formInitialEntries,
  formStageCommands,
  formFixture,
  formExpectedRequestStages,
  formExpectedStdout,
  initialFormDraft,
  expectedWorkingForm,
  publishedForm,
  publishedAuth,
  formHash,
  formDraftPath,
} from '../../acceptance/collection-form-evidence.mjs';
const copy = (value) => structuredClone(value),
  bytes = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`).toString('base64');
export function syntheticCollectionForm(root = process.cwd()) {
  const startedAt = new Date(Date.now() - 3000).toISOString(),
    finishedAt = new Date(Date.now() - 2000).toISOString();
  const observed = {
    runId: 'synthetic-form-oracle-only',
    evidenceDir: root,
    cliBin: path.join(root, 'node_modules/@freelog/cli/dist/bin/index.js'),
    packageName: '@freelog/cli',
    version: '0.5.9',
    binSha256: 'a'.repeat(64),
    platform: process.platform,
    nodeVersion: process.version,
    startedAt,
    finishedAt,
    scenarios: [],
    apparatusErrors: [],
  };
  for (const item of formManifest) {
    const spec = formSpec(item.name),
      requests = formExpectedRequestStages(item.name).flat(),
      commands = formStageCommands(item.name);
    const scene = {
      name: item.name,
      cwd: path.join(root, `freelog-collection-recovery-work-synthetic-${item.id.replace('.', '-')}`),
      controls: path.join(root, `freelog-collection-recovery-controls-synthetic-${item.id.replace('.', '-')}`),
      candidate: { runId: observed.runId, cliBin: observed.cliBin, binSha256: observed.binSha256 },
      before: formInitialEntries(item.name),
      after: formInitialEntries(item.name),
      homeBefore: [],
      homeAfter: [],
      remoteBefore: formFixture(item.name),
      remoteAfter: formFixture(item.name),
      requests,
      stages: [],
      apparatusErrors: [],
    };
    for (const command of commands) {
      const own =
        command.kind === 'show' ? requests.slice(-1) : commands.length === 2 ? requests.slice(0, -1) : requests;
      const trace = [
        { event: 'keyring-replaced' },
        { event: 'ready', guard: 'collection-form-local-v1', terminal: { stdin: false, stdout: false, stderr: false } },
        ...own.map(({ method, path }) => ({ event: 'request', method, path })),
        { event: 'finished' },
      ];
      scene.stages.push({
        ...command,
        childPid: 1234,
        startedAt: command.kind === 'show' ? finishedAt : startedAt,
        finishedAt: commands.length === 2 && command.kind === 'main' ? startedAt : finishedAt,
        trace: trace.map((row) => JSON.stringify({ schemaVersion: 1, ...row })).join('\n') + '\n',
        result: {
          status: spec.expected.status === 0 ? 0 : expectedCliExit(spec.expected.code),
          signal: null,
          error: null,
          timedOut: false,
          stderr: '',
          stdout:
            spec.expected.status === 0
              ? formExpectedStdout(item.name, command.kind)
              : `${JSON.stringify(expectedCliError(spec.expected.code, 'fixed controlled rejection'))}\n`,
        },
      });
    }
    if (spec.expected.status === 0) {
      const draft = initialFormDraft();
      draft.form = expectedWorkingForm(item.name);
      draft.updatedAt = startedAt;
      if (spec.operation === 'pull-show') {
        draft.baseline = publishedForm(item.name);
        draft.publishedBaselineFingerprint = formHash(JSON.stringify(draft.baseline));
        draft.authExcludedItems = publishedAuth(item.name);
        draft.authState = 'known-empty';
        draft.createdAt = startedAt;
        scene.after.push({ path: 'export.form.json', kind: 'file', bytes: bytes(draft.form) });
      }
      scene.after.find((row) => row.path === formDraftPath).bytes = bytes(draft);
      scene.after.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    }
    observed.scenarios.push(scene);
  }
  return copy(observed);
}

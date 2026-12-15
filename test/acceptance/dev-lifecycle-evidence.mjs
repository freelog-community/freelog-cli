/** Common binding checks only; business predicates remain in each slice's evaluator. */
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { expectedCliError, expectedCliExit } from './cli-failure-expectations.mjs';
const contained = (root, target) => {
  if (typeof root !== 'string' || typeof target !== 'string') return false;
  const relative = path.relative(root, target);
  return relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};
const within = (o, item) =>
  Number.isFinite(Date.parse(item?.startedAt)) &&
  Number.isFinite(Date.parse(item?.finishedAt)) &&
  Date.parse(item.startedAt) >= Date.parse(o.startedAt) &&
  Date.parse(item.finishedAt) >= Date.parse(item.startedAt) &&
  Date.parse(item.finishedAt) <= Date.parse(o.finishedAt);
export function lifecycleBinding(o) {
  const dates = [o?.startedAt, o?.finishedAt, o?.deadlineAt].map(Date.parse),
    actions = o?.actions ?? [];
  return {
    'run-binding':
      o?.schemaVersion === 1 &&
      /^[A-Za-z0-9-]{1,80}$/u.test(o.runId ?? '') &&
      /^[a-f0-9]{128}$/u.test(o.tarballSha512 ?? '') &&
      /^[a-f0-9]{64}$/u.test(o.binSha256 ?? '') &&
      path.isAbsolute(o.cliBin ?? '') &&
      Number.isSafeInteger(o.owner?.userId) &&
      o.owner.userId > 0 &&
      o.owner.username?.startsWith('freelog') &&
      dates.every(Number.isFinite) &&
      dates[0] <= dates[1] &&
      dates[1] <= dates[2] &&
      dates[2] - dates[0] <= 1_200_000 &&
      sdkMatches(o, 'primary-owner', '/v2/users/current', o.owner),
    commands:
      actions.length > 0 &&
      actions.length <= 320 &&
      new Set(actions.map((a) => a.label)).size === actions.length &&
      actions.every(
        (a) =>
          within(o, a) &&
          contained(o.root, a.cwd) &&
          a.state === 'COMPLETED' &&
          a.result?.status === (a.expectedError ? expectedCliExit(a.expectedError) : 0) &&
          a.result.signal === null &&
          a.result.error === null &&
          a.result.timedOut === false &&
          a.argv.includes('--json') &&
          a.argv[a.argv.indexOf('--cwd') + 1] === a.cwd &&
          a.argv[a.argv.indexOf('--env') + 1] === 'dev' &&
          (!a.expectedError ||
            (() => {
              try {
                const output = JSON.parse(a.result.stdout),
                  expected = expectedCliError(a.expectedError, '');
                return (
                  equal(Object.keys(output).sort(), ['category', 'code', 'message', 'outcome']) &&
                  output.code === a.expectedError &&
                  output.category === expected.category &&
                  output.outcome === expected.outcome &&
                  typeof output.message === 'string' &&
                  output.message.length > 0
                );
              } catch {
                return false;
              }
            })()),
      ),
  };
}
export function lifecycleResult(leaf, observations, checks) {
  const assertions = leaf.assertionIds.map((id) => ({
    id,
    expected: true,
    actual: checks[id] === true,
    passed: checks[id] === true,
  }));
  return {
    id: leaf.id,
    status: assertions.every((a) => a.passed) ? 'PASS' : 'FAIL',
    assertions,
    observations,
    ...(assertions.every((a) => a.passed)
      ? {}
      : { reason: 'Lifecycle business predicates did not match; inspect raw observations.' }),
  };
}
export function versionContent(v) {
  return (
    v &&
    Object.fromEntries(
      ['fileSha1', 'systemPropertyDescriptors', 'customPropertyDescriptors', 'dependencies', 'description'].map(
        (key) => [key, v[key] ?? null],
      ),
    )
  );
}
export function requiredActions(o, labels) {
  return labels.every((label) => o?.actions?.some((item) => item.label === label));
}
export function commandMatches(o, label, args, cwd, output, expectedError = null) {
  const a = o?.actions?.find((item) => item.label === label);
  if (
    !a ||
    a.expectedError !== expectedError ||
    !equal(a.argv, [...args, '--env', 'dev', '--json', '--cwd', cwd]) ||
    a.cwd !== cwd
  )
    return false;
  if (output === undefined) return true;
  try {
    return equal(JSON.parse(a.result.stdout), output);
  } catch {
    return a.result.stdout.trim() === output;
  }
}
export function sdkMatches(o, label, url, data, params) {
  const r = o?.reads?.find((item) => item.label === label);
  return (
    r?.request?.method === 'GET' &&
    r.request.url === url &&
    within(o, r) &&
    r.envelope?.ret === 0 &&
    r.envelope.errCode === 0 &&
    equal(r.data, data) &&
    (params === undefined || Object.entries(params).every(([key, value]) => equal(r.request.params?.[key], value)))
  );
}
/** The aggregate validates this against its own candidate/run; no report-supplied validator. */
export function validateDevLifecycleBinding(o, report) {
  if (
    o?.runId !== report.runId ||
    o.evidenceDir !== report.evidenceDir ||
    o.cliBin !== report.cliBin ||
    o.tarballSha512 !== report.tarballSha512 ||
    o.sourceFingerprint !== report.sourceFingerprint ||
    !lstatSync(o.cliBin).isFile() ||
    lstatSync(o.cliBin).isSymbolicLink() ||
    realpathSync(o.cliBin) !== o.cliBin ||
    createHash('sha256').update(readFileSync(o.cliBin)).digest('hex') !== o.binSha256 ||
    Date.parse(o.startedAt) < Date.parse(report.startedAt) ||
    Date.parse(o.finishedAt) > Date.parse(report.finishedAt)
  )
    throw new Error('Lifecycle run/candidate/file/time binding differs.');
}

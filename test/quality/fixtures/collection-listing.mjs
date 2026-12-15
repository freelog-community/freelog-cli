/** Validator controls only. Synthetic observations never serve as installed execution or release evidence. */
import path from 'node:path';
import { expectedCliExit } from '../../acceptance/cli-failure-expectations.mjs';
import {
  listingNames,
  listingSpec,
  listingCommand,
  listingExpectedRequests,
  listingRemoteBefore,
  listingRemoteAfter,
  listingInitialEntries,
  listingExpectedEntries,
  listingExternalEntries,
  listingStdout,
  listingErrorMessage,
  listingWarning,
  listingTtySteps,
  listingAssets,
} from '../../acceptance/collection-listing-evidence.mjs';
export function syntheticMultipart(bytes) {
  const boundary = 'synthetic-validator-boundary';
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    rawBody: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="blob"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      ),
      bytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]).toString('base64'),
  };
}
export function syntheticCollectionListing(root = process.cwd()) {
  const start = new Date(Date.now() - 2000).toISOString(),
    finish = new Date(Date.now() - 1000).toISOString();
  const observed = {
    runId: 'synthetic-validator-only',
    evidenceDir: root,
    cliBin: path.join(root, 'node_modules/@freelog/cli/dist/bin/index.js'),
    packageName: '@freelog/cli',
    version: '0.5.9',
    binSha256: 'a'.repeat(64),
    platform: process.platform,
    nodeVersion: process.version,
    startedAt: start,
    finishedAt: finish,
    apparatusErrors: [],
    scenarios: [],
  };
  for (const name of listingNames) {
    const spec = listingSpec(name),
      controls = path.join(root, `freelog-collection-recovery-controls-synthetic-${name}`),
      stdout = listingStdout(name);
    const stderr = spec.tty
      ? spec.errorCode
        ? listingErrorMessage(name)
        : 'synthetic terminal menus'
      : Object.hasOwn(spec.input, 'cover') && (!spec.errorCode || name === 'gate-late-frozen')
        ? `${listingWarning}\n`
        : '';
    const requests = listingExpectedRequests(name).map((row) => {
      if (row.body !== '@multipart-file@') return { ...row, rawBody: null, contentType: null };
      const key = spec.input.cover === '@owned-external-cover@' ? 'cover.png' : spec.input.cover;
      return { ...row, body: null, ...syntheticMultipart(listingAssets()[key]) };
    });
    const steps = listingTtySteps(name),
      transcript = spec.tty ? `${steps.map((s) => s.expect).join('\n')}\n${stderr}\n${stdout}` : stdout;
    const o = {
      name,
      cwd: path.join(root, `freelog-collection-recovery-work-synthetic-${name}`),
      controls,
      argv: listingCommand(name, controls),
      candidate: { runId: observed.runId, cliBin: observed.cliBin, binSha256: observed.binSha256 },
      startedAt: start,
      finishedAt: finish,
      childPid: 123,
      result: {
        status: spec.errorCode ? expectedCliExit(spec.errorCode) : 0,
        stdout: transcript,
        stderr: spec.tty ? '' : stderr,
        signal: null,
        error: null,
        timedOut: false,
      },
      before: listingInitialEntries(),
      after: listingExpectedEntries(name),
      homeBefore: [],
      homeAfter: [],
      externalBefore: listingExternalEntries(),
      externalAfter: listingExternalEntries(),
      requests,
      remoteBefore: listingRemoteBefore(name),
      remoteAfter: listingRemoteAfter(name),
      apparatusErrors: [],
      ...(spec.tty
        ? {
            tty: {
              status: spec.errorCode ? expectedCliExit(spec.errorCode) : 0,
              signal: null,
              completed: true,
              stdout: transcript,
              stderr: '',
              completedSteps: steps.length,
              matchedPrompts: steps.map((s) => s.expect),
            },
          }
        : {}),
    };
    const trace = [
      { event: 'keyring-replaced' },
      {
        event: 'ready',
        guard: 'collection-listing-local-v1',
        tty: { stdin: !!spec.tty, stdout: !!spec.tty, stderr: !!spec.tty },
      },
      ...requests.map(({ method, path }) => ({ event: 'request', method, path })),
      ...(name === 'cache-write-failure' ? [{ event: 'fault', kind: 'listing-cache-rename' }] : []),
      ...[
        { kind: 'stdout', text: stdout },
        { kind: 'stderr', text: stderr },
      ]
        .filter((row) => row.text)
        .map(({ kind, text }) => ({ event: 'stream', kind, bytes: Buffer.from(text).toString('base64') })),
      { event: 'finished' },
    ];
    o.trace = trace.map((row) => JSON.stringify({ schemaVersion: 1, ...row })).join('\n') + '\n';
    observed.scenarios.push(o);
  }
  return observed;
}

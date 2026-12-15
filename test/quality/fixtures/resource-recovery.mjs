/** Synthetic checker/protocol controls only; never installed execution, delivery or release approval. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  resourceRecoveryExpected,
  resourceRecoveryExternalChanges,
  resourceRecoveryHash,
  resourceRecoveryJson,
  resourceRecoveryScenarios,
} from '../../acceptance/resource-recovery-evidence.mjs';

export function resourceRecoveryObservationFixture(root) {
  const cliBin = path.join(root, 'install/node_modules/@freelog/cli/dist/bin/index.js');
  mkdirSync(path.dirname(cliBin), { recursive: true });
  writeFileSync(cliBin, '// synthetic identity, never executable package approval\n');
  const observed = {
    runId: 'synthetic-resource-recovery',
    evidenceDir: root,
    cliBin,
    binSha256: resourceRecoveryHash(readFileSync(cliBin)),
    packageName: '@freelog/cli',
    version: '0.5.8',
    candidateMode: true,
    ownerPid: 123,
    platform: process.platform,
    nodeVersion: process.version,
    startedAt: '2026-10-25T00:00:00.000Z',
    finishedAt: '2026-10-25T00:00:02.000Z',
    apparatusErrors: [],
    scenarios: [],
  };
  for (const [index, name] of resourceRecoveryScenarios.entries()) {
    const expected = resourceRecoveryExpected(name, observed.ownerPid);
    const scene = {
      name,
      cwd: path.join(root, `work-${index}`),
      controls: path.join(root, `controls-${index}`),
      childPid: 1000 + index,
      argv: expected.argv,
      before: expected.before,
      after: expected.after,
      homeBefore: [],
      homeAfter: [],
      requests: expected.requests,
      errors: [],
      externalChanges: resourceRecoveryExternalChanges(name),
      result: expected.result,
      startedAt: '2026-10-25T00:00:00.100Z',
      finishedAt: '2026-10-25T00:00:01.900Z',
      trace: [
        { schemaVersion: 1, event: 'keyring-replaced' },
        { schemaVersion: 1, event: 'ready', guard: 'resource-recovery-local-v1' },
        ...(expected.requests.length ? [{ schemaVersion: 1, event: 'keyring-get' }] : []),
        ...expected.requests.map(({ method, path: route }) => ({
          schemaVersion: 1,
          event: 'request',
          method,
          path: route,
        })),
        { schemaVersion: 1, event: 'finished' },
      ],
    };
    const file = path.join(root, `${name}.json`),
      bytes = resourceRecoveryJson(scene);
    writeFileSync(file, bytes);
    scene.evidenceRef = { path: file, sha256: resourceRecoveryHash(bytes) };
    observed.scenarios.push(scene);
  }
  return observed;
}

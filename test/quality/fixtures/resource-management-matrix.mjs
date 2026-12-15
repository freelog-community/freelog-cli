/** Synthetic recomputation controls only, never actual installed/dev approval. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  managementExpected,
  managementHash,
  managementJson,
  managementMatrixScenarios,
} from '../../acceptance/resource-management-matrix-evidence.mjs';
export function resourceManagementMatrixObservationFixture(root) {
  const cliBin = path.join(root, 'install/node_modules/@freelog/cli/dist/bin/index.js');
  mkdirSync(path.dirname(cliBin), { recursive: true });
  writeFileSync(cliBin, '// Synthetic identity, never executable package approval.\n');
  const observed = {
    runId: 'synthetic-management-matrix',
    evidenceDir: root,
    cliBin,
    binSha256: managementHash(readFileSync(cliBin)),
    packageName: '@freelog/cli',
    version: '0.5.8',
    candidateMode: true,
    platform: process.platform,
    nodeVersion: process.version,
    startedAt: '2026-10-25T00:00:00.000Z',
    finishedAt: '2026-10-25T00:00:02.000Z',
    apparatusErrors: [],
    scenarios: [],
  };
  for (const [index, name] of managementMatrixScenarios.entries()) {
    const expected = managementExpected(name);
    const scene = {
      name,
      cwd: path.join(root, `work-${index}`),
      controls: path.join(root, `controls-${index}`),
      childPid: 1000 + index,
      ...expected,
      homeBefore: [],
      homeAfter: [],
      errors: [],
      startedAt: '2026-10-25T00:00:00.100Z',
      finishedAt: '2026-10-25T00:00:01.900Z',
      trace: [
        { schemaVersion: 1, event: 'keyring-replaced' },
        { schemaVersion: 1, event: 'ready', guard: 'resource-management-local-v1' },
        ...(name.startsWith('local-') ? [] : [{ schemaVersion: 1, event: 'keyring-get' }]),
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
      bytes = managementJson(scene);
    writeFileSync(file, bytes);
    scene.evidenceRef = { path: file, sha256: managementHash(bytes) };
    observed.scenarios.push(scene);
  }
  return observed;
}

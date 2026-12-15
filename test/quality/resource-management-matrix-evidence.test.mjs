/** Fixed B4 checker controls only; does not run a real resource, account or installed package. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import {
  resourceManagementMatrixCases,
  evaluateResourceManagementMatrix,
  validateResourceManagementMatrixFiles,
  managementMatrixScenarios,
  managementExpected,
  managementRouteAllowed,
  normalizeManagementRequests,
} from '../acceptance/resource-management-matrix-evidence.mjs';
import { resourceManagementMatrixObservationFixture } from './fixtures/resource-management-matrix.mjs';

function fixture(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-management-checker-')));
  t.after(() => {
    assert.equal(path.dirname(root), realpathSync(tmpdir()));
    assert.ok(path.basename(root).startsWith('freelog-management-checker-'));
    rmSync(root, { recursive: true });
  });
  return resourceManagementMatrixObservationFixture(root);
}
test('fixed management descriptor preserves 56 distinct scenes, exact actions and source-bound outcomes', () => {
  assert.equal(managementMatrixScenarios.length, 56);
  assert.equal(new Set(managementMatrixScenarios).size, 56);
  assert.equal(resourceManagementMatrixCases.length, 1);
  assert.equal(resourceManagementMatrixCases[0].assertionIds.length, 57);
  for (const name of managementMatrixScenarios) {
    const expected = managementExpected(name);
    assert.equal(expected.result.signal, null);
    assert.equal(expected.result.error, null);
    assert.equal(expected.result.timedOut, false);
    assert.ok(expected.before.length > 5);
    assert.ok(expected.after.length > 5);
  }
});

test('confirmed writes proceed directly to PUT and successful null resource details are not found', () => {
  for (const name of ['listing-title', 'listing-intro-clear', 'online-write', 'offline-write']) {
    const requests = managementExpected(name).requests;
    const putIndex = requests.findIndex((request) => request.method === 'PUT');
    assert.equal(putIndex, 1, name);
    assert.deepEqual(
      requests.map((request) => request.method),
      ['GET', 'PUT', 'GET'],
      name,
    );
    assert.equal(requests[putIndex + 1].method, 'GET', name);
  }
  for (const name of ['listing-null-top', 'online-null-top']) {
    const expected = managementExpected(name);
    assert.equal(expected.result.status, 4);
    assert.equal(JSON.parse(expected.result.stdout).code, 'RESOURCE_NOT_FOUND');
    assert.deepEqual(
      expected.requests.map((request) => request.method),
      ['GET'],
    );
  }
});

test('S05 local commands have twelve fixed differences with zero SDK and credential reads', (t) => {
  const names = [
    'local-list-broken',
    'local-list-duplicate',
    'local-set-id',
    'local-set-name',
    'local-set-artifact',
    'local-set-file',
    'local-set-theme-directory',
    'local-set-empty',
    'local-set-outside',
    'local-set-occupied',
    'local-set-invalid-sibling',
    'local-set-missing-selector',
  ];
  assert.deepEqual(
    managementMatrixScenarios.filter((name) => name.startsWith('local-')),
    names,
  );
  const observed = fixture(t);
  for (const name of names) {
    const goal = managementExpected(name),
      scene = observed.scenarios.find((value) => value.name === name);
    assert.deepEqual(goal.requests, []);
    assert.deepEqual(goal.remoteBefore, goal.remoteAfter);
    assert.equal(scene.trace.filter((event) => event.event === 'keyring-get').length, 0);
    const tampered = structuredClone(observed),
      changed = tampered.scenarios.find((value) => value.name === name);
    changed.trace.splice(2, 0, { schemaVersion: 1, event: 'keyring-get' });
    assert.equal(evaluateResourceManagementMatrix(tampered).status, 'FAIL');
  }
});

test('four version-set selectors change only the second anchor and preserve all drafts', () => {
  for (const name of ['local-set-id', 'local-set-name', 'local-set-artifact', 'local-set-file']) {
    const { before, after, result } = managementExpected(name);
    assert.equal(result.status, 0);
    assert.equal(result.stdout, 'replacement.bin\n');
    assert.deepEqual(
      before.filter((entry) => entry.path !== '.freelog/2.json'),
      after.filter((entry) => entry.path !== '.freelog/2.json'),
    );
    const original = JSON.parse(Buffer.from(before.find((entry) => entry.path === '.freelog/2.json').bytes, 'base64'));
    const changed = JSON.parse(Buffer.from(after.find((entry) => entry.path === '.freelog/2.json').bytes, 'base64'));
    assert.deepEqual(changed, { ...original, filePath: 'replacement.bin' });
  }
});

test('resource-list broken state remains diagnostic only, including pending record and replayable transaction', () => {
  const goal = managementExpected('local-list-broken');
  assert.deepEqual(goal.before, goal.after);
  assert.equal(goal.result.status, 0);
  assert.ok(goal.result.stdout.includes('[DRAFT_ORPHAN]'));
  assert.ok(goal.result.stdout.includes('[PENDING_OPERATION_INVALID]'));
  assert.ok(goal.before.some((entry) => entry.path === '.freelog/.txn.json'));
  assert.ok(goal.before.some((entry) => entry.path === '.freelog/.pending-operation.json'));
});

test('S05 checker rejects local SDK calls and loss of a nonselected draft', (t) => {
  for (const mutate of [
    (scene) => {
      scene.requests.push({ method: 'GET', path: '/v2/resources/local_resource', body: null });
    },
    (scene) => {
      scene.after = scene.after.filter((entry) => entry.path !== '.freelog/1.version.json');
    },
  ]) {
    const observed = fixture(t),
      scene = observed.scenarios.find((value) => value.name === 'local-set-file');
    assert.ok(scene);
    mutate(scene);
    assert.equal(evaluateResourceManagementMatrix(observed).status, 'FAIL');
  }
});
test('valid synthetic controls traverse complete recomputation and original-file validation', (t) => {
  const observed = fixture(t);
  assert.equal(evaluateResourceManagementMatrix(observed).status, 'PASS');
  assert.doesNotThrow(() => validateResourceManagementMatrixFiles(observed));
});
for (const [label, change] of [
  [
    'wrong installed bin',
    (o) => {
      o.cliBin = path.resolve('wrong-bin.js');
    },
  ],
  [
    'wrong version',
    (o) => {
      o.version = '';
    },
  ],
  [
    'missing candidate mode',
    (o) => {
      o.candidateMode = false;
    },
  ],
  [
    'wrong source names',
    (o) => {
      o.scenarios[0].name = 'renamed';
    },
  ],
  [
    'missing scene',
    (o) => {
      o.scenarios.pop();
    },
  ],
  [
    'duplicated scene',
    (o) => {
      o.scenarios[1] = o.scenarios[0];
    },
  ],
  [
    'wrong command',
    (o) => {
      o.scenarios[0].argv[0] = 'bind';
    },
  ],
  [
    'wrong exit',
    (o) => {
      o.scenarios[0].result.status = 1;
    },
  ],
  [
    'timeout',
    (o) => {
      o.scenarios[0].result.timedOut = true;
    },
  ],
  [
    'signal',
    (o) => {
      o.scenarios[0].result.signal = 'SIGKILL';
    },
  ],
  [
    'wrong stdout',
    (o) => {
      o.scenarios[0].result.stdout = '{}\n';
    },
  ],
  [
    'lost draft',
    (o) => {
      o.scenarios[0].after = o.scenarios[0].after.filter((f) => !f.path.endsWith('version.json'));
    },
  ],
  [
    'sibling identity changed',
    (o) => {
      o.scenarios[0].after.find((f) => f.path === '.freelog/2.json').bytes = 'changed';
    },
  ],
  [
    'wrong remote state',
    (o) => {
      o.scenarios[0].remoteAfter.second_resource.resourceTitle = 'wrong';
    },
  ],
  [
    'extra write',
    (o) => {
      o.scenarios[0].requests.push({ method: 'POST', path: '/v2/resources', body: {} });
    },
  ],
  [
    'omitted GET',
    (o) => {
      o.scenarios[0].requests.shift();
    },
  ],
  [
    'request payload changed',
    (o) => {
      o.scenarios[0].requests.find((request) => request.method === 'PUT').body.status = 1;
    },
  ],
  [
    'model errors',
    (o) => {
      o.scenarios[0].errors.push('unexpected route');
    },
  ],
  [
    'home changed',
    (o) => {
      o.scenarios[0].homeAfter = [{ path: 'auth', bytes: 'fake' }];
    },
  ],
  [
    'network escaped',
    (o) => {
      o.scenarios[0].trace.push({ schemaVersion: 1, event: 'blocked' });
    },
  ],
  [
    'missing native seam',
    (o) => {
      o.scenarios[0].trace = o.scenarios[0].trace.filter((e) => e.event !== 'keyring-replaced');
    },
  ],
  [
    'missing guard tail',
    (o) => {
      o.scenarios[0].trace.pop();
    },
  ],
  [
    'stale time',
    (o) => {
      o.scenarios[0].startedAt = '2026-10-24T00:00:00.000Z';
    },
  ],
  [
    'apparatus error',
    (o) => {
      o.apparatusErrors.push('failed');
    },
  ],
])
  test(`management source checker rejects ${label}`, (t) => {
    const observed = fixture(t);
    change(observed);
    assert.equal(evaluateResourceManagementMatrix(observed).status, 'FAIL');
  });
test('original scene and bin bytes remain required even when aggregate assertions look successful', (t) => {
  for (const change of [
    (o) => rmSync(o.scenarios[0].evidenceRef.path),
    (o) => writeFileSync(o.scenarios[1].evidenceRef.path, '{}'),
    (o) => writeFileSync(o.cliBin, '// replaced'),
  ]) {
    const observed = fixture(t);
    change(observed);
    assert.throws(() => validateResourceManagementMatrixFiles(observed));
  }
});
test('only concurrent bulk sync GETs are normalized and every original request is retained', (t) => {
  const observed = fixture(t),
    scene = observed.scenarios.find((s) => s.name === 'sync-partial'),
    original = structuredClone(scene.requests);
  scene.requests.reverse();
  scene.trace = [
    ...scene.trace.filter((e) => e.event !== 'request' && e.event !== 'finished'),
    ...scene.requests.map(({ method, path: route }) => ({ schemaVersion: 1, event: 'request', method, path: route })),
    { schemaVersion: 1, event: 'finished' },
  ];
  assert.equal(evaluateResourceManagementMatrix(observed).status, 'PASS');
  assert.deepEqual(scene.requests, original.toReversed());
  assert.deepEqual(normalizeManagementRequests('listing-title', [{ path: 'b' }, { path: 'a' }]), [
    { path: 'b' },
    { path: 'a' },
  ]);
});
test('thin transport accepts only exact resource GET/PUT routes and bounded read flags', () => {
  assert.equal(managementRouteAllowed('GET', '/v2/resources/local_resource?isLoadLatestVersionInfo=1'), true);
  assert.equal(managementRouteAllowed('PUT', '/v2/resources/second_resource'), true);
  for (const [method, route] of [
    ['POST', '/v2/resources/local_resource'],
    ['GET', '/v2/resources/foreign'],
    ['PUT', '/v2/resources/local_resource?isLoadPolicyInfo=1'],
    ['GET', '/v2/resources/local_resource?isLoadPolicyInfo=1&isLoadPolicyInfo=1'],
    ['GET', 'https://api.devfreelog.com/v2/resources/local_resource'],
    ['GET', '/v2/resources/local_resource?unexpected=1'],
  ])
    assert.equal(managementRouteAllowed(method, route), false);
});

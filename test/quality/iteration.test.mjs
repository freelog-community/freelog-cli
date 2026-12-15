import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, realpathSync, writeFileSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  seedIterationPlan,
  writeIterationFixture,
  iterationWrite,
  iterationHash,
  iterationPlanPath,
  iterationFixtureCaseId,
} from './fixtures/iteration.mjs';
import { readIterationEvidence } from '../../scripts/release/iteration.mjs';

function fixture(t, version = '0.5.8') {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-iteration-')));
  t.after(() => {
    assert.equal(path.dirname(root), realpathSync(tmpdir()));
    assert.ok(path.basename(root).startsWith('freelog-iteration-'));
    rmSync(root, { recursive: true, force: true });
  });
  const now = Date.UTC(2026, 9, 27, 4),
    created = now - 30_000;
  const plan = seedIterationPlan(root, { now, version });
  const directory = path.join(root, '.artifacts/release/candidate');
  mkdirSync(directory, { recursive: true });
  const candidateFile = path.join(directory, 'candidate.json');
  const candidate = {
    packageName: '@freelog/cli',
    version,
    createdAt: new Date(created).toISOString(),
    purpose: 'release',
    sourceRevision: { commit: 'a'.repeat(40), tree: 'b'.repeat(40), clean: true },
    sourceFingerprint: 'c'.repeat(64),
    tarballSha512: 'd'.repeat(128),
    cliBin: path.join(directory, 'install/dist/bin/index.js'),
    binSha256: 'e'.repeat(64),
  };
  const acceptance = {
    runId: 'synthetic-run',
    startedAt: new Date(created + 1000).toISOString(),
    finishedAt: new Date(now - 2000).toISOString(),
    cases: [{ id: iterationFixtureCaseId, status: 'PASS' }],
  };
  const reviewFile = path.join(directory, 'reviews/code.json');
  iterationWrite(reviewFile, { report: 'Synthetic review, not real approval' });
  const delivery = {
    createdAt: new Date(now - 1000).toISOString(),
    reviews: [{ evidenceRef: { path: reviewFile, sha256: iterationHash(readFileSync(reviewFile)) } }],
  };
  iterationWrite(path.join(directory, 'acceptance.json'), acceptance);
  iterationWrite(path.join(directory, 'delivery.json'), delivery);
  const prepared = { candidate, candidateFile };
  const record = writeIterationFixture(prepared, root, { acceptance, delivery, now });
  const saveRecord = () => iterationWrite(path.join(directory, 'iteration.json'), record);
  const savePlan = () => {
    iterationWrite(path.join(root, iterationPlanPath), plan);
    record.planSha256 = iterationHash(readFileSync(path.join(root, iterationPlanPath)));
    saveRecord();
  };
  const check = () => readIterationEvidence(prepared, { repoRoot: root, now, acceptance, delivery });
  return { root, directory, candidate, prepared, plan, record, acceptance, delivery, saveRecord, savePlan, check, now };
}
test('fixed internal iteration closes tasks without pretending browser PASS', (t) => {
  const f = fixture(t);
  assert.equal(f.check().validation.valid, true);
});
test('a later RC keeps the stable baseline and requires notes for the exact candidate', (t) => {
  const f = fixture(t, '0.5.8-rc.2');
  assert.equal(f.check().validation.valid, true);
  writeFileSync(path.join(f.root, f.plan.notesFile), `## 0.5.8\n\n- ${f.plan.changes[0].summary}\n`);
  assert.throws(f.check, /ITERATION_NOTES_VERSION/u);
});

for (const version of ['0.5.8-beta.1', '0.5.8-rc.0', '0.5.8-rc.01', '0.5.8+build', '0.5.9-rc.1']) {
  test(`rejects unsupported or inconsistent plan version ${version}`, (t) => {
    const f = fixture(t, version);
    assert.throws(f.check, /ITERATION_VERSION/u);
  });
}
test('large acceptance aggregate retains its complete observations and digest binding', (t) => {
  const f = fixture(t);
  const reportFile = path.join(f.directory, 'acceptance.json');
  f.acceptance.cases[0].observations = { capturedOutput: 'x'.repeat(2_001_000) };
  iterationWrite(reportFile, f.acceptance);
  f.record.acceptanceSha256 = iterationHash(readFileSync(reportFile));
  f.saveRecord();
  assert.equal(f.check().validation.valid, true);

  writeFileSync(reportFile, Buffer.concat([readFileSync(reportFile), Buffer.from('\n')]));
  assert.throws(f.check, /ITERATION_REPORT_BINDING/u);
});
test('iteration references accept the handbook, main CLI engineering rules and module designs', (t) => {
  const f = fixture(t);
  const references = [
    'docs/README.md',
    'packages/cli/engineering/研发规范/01-开发规范.md',
    'packages/cli/engineering/产品设计/规则.md',
    'packages/auth-cli/docs/产品设计/授权服务.md',
  ];
  for (const file of references) {
    mkdirSync(path.dirname(path.join(f.root, file)), { recursive: true });
    writeFileSync(path.join(f.root, file), '# Synthetic reference\n');
  }
  f.plan.changes[0].designRefs = references;
  f.savePlan();
  assert.equal(f.check().validation.valid, true);
});
test('unapproved module document roots remain invalid even when a file exists', (t) => {
  const f = fixture(t);
  const file = 'packages/other/docs/产品设计/规则.md';
  mkdirSync(path.dirname(path.join(f.root, file)), { recursive: true });
  writeFileSync(path.join(f.root, file), '# Synthetic reference\n');
  f.plan.changes[0].designRefs = [file];
  f.savePlan();
  assert.throws(f.check, /ITERATION_DESIGN_REF/u);
});
test('missing frozen plan blocks instead of inventing approval', (t) => {
  const f = fixture(t);
  rmSync(path.join(f.root, iterationPlanPath));
  assert.throws(f.check, /ITERATION_PLAN/);
});

for (const [name, mutate, code] of [
  [
    'unknown plan fields',
    (f) => {
      f.plan.approved = true;
    },
    'PLAN_SHAPE',
  ],
  [
    'duplicate change IDs',
    (f) => {
      f.plan.changes.push(structuredClone(f.plan.changes[0]));
    },
    'CHANGES',
  ],
  [
    'future confirmation',
    (f) => {
      f.plan.confirmation.at = new Date(f.now + 1).toISOString();
    },
    'CONFIRMATION',
  ],
  [
    'missing confirmation source',
    (f) => {
      f.plan.confirmation.reference = '';
    },
    'CONFIRMATION',
  ],
  [
    'version differs from candidate',
    (f) => {
      f.plan.targetVersion = '0.5.9';
    },
    'VERSION',
  ],
  [
    'prerelease cannot be the stable baseline',
    (f) => {
      f.plan.baseVersion = '0.5.7-rc.1';
    },
    'VERSION',
  ],
  [
    'wrong next version',
    (f) => {
      f.plan.baseVersion = '0.5.6';
    },
    'VERSION',
  ],
  [
    'feature understated as patch',
    (f) => {
      f.plan.changes[0].kind = 'feature';
    },
    'VERSION_UNDERSTATED',
  ],
  [
    'pre-1.0 breaking understated',
    (f) => {
      f.plan.changes[0].kind = 'breaking';
    },
    'VERSION_UNDERSTATED',
  ],
  [
    'outside design path',
    (f) => {
      f.plan.changes[0].designRefs = ['../outside.md'];
    },
    'DESIGN_REF',
  ],
  [
    'missing design file',
    (f) => {
      f.plan.changes[0].designRefs = ['packages/cli/engineering/产品设计/missing.md'];
    },
    'DESIGN_REF',
  ],
  [
    'non-Markdown design',
    (f) => {
      f.plan.changes[0].designRefs = ['packages/cli/engineering/产品设计/design.json'];
    },
    'DESIGN_REF',
  ],
  [
    'empty impact',
    (f) => {
      f.plan.changes[0].affected = [];
    },
    'CHANGE',
  ],
  [
    'unknown browser case',
    (f) => {
      f.plan.browser = { scope: 'affected', reason: 'test', caseIds: ['unknown'] };
    },
    'BROWSER_PLAN',
  ],
  [
    'empty affected browser scope',
    (f) => {
      f.plan.browser.scope = 'affected';
    },
    'BROWSER_PLAN',
  ],
  [
    'full browser scope cannot omit registered cases',
    (f) => {
      f.plan.browser.scope = 'full';
    },
    'BROWSER_FULL',
  ],
  [
    'none cannot cover bug behavior',
    (f) => {
      f.plan.changes[0].kind = 'fix';
    },
    'BROWSER_EXEMPTION',
  ],
  [
    'duplicate task ID',
    (f) => {
      f.plan.tasks.push(structuredClone(f.plan.tasks[0]));
    },
    'TASKS',
  ],
  [
    'review task cannot become optional',
    (f) => {
      f.plan.tasks.find((x) => x.kind === 'review').required = false;
    },
    'REQUIRED_TASKS',
  ],
  [
    'unknown verification case',
    (f) => {
      f.plan.tasks[1].caseIds = ['unknown'];
    },
    'TASK_PLAN',
  ],
  [
    'verification requires cases',
    (f) => {
      f.plan.tasks[1].caseIds = [];
    },
    'TASK_CASES',
  ],
  [
    'alternate notes path',
    (f) => {
      f.plan.notesFile = 'docs/design.md';
    },
    'NOTES_PATH',
  ],
])
  test(name, (t) => {
    const f = fixture(t);
    mutate(f);
    f.savePlan();
    assert.throws(f.check, new RegExp(`ITERATION_${code}`));
  });

for (const [name, mutate, code] of [
  [
    'missing task result',
    (f) => {
      f.record.tasks.pop();
    },
    'TASK_RESULTS',
  ],
  [
    'duplicate task result',
    (f) => {
      f.record.tasks.push(structuredClone(f.record.tasks[0]));
    },
    'TASK_RESULTS',
  ],
  [
    'required TODO',
    (f) => {
      f.record.tasks[0].status = 'TODO';
    },
    'TASK_INCOMPLETE',
  ],
  [
    'required BLOCKED',
    (f) => {
      f.record.tasks[0].status = 'BLOCKED';
    },
    'TASK_INCOMPLETE',
  ],
  [
    'required DEFERRED',
    (f) => {
      f.record.tasks[0].status = 'DEFERRED';
      f.record.tasks[0].reason = 'later';
    },
    'TASK_INCOMPLETE',
  ],
  [
    'wrong candidate path',
    (f) => {
      f.record.candidateFile = path.join(f.directory, 'other.json');
    },
    'BINDING',
  ],
  [
    'wrong source commit',
    (f) => {
      f.record.sourceRevision = { ...f.record.sourceRevision, commit: 'f'.repeat(40) };
    },
    'BINDING',
  ],
  [
    'wrong tarball',
    (f) => {
      f.record.tarballSha512 = 'e'.repeat(128);
    },
    'BINDING',
  ],
  [
    'wrong plan hash',
    (f) => {
      f.record.planSha256 = 'f'.repeat(64);
    },
    'BINDING',
  ],
  [
    'wrong acceptance hash',
    (f) => {
      f.record.acceptanceSha256 = 'f'.repeat(64);
    },
    'REPORT_BINDING',
  ],
  [
    'future receipt',
    (f) => {
      f.record.createdAt = new Date(f.now + 1).toISOString();
    },
    'TIME',
  ],
  [
    'receipt predates candidate',
    (f) => {
      f.record.createdAt = new Date(f.now - 31_000).toISOString();
    },
    'TIME',
  ],
  [
    'empty review task evidence',
    (f) => {
      f.record.tasks[0].evidenceRefs = [];
    },
    'TASK_REVIEW_EVIDENCE',
  ],
  [
    'duplicate evidence',
    (f) => {
      f.record.tasks[0].evidenceRefs.push(f.record.tasks[0].evidenceRefs[0]);
    },
    'TASK_EVIDENCE',
  ],
  [
    'extra deployment',
    (f) => {
      f.record.deployments = [{ dependencyId: 'unexpected' }];
    },
    'DEPLOYMENTS',
  ],
  [
    'extra browser case',
    (f) => {
      f.record.browserCases = [{ caseId: 'unexpected', dependencyId: 'x' }];
    },
    'BROWSER_CASES',
  ],
])
  test(name, (t) => {
    const f = fixture(t);
    mutate(f);
    f.saveRecord();
    assert.throws(f.check, new RegExp(`ITERATION_${code}`));
  });

test('optional preplanned task can defer without changing required tasks', (t) => {
  const f = fixture(t);
  f.plan.tasks.push({
    id: 'OPTIONAL',
    title: 'optional documentation',
    required: false,
    kind: 'implementation',
    caseIds: [],
  });
  f.record.tasks.push({ id: 'OPTIONAL', status: 'DEFERRED', evidenceRefs: [], reason: 'outside current delivery' });
  f.savePlan();
  assert.equal(f.check().validation.valid, true);
});
test('CHANGELOG summaries must occur inside unique target version section', (t) => {
  const f = fixture(t),
    notes = path.join(f.root, f.plan.notesFile),
    summary = f.plan.changes[0].summary;
  writeFileSync(notes, `## 0.5.8\nno update here\n## 0.5.7\n${summary}\n`);
  assert.throws(f.check, /ITERATION_NOTES_CHANGE/);
  writeFileSync(notes, `## 0.5.8\n${summary}\n## 0.5.8\n${summary}\n`);
  assert.throws(f.check, /ITERATION_NOTES_VERSION/);
});
test('already-validated report object cannot be swapped for new disk report plus rewritten digest', (t) => {
  const f = fixture(t);
  iterationWrite(path.join(f.directory, 'acceptance.json'), { ...f.acceptance, runId: 'replacement' });
  f.record.acceptanceSha256 = iterationHash(readFileSync(path.join(f.directory, 'acceptance.json')));
  f.saveRecord();
  assert.throws(f.check, /ITERATION_REPORT_BINDING/);
});
for (const name of ['acceptance', 'delivery'])
  test(`receipt cannot predate completed ${name} report`, (t) => {
    const f = fixture(t);
    f.acceptance.finishedAt = new Date(f.now - 5000).toISOString();
    f.delivery.createdAt = new Date(f.now - 4000).toISOString();
    const other = name === 'acceptance' ? f.delivery : f.acceptance;
    other[name === 'acceptance' ? 'createdAt' : 'finishedAt'] = new Date(f.now - 25_000).toISOString();
    for (const key of ['acceptance', 'delivery']) {
      iterationWrite(path.join(f.directory, `${key}.json`), f[key]);
      f.record[`${key}Sha256`] = iterationHash(readFileSync(path.join(f.directory, `${key}.json`)));
    }
    f.record.createdAt = new Date(f.now - 20_000).toISOString();
    f.saveRecord();
    assert.throws(f.check, /ITERATION_REPORT_TIME/);
  });
for (const name of ['acceptance', 'delivery'])
  test(`${name} completion timestamp must be present and finite`, (t) => {
    const f = fixture(t);
    f[name][name === 'acceptance' ? 'finishedAt' : 'createdAt'] = 'not-a-time';
    iterationWrite(path.join(f.directory, `${name}.json`), f[name]);
    f.record[`${name}Sha256`] = iterationHash(readFileSync(path.join(f.directory, `${name}.json`)));
    f.saveRecord();
    assert.throws(f.check, /ITERATION_REPORT_TIME/);
  });
test('acceptance and delivery may finish in either order before receipt', (t) => {
  const f = fixture(t);
  for (const reversed of [false, true]) {
    f.acceptance.finishedAt = new Date(f.now - (reversed ? 1000 : 2000)).toISOString();
    f.delivery.createdAt = new Date(f.now - (reversed ? 2000 : 1000)).toISOString();
    for (const key of ['acceptance', 'delivery']) {
      iterationWrite(path.join(f.directory, `${key}.json`), f[key]);
      f.record[`${key}Sha256`] = iterationHash(readFileSync(path.join(f.directory, `${key}.json`)));
    }
    f.saveRecord();
    assert.equal(f.check().validation.valid, true);
  }
});
test('case failure cannot be concealed by DONE task', (t) => {
  const f = fixture(t);
  f.acceptance.cases[0].status = 'FAIL';
  iterationWrite(path.join(f.directory, 'acceptance.json'), f.acceptance);
  f.record.acceptanceSha256 = iterationHash(readFileSync(path.join(f.directory, 'acceptance.json')));
  f.saveRecord();
  assert.throws(f.check, /ITERATION_TASK_CASE_RESULT/);
});
test('review reference must be exact existing delivery reference, not arbitrary valid JSON', (t) => {
  const f = fixture(t),
    file = path.join(f.directory, 'arbitrary.json');
  iterationWrite(file, { status: 'PASS' });
  f.record.tasks[0].evidenceRefs = [{ path: file, sha256: iterationHash(readFileSync(file)) }];
  f.saveRecord();
  assert.throws(f.check, /ITERATION_TASK_REVIEW_EVIDENCE/);
});
test('junction or symlink ancestor does not bypass physical path ownership', (t) => {
  const f = fixture(t),
    alias = path.join(f.directory, 'review-alias');
  symlinkSync(path.join(f.directory, 'reviews'), alias, process.platform === 'win32' ? 'junction' : 'dir');
  f.record.tasks[0].evidenceRefs[0].path = path.join(alias, 'code.json');
  f.saveRecord();
  assert.throws(f.check, /ITERATION_TASK_EVIDENCE/);
});
test('receipt JSON failure does not expose input secrets', (t) => {
  const f = fixture(t);
  writeFileSync(path.join(f.directory, 'iteration.json'), 'SYNTHETIC_SECRET not JSON');
  assert.throws(
    f.check,
    (error) => error.message === 'ITERATION_RECEIPT_MISSING' && !error.message.includes('SYNTHETIC_SECRET'),
  );
});

async function browserFixture(t) {
  const f = fixture(t);
  const { consoleRoundtripFixture } = await import('./fixtures/console-roundtrip.mjs');
  const observed = await consoleRoundtripFixture('theme');
  const delta = f.now - 30_000 - Date.UTC(2026, 9, 17, 4, 3, 1);
  const shift = (value) =>
    Array.isArray(value)
      ? value.map(shift)
      : value && typeof value === 'object'
        ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shift(v)]))
        : typeof value === 'string' && /^2026-10-17T/.test(value)
          ? new Date(Date.parse(value) + delta).toISOString()
          : value;
  const rawObserved = shift(observed);
  f.candidate.createdAt = new Date(f.now - 300_000).toISOString();
  f.plan.confirmation.at = new Date(f.now - 360_000).toISOString();
  f.candidate.cliBin = rawObserved.cliBin;
  f.candidate.binSha256 = rawObserved.binSha256;
  const caseId = 'INTEROP.CLI_TO_CONSOLE.THEME_PUBLISHED';
  f.plan.browser = { scope: 'affected', reason: 'Synthetic raw-capture timing coverage only.', caseIds: [caseId] };
  f.plan.dependencies = [
    {
      id: 'CONSOLE',
      component: 'console',
      environment: 'dev',
      url: 'https://console.devfreelog.com',
      requirement: 'synthetic existing version forms',
    },
  ];
  f.plan.tasks.push(
    { id: 'BROWSER', title: 'synthetic browser', required: true, kind: 'browser', caseIds: [caseId] },
    { id: 'DEPLOYMENT', title: 'synthetic deployment', required: true, kind: 'deployment', caseIds: [] },
  );
  f.acceptance.runId = rawObserved.runId;
  const rawFile = path.join(f.directory, 'evidence/browser.json');
  const raw = { schemaVersion: 1, runId: f.acceptance.runId, caseId, observations: rawObserved };
  iterationWrite(rawFile, raw);
  f.acceptance.cases.push({
    id: caseId,
    status: 'PASS',
    evidenceRef: { path: rawFile, sha256: iterationHash(readFileSync(rawFile)), runId: f.acceptance.runId },
  });
  iterationWrite(path.join(f.directory, 'acceptance.json'), f.acceptance);
  f.savePlan();
  Object.assign(
    f.record,
    writeIterationFixture(f.prepared, f.root, { acceptance: f.acceptance, delivery: f.delivery, now: f.now }),
  );
  const proof = {
    schemaVersion: 1,
    id: 'CONSOLE',
    component: 'console',
    environment: 'dev',
    url: 'https://console.devfreelog.com',
    buildId: 'synthetic-build',
    observedBuildId: 'synthetic-build',
    sourceRevision: 'f'.repeat(40),
    status: 'READY',
    deployedAt: new Date(f.now - 400_000).toISOString(),
    readyAt: new Date(f.now - 240_000).toISOString(),
    recheckedAt: new Date(f.now - 1000).toISOString(),
    operator: '/fixture/operator',
    sourceReference: 'Synthetic fixture; no deployment occurred.',
  };
  const proofFile = path.join(f.directory, 'deployment/console.json');
  const saveProof = (evidence = proof) => {
    iterationWrite(proofFile, evidence);
    f.record.deployments = [
      { dependencyId: 'CONSOLE', evidenceRef: { path: proofFile, sha256: iterationHash(readFileSync(proofFile)) } },
    ];
    f.saveRecord();
  };
  f.record.browserCases = [{ caseId, dependencyId: 'CONSOLE' }];
  saveProof();
  const saveRaw = () => {
    iterationWrite(rawFile, raw);
    f.acceptance.cases.at(-1).evidenceRef.sha256 = iterationHash(readFileSync(rawFile));
    iterationWrite(path.join(f.directory, 'acceptance.json'), f.acceptance);
    f.record.acceptanceSha256 = iterationHash(readFileSync(path.join(f.directory, 'acceptance.json')));
    f.saveRecord();
  };
  return { ...f, proof, proofFile, raw, rawFile, saveProof, saveRaw };
}
test('actual structured browser captures after matching deployment satisfy new ordering layer', async (t) => {
  const f = await browserFixture(t);
  assert.equal(f.check().validation.browserCaseCount, 1);
});
async function observedBrowserFixture(t) {
  const f = await browserFixture(t);
  f.plan.dependencies[0].evidenceMode = 'observed-console';
  f.savePlan();
  const { id, component, environment, url, status, operator, readyAt, recheckedAt } = f.proof;
  const build = { buildUrl: `${url}/assets/umi.fixture.js`, sha256: 'a'.repeat(64) };
  const observedProof = {
    schemaVersion: 2,
    id,
    component,
    environment,
    url,
    status,
    operator,
    before: { observedAt: readyAt, ...build },
    after: { observedAt: recheckedAt, ...build },
  };
  const saveObservedProof = () => f.saveProof(observedProof);
  saveObservedProof();
  return { ...f, observedProof, saveObservedProof };
}

test('explicit observed Console evidence validates bound browser frames without attesting source provenance', async (t) => {
  const f = await observedBrowserFixture(t);
  const { validation } = f.check();
  assert.equal(validation.browserCaseCount, 1);
  assert.equal(validation.deploymentIdentityAuthenticated, false);
});

test('each release-plan dependency accepts only its own evidence schema', async (t) => {
  const f = await observedBrowserFixture(t);
  f.saveProof();
  assert.throws(f.check, /ITERATION_DEPLOYMENT_RAW/);
  f.saveObservedProof();
  delete f.plan.dependencies[0].evidenceMode;
  f.savePlan();
  assert.throws(f.check, /ITERATION_DEPLOYMENT_RAW/);
  f.saveProof();
  assert.equal(f.check().validation.valid, true);
});

for (const [name, mutate] of [
  ['unknown mode', (f) => (f.plan.dependencies[0].evidenceMode = 'source-sha')],
  ['backend role', (f) => (f.plan.dependencies[0].component = 'backend')],
  ['non-dev environment', (f) => (f.plan.dependencies[0].environment = 'prod')],
  ['no browser cases', (f) => (f.plan.browser = { scope: 'none', reason: 'Synthetic omitted browser', caseIds: [] })],
])
  test(`observed Console plan rejects ${name}`, async (t) => {
    const f = await observedBrowserFixture(t);
    mutate(f);
    f.savePlan();
    assert.throws(f.check, /ITERATION_DEPENDENCY/);
  });

for (const [name, buildUrl] of [
  ['other origin', 'https://example.com/assets/umi.fixture.js'],
  ['credentials', 'https://fake-user@console.devfreelog.com/assets/umi.fixture.js'],
  ['noncanonical URL', 'https://console.devfreelog.com/assets/../umi.fixture.js'],
  ['query string', 'https://console.devfreelog.com/assets/umi.fixture.js?'],
  ['fragment', 'https://console.devfreelog.com/assets/umi.fixture.js#'],
  ['non-script path', 'https://console.devfreelog.com/assets/umi.fixture.html'],
])
  test(`observed Console evidence rejects ${name}`, async (t) => {
    const f = await observedBrowserFixture(t);
    f.observedProof.before.buildUrl = buildUrl;
    f.observedProof.after.buildUrl = buildUrl;
    f.saveObservedProof();
    assert.throws(f.check, /ITERATION_DEPLOYMENT_BUILD_URL/);
  });

for (const [name, mutate, code] of [
  ['wrong report role', (f) => (f.observedProof.component = 'backend'), 'DEPLOYMENT_READY'],
  ['unexpected report field', (f) => (f.observedProof.sourceRevision = 'a'.repeat(40)), 'DEPLOYMENT_RAW'],
  ['unexpected sample field', (f) => (f.observedProof.before.redirected = false), 'DEPLOYMENT_RAW'],
  ['malformed digest', (f) => (f.observedProof.before.sha256 = 'a'.repeat(63)), 'DEPLOYMENT_BUILD'],
  ['changed digest', (f) => (f.observedProof.after.sha256 = 'b'.repeat(64)), 'DEPLOYMENT_BUILD'],
  [
    'changed script',
    (f) => (f.observedProof.after.buildUrl = `${f.observedProof.url}/assets/umi.other.js`),
    'DEPLOYMENT_BUILD',
  ],
  [
    'observed before candidate',
    (f) => (f.observedProof.before.observedAt = new Date(f.now - 300_001).toISOString()),
    'DEPLOYMENT_TIME',
  ],
  [
    'rechecked in future',
    (f) => (f.observedProof.after.observedAt = new Date(f.now + 1).toISOString()),
    'DEPLOYMENT_TIME',
  ],
  [
    'observed after a browser frame',
    (f) => (f.observedProof.before.observedAt = new Date(f.now - 200_000).toISOString()),
    'BROWSER_AFTER_DEPLOYMENT',
  ],
  [
    'rechecked before browser completion',
    (f) => (f.observedProof.after.observedAt = new Date(f.now - 40_000).toISOString()),
    'BROWSER_AFTER_DEPLOYMENT',
  ],
])
  test(`observed Console evidence rejects ${name}`, async (t) => {
    const f = await observedBrowserFixture(t);
    mutate(f);
    f.saveObservedProof();
    assert.throws(f.check, new RegExp(`ITERATION_${code}`));
  });

test('observed Console evidence requires the browser case to bind the dependency', async (t) => {
  const f = await observedBrowserFixture(t);
  f.record.browserCases[0].dependencyId = 'UNRELATED';
  f.saveRecord();
  assert.throws(f.check, /ITERATION_BROWSER_DEPLOYMENT/);
});

test('observed Console evidence cannot substitute browser captures from another installed candidate', async (t) => {
  const f = await observedBrowserFixture(t);
  f.candidate.binSha256 = '0'.repeat(64);
  assert.throws(f.check, /ITERATION_BROWSER_BINDING/);
});

for (const [name, mutate, code] of [
  [
    'waiting deployment cannot pass',
    (f) => {
      f.proof.status = 'WAITING';
    },
    'DEPLOYMENT_READY',
  ],
  [
    'wrong deployed build',
    (f) => {
      f.proof.observedBuildId = 'another-build';
    },
    'DEPLOYMENT_READY',
  ],
  [
    'wrong deployment revision',
    (f) => {
      f.proof.sourceRevision = 'latest';
    },
    'DEPLOYMENT_READY',
  ],
  [
    'deployment ready only after earlier raw frames',
    (f) => {
      f.proof.readyAt = new Date(f.now - 200_000).toISOString();
    },
    'BROWSER_AFTER_DEPLOYMENT',
  ],
  [
    'future deployment check',
    (f) => {
      f.proof.recheckedAt = new Date(f.now + 1).toISOString();
    },
    'DEPLOYMENT_TIME',
  ],
  [
    'deployment recheck predates browser completion',
    (f) => {
      f.proof.recheckedAt = new Date(f.now - 40_000).toISOString();
    },
    'BROWSER_AFTER_DEPLOYMENT',
  ],
  [
    'wrong Console origin',
    (f) => {
      f.proof.url = 'https://other.devfreelog.com';
    },
    'DEPLOYMENT_READY',
  ],
])
  test(name, async (t) => {
    const f = await browserFixture(t);
    mutate(f);
    f.saveProof();
    assert.throws(f.check, new RegExp(`ITERATION_${code}`));
  });
test('rewritten wrapper finish time cannot make old browser frames post-deployment', async (t) => {
  const f = await browserFixture(t);
  f.proof.readyAt = new Date(f.now - 200_000).toISOString();
  f.saveProof();
  f.raw.observations.finishedAt = new Date(f.now - 1000).toISOString();
  f.saveRaw();
  assert.throws(f.check, /ITERATION_BROWSER_AFTER_DEPLOYMENT/);
});
test('same accepted browser record retains 5MB limit rather than generic 2MB', async (t) => {
  const f = await browserFixture(t);
  f.raw.padding = 'x'.repeat(2_100_000);
  f.saveRaw();
  assert.ok(readFileSync(f.rawFile).length > 2_000_000);
  assert.equal(f.check().validation.valid, true);
  f.raw.padding = 'x'.repeat(5_000_000);
  f.saveRaw();
  assert.throws(f.check, /ITERATION_BROWSER_EVIDENCE/);
});
test('every related deployment must be rechecked after complete capture, including its final gap', async (t) => {
  const f = await browserFixture(t);
  f.plan.dependencies.push({
    id: 'BACKEND',
    component: 'backend',
    environment: 'dev',
    url: 'https://api.devfreelog.com',
    requirement: 'synthetic backend support',
  });
  f.savePlan();
  const last = f.raw.observations.browser.at(-1).capture;
  const frameEnd = Math.max(...last.frames.map((frame) => Date.parse(frame.finishedAt))),
    captureEnd = Date.parse(last.finishedAt);
  assert.ok(frameEnd < captureEnd, 'fixture must have an actual interval after the last frame');
  const proof = {
    ...f.proof,
    id: 'BACKEND',
    component: 'backend',
    url: 'https://api.devfreelog.com',
    recheckedAt: new Date(frameEnd + 1).toISOString(),
  };
  const file = path.join(f.directory, 'deployment/backend.json');
  const save = () => {
    iterationWrite(file, proof);
    f.record.deployments = f.record.deployments.filter((item) => item.dependencyId !== 'BACKEND');
    f.record.deployments.push({
      dependencyId: 'BACKEND',
      evidenceRef: { path: file, sha256: iterationHash(readFileSync(file)) },
    });
    f.saveRecord();
  };
  save();
  assert.throws(f.check, /ITERATION_BROWSER_TIME/);
  proof.recheckedAt = last.finishedAt;
  save();
  assert.equal(f.check().validation.valid, true);
});

/** Validator controls only; these synthetic observations are never candidate acceptance. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  itemScenarioNames,
  itemFixture,
  itemExpectedRequests,
  itemExpectedResult,
  itemHash,
  itemPostBody,
  evaluateCollectionItems,
} from '../acceptance/collection-items-evidence.mjs';
import { syntheticCollectionItems as synthetic } from './fixtures/collection-items.mjs';

function changeJournal(observed, name, change) {
  const file = observed.scenarios.find((scene) => scene.name === name).homeAfter.find((entry) => entry.kind === 'file');
  const journal = JSON.parse(Buffer.from(file.bytes, 'base64').toString('utf8'));
  change(journal);
  file.bytes = Buffer.from(`${JSON.stringify(journal)}\n`).toString('base64');
}

test('the 33 fixed scenarios include actual 100/101 source stimuli and two-page authorization stimuli', () => {
  assert.equal(itemScenarioNames.length, 33);
  assert.equal(itemFixture('limit-100').sources.length, 100);
  assert.equal(itemFixture('limit-101').sources.length, 101);
  assert.equal(itemFixture('auth-pagination').initial.length, 101);
  assert.equal(itemExpectedRequests('auth-pagination').filter((r) => r.path.includes('/items?')).length, 2);
  assert.deepEqual(itemExpectedResult('add-plain'), { status: 0, stdout: '已添加：source_image；未变更：无\n' });
  assert.equal(
    itemExpectedRequests('contract-missing').some((r) => r.method === 'POST'),
    false,
  );
  assert.equal(itemExpectedRequests('post-disconnect').filter((r) => r.method === 'POST').length, 1);
  assert.deepEqual(itemPostBody('add-contract-128').addCollectionItems[0].authExcludedItems, []);
  assert.equal(JSON.parse(itemExpectedResult('contract-missing').stdout).code, 'COLLECTION_ITEM_SIGN_POLICY_REQUIRED');
});

test('synthetic complete control recomputes, never substitutes for an installed run', () => {
  const result = evaluateCollectionItems(synthetic());
  assert.equal(result.status, 'PASS', result.reason);
  assert.equal(result.assertions.length, 34);
});

test('the same 33 cases prove upstream identity before contracts and retain type rechecks around directory readback', () => {
  assert.equal(itemScenarioNames.length, 33);
  assert.equal(itemFixture('add-contract-128').upstream.data.subjectType, 1);
  const requests = itemExpectedRequests('add-contract-128');
  const contractIndex = requests.findIndex((row) => row.path.startsWith('/v2/contracts/list?'));
  assert.equal(requests[contractIndex - 1].path, '/v2/resources/upstream_image');
  const postIndex = requests.findIndex((row) => row.method === 'POST');
  assert.equal(requests[postIndex - 1].path, '/v2/resources/upstream_image');
  assert.deepEqual(
    requests.slice(-2).map((row) => row.path),
    ['/v2/resources/source_image', '/v2/resources/upstream_image'],
  );
});

for (const [name, change] of [
  [
    'legacy-unknown-exit',
    (o) => {
      o.scenarios.find((scene) => scene.name === 'post-disconnect').result.status = 1;
    },
  ],
  [
    'missing-error-outcome',
    (o) => {
      const s = o.scenarios.find((scene) => scene.name === 'post-disconnect');
      const output = JSON.parse(s.result.stdout);
      delete output.outcome;
      s.result.stdout = JSON.stringify(output) + '\n';
    },
  ],
  [
    'home-extra-file',
    (o) => {
      o.scenarios[0].homeBefore = [];
      o.scenarios[0].homeAfter = [
        { path: 'unexpected-auth', kind: 'file', bytes: Buffer.from('synthetic').toString('base64') },
      ];
    },
  ],
  [
    'unknown-journal-lost',
    (o) => {
      const scene = o.scenarios.find((s) => s.name === 'post-disconnect');
      scene.homeAfter = scene.homeAfter.filter((entry) => entry.kind !== 'file');
    },
  ],
  [
    'home-observation-missing',
    (o) => {
      delete o.scenarios[0].homeBefore;
    },
  ],
  [
    'home-root-outside-controls',
    (o) => {
      o.scenarios[0].homeRoot = o.scenarios[0].controls;
    },
  ],
  [
    'journal-wrong-owner',
    (o) =>
      changeJournal(o, 'post-disconnect', (journal) => {
        journal.userId = 8;
      }),
  ],
  [
    'journal-wrong-kind',
    (o) =>
      changeJournal(o, 'post-disconnect', (journal) => {
        journal.kind = 'collection-item-sign';
      }),
  ],
  [
    'journal-wrong-state',
    (o) =>
      changeJournal(o, 'post-disconnect', (journal) => {
        journal.state = 'prepared';
      }),
  ],
  [
    'journal-extra-field',
    (o) =>
      changeJournal(o, 'post-disconnect', (journal) => {
        journal.secret = 'synthetic';
      }),
  ],
  [
    'journal-wrong-plan',
    (o) =>
      changeJournal(o, 'post-disconnect', (journal) => {
        journal.itemAddPlan.items[0].itemTitle = 'other';
      }),
  ],
  [
    'journal-wire-instead-of-sdk-hash',
    (o) =>
      changeJournal(o, 'post-disconnect', (journal) => {
        journal.requestSha256 = itemHash(JSON.stringify(itemPostBody('post-disconnect')));
      }),
  ],
  [
    'journal-lost-outcome',
    (o) =>
      changeJournal(o, 'result-readback', (journal) => {
        delete journal.itemAddOutcome;
      }),
  ],
  [
    'journal-invented-outcome',
    (o) =>
      changeJournal(o, 'post-disconnect', (journal) => {
        journal.itemAddOutcome = { added: [], unchanged: [], failed: [] };
      }),
  ],
  [
    'journal-wrong-window',
    (o) =>
      changeJournal(o, 'post-disconnect', (journal) => {
        journal.createdAt = '2020-01-01T00:00:00.000Z';
      }),
  ],
  [
    'journal-stdout-id',
    (o) => {
      const scene = o.scenarios.find((s) => s.name === 'post-disconnect');
      scene.result.stdout = scene.result.stdout.replaceAll(
        '11111111-1111-4111-8111-111111111111',
        '22222222-2222-4222-8222-222222222222',
      );
    },
  ],
  [
    'unknown-journal-forged',
    (o) => {
      o.scenarios.find((s) => s.name === 'result-readback').homeAfter = [
        { path: '.freelog/operations/dev/7/forged.json', kind: 'file', bytes: Buffer.from('{}').toString('base64') },
      ];
    },
  ],
  ['missing-scenario', (o) => o.scenarios.pop()],
  [
    'false-summary',
    (o) => {
      o.scenarios[0].result.stdout = '已添加：wrong\n';
    },
  ],
  [
    'signal',
    (o) => {
      o.scenarios[0].result.signal = 'SIGTERM';
    },
  ],
  [
    'timeout',
    (o) => {
      o.scenarios[0].result.timedOut = true;
    },
  ],
  [
    'body',
    (o) => {
      o.scenarios[0].requests.find((r) => r.method === 'POST').body.isPublish = 1;
    },
  ],
  [
    'missing-read',
    (o) => {
      o.scenarios[0].requests.splice(0, 1);
    },
  ],
  [
    'response',
    (o) => {
      o.scenarios[0].requests.find((r) => r.path.includes('/source_image')).response.ret = 1;
    },
  ],
  [
    'binary',
    (o) => {
      o.scenarios[0].after.find((e) => e.path === 'keep.bin').bytes = Buffer.from([0, 255, 255]).toString('base64');
    },
  ],
  [
    'draft',
    (o) => {
      o.scenarios[0].after = o.scenarios[0].after.filter(
        (e) => !e.path.includes('collection-forms/dev/local_collection.json'),
      );
    },
  ],
  [
    'published',
    (o) => {
      o.scenarios[0].remoteAfter.published = [];
    },
  ],
  [
    'extra-write',
    (o) => {
      o.scenarios[0].requests.push(structuredClone(o.scenarios[0].requests.find((r) => r.method === 'POST')));
    },
  ],
  [
    'old-window',
    (o) => {
      o.scenarios[0].startedAt = '2020-01-01T00:00:00.000Z';
    },
  ],
  [
    'blocked-transport',
    (o) => {
      o.scenarios[0].trace += JSON.stringify({ schemaVersion: 1, event: 'blocked', kind: 'fetch' }) + '\n';
    },
  ],
])
  test(`source evaluator rejects ${name} even if report says PASS`, () => {
    const observed = synthetic();
    assert.equal(
      evaluateCollectionItems(observed).status,
      'PASS',
      'The unmodified control must pass before a negative mutation.',
    );
    change(observed);
    observed.status = 'PASS';
    assert.equal(evaluateCollectionItems(observed).status, 'FAIL');
  });

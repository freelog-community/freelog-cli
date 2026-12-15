import assert from 'node:assert/strict';
import test from 'node:test';
import {
  collectionListingCases,
  listingScenarios,
  listingNames,
  listingSpec,
  listingCommand,
  listingPayload,
} from '../acceptance/collection-listing-evidence.mjs';
import {
  evaluateCollectionListing,
  listingAssets,
  listingHash,
  listingMultipartFile,
  listingExpectedRequests,
  listingRemoteAfter,
  listingRouteAllowed,
} from '../acceptance/collection-listing-evidence.mjs';
import { syntheticCollectionListing as synthetic, syntheticMultipart } from './fixtures/collection-listing.mjs';
import { createListingModel } from '../acceptance/collection-listing-model.mjs';

test('fixed C04 set has 62 unique stimuli, six physical-TTY paths and the approved external local cover', () => {
  assert.equal(listingScenarios.length, 62);
  assert.equal(new Set(listingNames).size, 62);
  assert.equal(new Set(listingScenarios.map((item) => item.id)).size, 62);
  assert.deepEqual(
    Object.fromEntries(
      ['fields', 'boundary', 'cover', 'tty', 'fault', 'ack', 'gate'].map((family) => [
        family,
        listingScenarios.filter((item) => item.family === family).length,
      ]),
    ),
    { fields: 15, boundary: 17, cover: 12, tty: 6, fault: 2, ack: 6, gate: 4 },
  );
  assert.equal(collectionListingCases[0].assertionIds.length, 63);
  assert.equal(listingSpec('cover-outside').errorCode, undefined);
});

test('complete synthetic validator control recomputes all 62 without becoming installed evidence', () => {
  const result = evaluateCollectionListing(synthetic());
  assert.equal(result.status, 'PASS', result.reason);
  assert.equal(result.assertions.length, 63);
});

for (const [name, change] of [
  [
    'legacy-unknown-exit',
    (o) => {
      o.scenarios.find((scene) => scene.name === 'readback-mismatch').result.status = 1;
    },
  ],
  [
    'missing-error-outcome',
    (o) => {
      const s = o.scenarios.find((scene) => scene.name === 'readback-mismatch');
      const output = JSON.parse(s.result.stdout);
      delete output.outcome;
      s.result.stdout = JSON.stringify(output) + '\n';
    },
  ],
  ['missing-scenario', (o) => o.scenarios.pop()],
  [
    'wrong-bin',
    (o) => {
      o.cliBin = 'workspace/dist/index.js';
    },
  ],
  [
    'wrong-run',
    (o) => {
      o.runId = '';
    },
  ],
  [
    'wrong-argv',
    (o) => {
      o.scenarios[0].argv.push('--publish');
    },
  ],
  [
    'raw-run-binding',
    (o) => {
      o.scenarios[0].candidate.runId = 'other-run';
    },
  ],
  [
    'raw-bin-binding',
    (o) => {
      o.scenarios[0].candidate.binSha256 = 'b'.repeat(64);
    },
  ],
  [
    'shared-workspace',
    (o) => {
      o.scenarios[1].cwd = o.scenarios[0].cwd;
    },
  ],
  [
    'unknown-stream-channel',
    (o) => {
      o.scenarios[0].trace =
        o.scenarios[0].trace.replace('"event":"finished"', '"event":"stream","kind":"hidden","bytes":"AA=="') +
        '{"schemaVersion":1,"event":"finished"}\n';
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
      o.scenarios[0].result.signal = 'SIGTERM';
    },
  ],
  [
    'false-receipt',
    (o) => {
      o.scenarios[0].result.stdout = '{}\n';
    },
  ],
  [
    'unrelated-identity',
    (o) => {
      o.scenarios[0].after.find((r) => r.path === '.freelog/2.json').bytes = 'AA==';
    },
  ],
  [
    'draft',
    (o) => {
      o.scenarios[0].after = o.scenarios[0].after.filter((r) => !r.path.endsWith('/other_collection.json'));
    },
  ],
  [
    'intent',
    (o) => {
      o.scenarios[0].after.find((r) => r.path.includes('/intents/')).bytes = 'AA==';
    },
  ],
  [
    'asset-deleted',
    (o) => {
      o.scenarios[0].after = o.scenarios[0].after.filter((r) => r.path !== 'large.png');
    },
  ],
  [
    'asset-size',
    (o) => {
      o.scenarios[0].after.find((r) => r.path === 'large.png').size--;
    },
  ],
  [
    'asset-hash',
    (o) => {
      o.scenarios[0].after.find((r) => r.path === 'cover.png').sha256 = 'a'.repeat(64);
    },
  ],
  [
    'state-only-hash',
    (o) => {
      const r = o.scenarios[0].after.find((r) => r.path === 'keep.bin');
      delete r.bytes;
      r.size = 3;
      r.sha256 = listingHash(Buffer.from([0, 255, 254]));
    },
  ],
  ['new-asset', (o) => o.scenarios[0].after.push({ path: 'new.png', kind: 'file', size: 1, sha256: 'a'.repeat(64) })],
  ['home-write', (o) => o.scenarios[0].homeAfter.push({ path: 'token', kind: 'file', bytes: 'AA==' })],
  [
    'external-changed',
    (o) => {
      o.scenarios[0].externalAfter[0].sha256 = 'f'.repeat(64);
    },
  ],
  [
    'published-changed',
    (o) => {
      o.scenarios[0].remoteAfter.protected.publishedVersions = [];
    },
  ],
  [
    'unrequested-field',
    (o) => {
      o.scenarios[0].requests.find((r) => r.method === 'PUT').body.status = 1;
    },
  ],
  [
    'missing-recheck',
    (o) => {
      o.scenarios[0].requests.splice(1, 1);
    },
  ],
  [
    'retry-after-bad-ack',
    (o) => {
      const s = o.scenarios.find((s) => s.name === 'ack-ret-failed');
      s.requests.push(structuredClone(s.requests.at(-1)));
    },
  ],
  [
    'bad-ack-rescued-by-readback',
    (o) => {
      const s = o.scenarios.find((s) => s.name === 'ack-ret-failed');
      s.requests.push(structuredClone(s.requests[0]));
      s.result.status = 0;
    },
  ],
  [
    'raw-upload-omitted',
    (o) => {
      o.scenarios.find((s) => s.name === 'cover-png').requests.find((r) => r.method === 'POST').rawBody = null;
    },
  ],
  [
    'raw-upload-changed',
    (o) => {
      const r = o.scenarios.find((s) => s.name === 'cover-png').requests.find((r) => r.method === 'POST');
      Object.assign(r, syntheticMultipart(Buffer.from('different')));
    },
  ],
  [
    'oversize-upload',
    (o) => {
      const s = o.scenarios.find((s) => s.name === 'cover-too-large');
      s.requests.push({ method: 'POST', path: '/v2/storages/files/uploadImage' });
    },
  ],
  [
    'cancel-put',
    (o) => {
      o.scenarios
        .find((s) => s.name === 'tags-cancel')
        .requests.push({ method: 'PUT', path: '/v2/resources/local_collection' });
    },
  ],
  [
    'tty-steps',
    (o) => {
      o.scenarios.find((s) => s.name === 'tags-complete').tty.completedSteps--;
    },
  ],
  [
    'tty-flags',
    (o) => {
      const s = o.scenarios.find((s) => s.name === 'tags-complete');
      s.trace = s.trace.replace('"stdin":true', '"stdin":false');
    },
  ],
  [
    'cache-fault-missing',
    (o) => {
      const s = o.scenarios.find((s) => s.name === 'cache-write-failure');
      s.trace = s.trace
        .split('\n')
        .filter((line) => !line.includes('listing-cache-rename'))
        .join('\n');
    },
  ],
  [
    'blocked-transport',
    (o) => {
      o.scenarios[0].trace += '{"schemaVersion":1,"event":"blocked","kind":"fetch"}\n';
    },
  ],
])
  test(`listing evaluator rejects ${name} despite a self-reported PASS`, () => {
    const o = synthetic();
    assert.equal(evaluateCollectionListing(o).status, 'PASS');
    change(o);
    o.status = 'PASS';
    assert.equal(evaluateCollectionListing(o).status, 'FAIL');
  });

test('fixed route predicate rejects other subjects, draft APIs, real hosts, query additions and policy routes', () => {
  for (const [method, route] of [
    ['POST', '/v2/contracts'],
    ['PUT', '/v2/resources/catalogue/local_collection'],
    ['GET', 'https://api.devfreelog.com/v2/resources/local_collection'],
    ['GET', '/v2/resources/local_collection?isLoadLatestVersionInfo=1&isLoadPolicyInfo=1&extra=1'],
    ['PUT', '/v2/resources/other'],
    ['GET', '/v2/resources/catalogues/drafts/local_collection/items'],
  ])
    assert.equal(listingRouteAllowed(method, route), false);
});

test('actual large asset exceeds five MiB; independent known digest and strict raw multipart reject truncation/extra fields', () => {
  const assets = listingAssets();
  assert.equal(assets['large.png'].length, 5 * 1024 * 1024 + 1);
  const valid = syntheticMultipart(assets['cover.png']);
  assert.deepEqual(listingMultipartFile(valid.contentType, valid.rawBody), assets['cover.png']);
  assert.throws(() => listingMultipartFile(valid.contentType, valid.rawBody.slice(0, -4)));
  assert.throws(() =>
    listingMultipartFile(
      valid.contentType,
      Buffer.from(
        Buffer.from(valid.rawBody, 'base64').toString('binary').replace('name="file"', 'name="other"'),
        'binary',
      ).toString('base64'),
    ),
  );
});

test('controlled platform dispatch executes actual JSON/multipart requests independently of the evaluator sequence', () => {
  for (const name of listingNames) {
    const model = createListingModel(name),
      expected = listingExpectedRequests(name),
      spec = listingSpec(name);
    for (const row of expected) {
      let bytes = Buffer.alloc(0),
        contentType = null;
      if (row.body === '@multipart-file@') {
        const key = spec.input.cover === '@owned-external-cover@' ? 'cover.png' : spec.input.cover,
          multipart = syntheticMultipart(listingAssets()[key]);
        bytes = Buffer.from(multipart.rawBody, 'base64');
        contentType = multipart.contentType;
      } else if (row.body !== null) bytes = Buffer.from(JSON.stringify(row.body));
      assert.deepEqual(
        model.dispatch(row.method, row.path, bytes, contentType),
        row.response,
        `${name}: ${row.method}`,
      );
    }
    assert.deepEqual(model.errors, [], name);
    assert.deepEqual(model.state, listingRemoteAfter(name), name);
  }
});

test('all fifteen nonempty field subsets have independent exact DTO keys and cannot silently include unrequested fields', () => {
  const keys = ['resourceTitle', 'intro', 'coverImages', 'tags'];
  for (let mask = 1; mask <= 15; mask++) {
    const name = `fields-${String(mask).padStart(2, '0')}`;
    assert.deepEqual(
      Object.keys(listingPayload(name)).sort(),
      ['resourceId', ...keys.filter((_key, bit) => mask & (2 ** bit))].sort(),
    );
    assert.equal(listingSpec(name).mask, mask);
  }
});

test('only tag-interaction scenarios omit json; yes never replaces their actual terminal selections', () => {
  for (const spec of listingScenarios) {
    const argv = listingCommand(spec.name, process.cwd());
    assert.deepEqual(argv.slice(0, 2), ['collection', 'update']);
    assert.equal(argv.includes('--json'), !spec.tty);
    assert.equal(argv.includes('--yes'), true);
    assert.ok(argv.includes('file:1.json'));
    if (spec.tty) assert.equal(argv.includes('--edit-tags'), true);
    assert.equal(argv.includes('--status'), false);
    assert.equal(argv.includes('publish'), false);
  }
});

test('in-memory expectation cannot infer acceptance or remote retry from the planned payload', () => {
  const failed = listingScenarios.filter((item) => item.errorCode);
  assert.ok(failed.some((item) => item.family === 'ack'));
  assert.ok(failed.some((item) => item.family === 'fault'));
  assert.equal(listingSpec('tags-cancel').errorCode, 'FORM_CANCELLED');
  assert.equal(listingSpec('tags-unchanged').finalTags, null);
  assert.equal(Object.hasOwn(listingPayload('tags-unchanged'), 'tags'), false);
  assert.equal(collectionListingCases[0].parentRule, 'COLLECTION.MANAGEMENT_MATRIX');
});

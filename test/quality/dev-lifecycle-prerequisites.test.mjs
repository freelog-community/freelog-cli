/** Apparatus controls use the established producer DTO fixtures, never candidate/dev approval. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { collectionLifecycleFixture } from './fixtures/collection-lifecycle.mjs';
import { boundFixture } from './fixtures/version-lifecycle.mjs';
import { artifactManifest } from '../acceptance/lifecycle-artifact.mjs';
import { evaluateVersionLifecycle } from '../acceptance/version-lifecycle-evidence.mjs';
import { evaluateCollectionLifecycleCase } from '../acceptance/collection-lifecycle-evidence.mjs';
import { loadConsoleRoundtripPrerequisite } from '../acceptance/console-roundtrip-evidence.mjs';
import { loadExhibitSources } from '../acceptance/exhibit-lifecycle-evidence.mjs';
import { writeSuiteCases } from '../acceptance/protocol.mjs';
import { createConsoleRoundtripBudget } from '../verify-console-roundtrip.mjs';
import * as runtime from '../acceptance/dev-lifecycle-runtime.mjs';

const hash = (value) => createHash('sha256').update(value).digest('hex');
async function prerequisites(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-lifecycle-prerequisites-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const o = await collectionLifecycleFixture();
  o.evidenceDir = root;
  o.cliBin = path.join(root, 'synthetic-bin.js');
  writeFileSync(o.cliBin, '// Not an executable candidate.');
  o.binSha256 = hash(readFileSync(o.cliBin));
  const cases = [];
  for (const kind of ['theme', 'image']) {
    const source = JSON.parse(o.prerequisites[kind].prerequisite.rawText).observations;
    Object.assign(source, { cliBin: o.cliBin, cliBinSha256: o.binSha256 });
    const artifact = source.retainedArtifact;
    artifact.copyPath = path.join(root, 'lifecycle-artifacts', kind, artifact.sourcePath);
    const file = kind === 'theme' ? path.join(artifact.copyPath, 'index.html') : artifact.copyPath;
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `Synthetic retained ${kind} fixture.`);
    artifact.manifest = artifactManifest(artifact.copyPath);
    cases.push({ ...evaluateVersionLifecycle(kind, source), observations: source });
    if (kind === 'image') {
      const bind = { ...boundFixture(kind, source), cliBin: o.cliBin, cliBinSha256: o.binSha256, candidateMode: true };
      // Actual 2026-10-30 raw sidecars use this DTO: run/path are outer bindings, hash is cliBinSha256.
      assert(!Object.hasOwn(bind, 'runId') && !Object.hasOwn(bind, 'evidenceDir') && !Object.hasOwn(bind, 'binSha256'));
      cases.push({ ...evaluateVersionLifecycle('image-bind', bind), observations: bind });
    }
  }
  for (const leaf of cases) assert.equal(leaf.status, 'PASS', leaf.reason);
  const save = (items, file) => {
    const previous = process.env.FREELOG_TEST_RUN_ID;
    process.env.FREELOG_TEST_RUN_ID = o.runId;
    try {
      writeSuiteCases(items, file);
    } finally {
      if (previous === undefined) delete process.env.FREELOG_TEST_RUN_ID;
      else process.env.FREELOG_TEST_RUN_ID = previous;
    }
  };
  const suiteFile = path.join(root, 'verify-theme-image-full-lifecycle.mjs.json');
  save(cases, suiteFile);
  for (const kind of ['theme', 'image']) {
    const loaded = loadConsoleRoundtripPrerequisite({ evidenceDir: root, runId: o.runId, installed: o, kind });
    o.prerequisites[kind] = { resourceId: loaded.source.resourceId, prerequisite: loaded.prerequisite };
  }
  const collection = { ...evaluateCollectionLifecycleCase('COLLECTION.LIFECYCLE.FIRST_UPDATE', o), observations: o };
  assert.equal(collection.status, 'PASS', collection.reason);
  save([collection], path.join(root, 'verify-collection-lifecycle.mjs.json'));
  return { root, o, cases, collection, suiteFile, save, load: () => loadExhibitSources(root, o.runId, o) };
}

test('exhibit accepts actual version/bind DTO shape and collection canonical raw/manifest bindings', async (t) => {
  const f = await prerequisites(t),
    loaded = f.load();
  assert.equal(
    loaded.image.resourceId,
    f.cases.find((c) => c.observations.kind === 'image-bind').observations.resourceId,
  );
  assert.equal(loaded.collection.resourceId, f.o.collectionIdentity.resourceId);
});

test('exhibit source loader retains cross-run/bin/raw/hash/assertion/manifest rejection', async (t) => {
  const f = await prerequisites(t);
  const bind = f.cases.find((c) => c.observations.kind === 'image-bind');
  assert.throws(() => loadExhibitSources(f.root, 'different-run', f.o));
  assert.throws(() => loadExhibitSources(f.root, f.o.runId, { ...f.o, binSha256: '0'.repeat(64) }));
  for (const mutate of [
    (leaf) => {
      leaf.observations.cliBinSha256 = '0'.repeat(64);
    },
    (leaf) => {
      leaf.assertions.pop();
    },
    (leaf) => {
      leaf.observations.kind = 'theme-bind';
    },
  ]) {
    const original = structuredClone(bind);
    mutate(bind);
    f.save(f.cases, f.suiteFile); // Even recomputing raw hash cannot legitimize the changed assertion/identity.
    assert.throws(f.load);
    Object.assign(bind, original);
  }
  f.save(f.cases, f.suiteFile);
  const suite = JSON.parse(readFileSync(f.suiteFile, 'utf8'));
  suite.cases.find((c) => c.id === bind.id).evidenceRef.sha256 = '0'.repeat(64);
  writeFileSync(f.suiteFile, JSON.stringify(suite));
  assert.throws(f.load);
  f.save(f.cases, f.suiteFile);
  f.collection.assertions.pop();
  f.save([f.collection], path.join(f.root, 'verify-collection-lifecycle.mjs.json'));
  assert.throws(f.load, 'Rehashed collection evidence still requires full source-recomputed assertions.');
  f.collection.assertions = evaluateCollectionLifecycleCase('COLLECTION.LIFECYCLE.FIRST_UPDATE', f.o).assertions;
  f.save([f.collection], path.join(f.root, 'verify-collection-lifecycle.mjs.json'));
  const rawFile = JSON.parse(readFileSync(f.suiteFile, 'utf8')).cases.find((c) => c.id === bind.id).evidenceRef.path;
  writeFileSync(rawFile, 'changed raw');
  assert.throws(f.load);
  f.save(f.cases, f.suiteFile);
  writeFileSync(
    f.cases.find((c) => c.observations.kind === 'image').observations.retainedArtifact.copyPath,
    'changed artifact',
  );
  assert.throws(f.load);
});

test('SDK failures persist safe envelope/HTTP diagnostics and stop the successor branch', async (t) => {
  assert.equal(typeof runtime.installLifecycleReader, 'function');
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-lifecycle-read-control-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const secret = 'private-sentinel-never-record';
  for (const kind of ['envelope', 'http', 'projection']) {
    let guard,
      successor = 0;
    const sdk = {
      FUtil: {
        Axios: {
          defaults: {},
          interceptors: {
            request: {
              use(fn) {
                guard = fn;
              },
            },
          },
        },
      },
    };
    const file = path.join(root, `${kind}.json`),
      context = {
        budget: createConsoleRoundtripBudget(),
        observations: { reads: [] },
        persist() {
          writeFileSync(file, JSON.stringify(this.observations));
        },
      };
    runtime.installLifecycleReader(context, sdk, [secret]);
    const run = async () => {
      guard({ method: 'get', url: '/v2/storages/buckets/control/objects', params: { skip: 0, limit: 50 } });
      if (kind === 'envelope') return { ret: 1, errCode: 9001, msg: `Denied ${secret}`, data: null };
      if (kind === 'projection') return { ret: 0, errCode: 0, data: null };
      throw Object.assign(new Error(`Unsafe ${secret}`), {
        name: 'AxiosError',
        code: 'ERR_BAD_REQUEST',
        config: { headers: { authorization: secret } },
        response: { status: 401, data: { ret: 1, errCode: 401, msg: `Denied ${secret}` }, headers: { cookie: secret } },
      });
    };
    const label = kind === 'projection' ? 'primary-owner' : kind;
    await assert.rejects(async () => {
      await context.read(label, run);
      successor++;
    }, /Independent SDK read failed/u);
    assert.equal(successor, 0);
    const text = readFileSync(file, 'utf8'),
      read = JSON.parse(text).reads[0];
    assert.equal(text.includes(secret), false);
    assert(!text.includes('headers') && !text.includes('config') && !text.includes('Unsafe'));
    assert.equal(read.state, 'FAILED');
    assert(Number.isFinite(Date.parse(read.finishedAt)));
    assert.equal(
      read.failure.kind,
      kind === 'http' ? 'http' : kind === 'projection' ? 'data-projection' : 'api-envelope',
    );
    assert.equal(read.failure.httpStatus, kind === 'http' ? 401 : null);
    assert.equal(read.envelope.ret, kind === 'projection' ? 0 : 1);
    assert.equal(read.envelope.errCode, kind === 'http' ? 401 : kind === 'projection' ? 0 : 9001);
    assert.deepEqual(read.request.params, { skip: 0, limit: 50 });
  }
});

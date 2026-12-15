import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  formManifest,
  formGroups,
  formNames,
  formSpec,
  formDraftPath,
  formInitialEntries,
  formFixture,
  formExpectedRequestStages,
  formRouteAllowed,
  evaluateCollectionForm,
  validateCollectionFormScenario,
  validateCollectionFormFiles,
  expectedWorkingForm,
  publishedForm,
  publishedAuth,
  formHash,
  collectionFormCases,
} from '../acceptance/collection-form-evidence.mjs';
import { createFormModel } from '../acceptance/collection-form-model.mjs';
import { syntheticCollectionForm } from './fixtures/collection-form.mjs';
import { cleanupWorkspace } from '../acceptance/cleanup.mjs';
const copy = (value) => structuredClone(value);
const mutateDraft = (scene, change) => {
  const row = scene.after.find((item) => item.path === formDraftPath),
    draft = JSON.parse(Buffer.from(row.bytes, 'base64'));
  change(draft);
  row.bytes = Buffer.from(`${JSON.stringify(draft, null, 2)}\n`).toString('base64');
};

test('F117 fixed input set has unique ids/names and exact independent family counts', () => {
  assert.equal(formManifest.length, 117);
  assert.equal(new Set(formManifest.map((row) => row.id)).size, 117);
  assert.equal(new Set(formNames).size, 117);
  assert.deepEqual(formGroups, { V: 17, X: 30, K: 20, S: 21, I: 6, M: 6, D: 13, P: 4 });
  assert.equal(formManifest.filter((row) => row.operation === 'edit').length, 113);
  assert.equal(collectionFormCases[0].assertionIds.length, 118);
});
test('all synthetic controls validate, without being installed evidence or relaxing raw/leaf limits', () => {
  const observed = syntheticCollectionForm(),
    result = evaluateCollectionForm(observed);
  assert.equal(result.status, 'PASS', result.reason);
  assert.ok(
    Buffer.byteLength(JSON.stringify(observed, null, 2)) < 5_000_000,
    'Full leaf exceeds unchanged 5MB limit; split fixed leaf instead.',
  );
  for (const scene of observed.scenarios) assert.ok(Buffer.byteLength(JSON.stringify(scene, null, 2)) < 2_000_000);
});
test('form failures require all four exact public fields and retain their fixed outcome', () => {
  const observed = syntheticCollectionForm();
  assert.equal(evaluateCollectionForm(observed).status, 'PASS');
  const scene = observed.scenarios.find((item) => item.stages[0].result.status !== 0);
  const original = scene.stages[0].result.stdout;
  for (const mutate of [
    (output) => {
      delete output.category;
    },
    (output) => {
      output.outcome = 'unknown';
    },
    (output) => {
      output.unapproved = true;
    },
  ]) {
    const output = JSON.parse(original);
    mutate(output);
    scene.stages[0].result.stdout = JSON.stringify(output) + '\n';
    assert.throws(() => validateCollectionFormScenario(scene, scene.name, observed), /controlled error differs/u);
  }
});
test('every fixed scene rejects eight independent output/wire/local-state corruptions despite self-reported PASS', () => {
  const observed = syntheticCollectionForm();
  assert.equal(evaluateCollectionForm(observed).status, 'PASS');
  const corruptions = [
    (scene) => {
      scene.stages[0].result.status = 7;
    },
    (scene) => {
      scene.stages[0].argv.push('--unapproved');
    },
    (scene) => {
      scene.requests.push({
        method: 'PUT',
        path: '/v2/resources/catalogue/local_collection',
        body: {},
        response: { ret: 0, errCode: 0, data: {} },
      });
    },
    (scene) => {
      scene.candidate.runId = 'wrong-run';
    },
    (scene) => {
      scene.after.find((row) => row.path === '.freelog/2.json').bytes = 'AA==';
    },
    (scene) => {
      mutateDraft(scene, (draft) => {
        draft.baseline.description = 'different';
      });
    },
    (scene) => {
      mutateDraft(scene, (draft) => {
        draft.authExcludedItems = [];
        draft.authState = 'unknown';
      });
    },
    (scene) => {
      scene.homeAfter.push({ path: 'native-secret', kind: 'file', bytes: 'AA==' });
    },
  ];
  for (let index = 0; index < observed.scenarios.length; index++) {
    const original = observed.scenarios[index];
    for (const [number, corrupt] of corruptions.entries()) {
      observed.scenarios[index] = copy(original);
      corrupt(observed.scenarios[index]);
      observed.status = 'PASS';
      assert.throws(
        () => validateCollectionFormScenario(observed.scenarios[index], original.name, observed),
        `${original.name}/${number} own scene must reject`,
      );
    }
    observed.scenarios[index] = original;
  }
});
test('complete lifecycle independently fixes baseline, working form, original keys, auth and no-version semantics', () => {
  const first = formSpec('first-pull-show-export');
  assert.equal(
    formExpectedRequestStages(first.name)
      .flat()
      .some((row) => row.path.includes('/versions/')),
    false,
  );
  assert.deepEqual(publishedForm(first.name).inputs, []);
  assert.deepEqual(expectedWorkingForm(first.name).inputs, [{ key: 'artist', value: '' }]);
  assert.deepEqual(publishedAuth(first.name), []);
  const published = expectedWorkingForm('published-pull-show-export');
  assert.equal(published.options[0].key, 'caption');
  assert.equal(published.options[1].key, 'language');
  assert.equal(publishedAuth('published-pull-show-export')[0].excludedValue, 'published_contract');
  for (const name of ['new-system-field-only-in-working-form', 'retired-system-field-preserved-in-baseline']) {
    const baseline = publishedForm(name),
      working = expectedWorkingForm(name);
    assert.notEqual(formHash(JSON.stringify(baseline)), formHash(JSON.stringify(working)));
    assert.deepEqual(working.inputs.at(-1), { key: 'artist', value: '' });
  }
  assert.equal(publishedForm('retired-system-field-preserved-in-baseline').inputs[0].value.length, 520);
});
test('fixed model dispatch is independent of expected sequencing and cannot publish or query browser drafts', () => {
  for (const name of formNames) {
    const model = createFormModel(name),
      before = copy(model.state);
    for (const request of formExpectedRequestStages(name).flat())
      assert.deepEqual(model.dispatch(request.method, request.path, null), request.response, name);
    assert.deepEqual(model.errors, [], name);
    assert.deepEqual(model.state, before, name);
  }
  for (const [method, route] of [
    ['POST', '/v2/contracts'],
    ['PUT', '/v2/resources/catalogue/local_collection'],
    ['GET', '/v2/resources/other_collection?isLoadLatestVersionInfo=1&isLoadPolicyInfo=1'],
    ['GET', '/v2/resources/local_collection/versions/drafts'],
    ['GET', '/v2/resources/attrs/getInfoByKey?key=artist&key=artist'],
    ['GET', '/v2/storages/files/info'],
    ['GET', 'https://api.devfreelog.com/v2/storages/files/info?resourceTypeCode=CT001'],
  ])
    assert.equal(formRouteAllowed(method, route), false);
});
test('oracle refuses unknown output fields, option key rewrite omissions and timestamp/protected-state corruption', () => {
  const base = syntheticCollectionForm();
  for (const change of [
    (o) => {
      o.scenarios[0].stages[0].result.stdout = '{}\n';
    },
    (o) => {
      mutateDraft(
        o.scenarios.find((scene) => scene.name === 'option-normalize-1'),
        (draft) => {
          draft.form.options[0].key = 'theme';
        },
      );
    },
    (o) => {
      mutateDraft(o.scenarios[0], (draft) => {
        draft.updatedAt = '2020-01-01T00:00:00.000Z';
      });
    },
    (o) => {
      o.scenarios[0].remoteAfter.protected.catalogue = [];
    },
    (o) => {
      o.scenarios[0].stages[0].trace += '{"schemaVersion":1,"event":"blocked","kind":"fetch"}\n';
    },
    (o) => {
      o.scenarios[0].before = formInitialEntries('first-pull-show-export');
    },
    (o) => {
      o.scenarios[1].cwd = o.scenarios[0].cwd;
    },
    (o) => {
      o.scenarios.pop();
    },
  ]) {
    const value = copy(base);
    change(value);
    assert.equal(evaluateCollectionForm(value).status, 'FAIL');
  }
});
test('metadata M6 failure shape is really present on the fixed SDK response line', () => {
  assert.equal(formFixture('metadata-failed-envelope').metadata.ret, 1);
  assert.deepEqual(formFixture('metadata-missing-list').metadata.data, {});
  assert.equal(formFixture('metadata-duplicate-key').metadata.data.metaInfoArray.length, 3);
  assert.equal(formFixture('metadata-bad-mode').metadata.data.metaInfoArray[1].insertMode, 3);
  assert.equal(formFixture('metadata-definition-key').definition.data.key, 'wrong_field');
  assert.equal(formFixture('metadata-format-99').definition.data.format, 99);
});
test('raw form evidence requires exact unique canonical files and recomputed hash/content', () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-form-oracle-')));
  try {
    const observed = syntheticCollectionForm(root);
    for (const [index, scene] of observed.scenarios.entries()) {
      const file = path.join(root, `scene-${index}.json`),
        original = `${JSON.stringify(scene, null, 2)}\n`;
      writeFileSync(file, original, { flag: 'wx' });
      scene.evidenceRef = { path: file, sha256: formHash(original) };
    }
    validateCollectionFormFiles(observed);
    const first = observed.scenarios[0],
      ref = copy(first.evidenceRef),
      original = readFileSync(ref.path);
    first.evidenceRef.sha256 = 'b'.repeat(64);
    assert.throws(() => validateCollectionFormFiles(observed));
    first.evidenceRef = copy(ref);
    const forged = JSON.parse(original);
    forged.stages[0].result.status = 0;
    forged.stages[0].result.stdout = '{}\n';
    const forgedBytes = JSON.stringify(forged);
    writeFileSync(ref.path, forgedBytes);
    first.evidenceRef.sha256 = formHash(forgedBytes);
    assert.throws(() => validateCollectionFormFiles(observed));
    writeFileSync(ref.path, original);
    first.evidenceRef = copy(ref);
    observed.scenarios[1].evidenceRef = copy(ref);
    assert.throws(() => validateCollectionFormFiles(observed));
  } finally {
    cleanupWorkspace(root, { success: true, prefixes: ['freelog-form-oracle-'] });
  }
});
test('registered F nested protocol reopens actual raw/bin and refuses relabelled or rehashed corrupt evidence', async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-form-oracle-')));
  try {
    // Expose the existing private validator in an isolated module; do not replace any production check.
    const at = new URL('../acceptance/protocol.mjs', import.meta.url);
    const source = readFileSync(at, 'utf8').replace(
      /from '(\.[^']+)'/gu,
      (_, relative) => `from '${new URL(relative, at).href}'`,
    );
    const validate = (
      await import(
        `data:text/javascript;base64,${Buffer.from(source + '\nexport {validateProductTrace};').toString('base64')}`
      )
    ).validateProductTrace;
    const observed = syntheticCollectionForm(root);
    observed.cliBin = path.join(root, 'node_modules', '@freelog', 'cli', 'dist', 'bin', 'index.js');
    mkdirSync(path.dirname(observed.cliBin), { recursive: true });
    writeFileSync(observed.cliBin, '// synthetic protocol control only; never executed\n');
    observed.binSha256 = formHash(readFileSync(observed.cliBin));
    const rewrite = (scene) => {
      const { evidenceRef, ...raw } = scene,
        original = `${JSON.stringify(raw, null, 2)}\n`;
      assert.ok(Buffer.byteLength(original) <= 2_000_000);
      writeFileSync(evidenceRef.path, original);
      evidenceRef.sha256 = formHash(original);
    };
    for (const [index, scene] of observed.scenarios.entries()) {
      scene.candidate = { runId: observed.runId, cliBin: observed.cliBin, binSha256: observed.binSha256 };
      scene.evidenceRef = { path: path.join(root, `raw-${index}.json`), sha256: '' };
      rewrite(scene);
    }
    const result = evaluateCollectionForm(observed);
    assert.equal(result.status, 'PASS', result.reason);
    const outer = path.join(root, 'outer.json'),
      save = () => {
        const original = `${JSON.stringify({ schemaVersion: 1, runId: observed.runId, caseId: result.id, assertions: result.assertions, observations: observed }, null, 2)}\n`;
        assert.ok(Buffer.byteLength(original) <= 5_000_000, 'Writer wrapper must preserve the existing five MB bound.');
        writeFileSync(outer, original);
        result.evidenceRef = { runId: observed.runId, path: outer, sha256: formHash(original) };
      };
    const report = {
      runId: observed.runId,
      cliBin: observed.cliBin,
      evidenceDir: root,
      startedAt: observed.startedAt,
      finishedAt: observed.finishedAt,
    };
    save();
    assert.doesNotThrow(() => validate(result, report));
    observed.binSha256 = '0'.repeat(64);
    save();
    assert.throws(() => validate(result, report), /SOURCE_CASE_EVIDENCE/u);
    observed.binSha256 = formHash(readFileSync(observed.cliBin));
    save();
    assert.throws(() => validate(result, { ...report, runId: 'wrong-run' }), /Missing run-bound product evidence/u);
    assert.throws(() => validate(result, { ...report, startedAt: new Date().toISOString() }), /SOURCE_CASE_EVIDENCE/u);
    const first = observed.scenarios[0],
      ref = copy(first.evidenceRef),
      before = copy(first.after);
    first.evidenceRef = copy(observed.scenarios[1].evidenceRef);
    save();
    assert.throws(() => validate(result, report), /SOURCE_CASE_EVIDENCE/u);
    first.evidenceRef = ref;
    mutateDraft(first, (draft) => {
      draft.baseline.description = 'forged even with updated raw and wrapper hashes';
    });
    rewrite(first);
    save();
    assert.throws(() => validate(result, report), /SOURCE_CASE_EVIDENCE/u);
    first.after = before;
    rewrite(first);
    save();
    assert.doesNotThrow(() => validate(result, report));
    unlinkSync(first.evidenceRef.path);
    assert.throws(() => validate(result, report), /SOURCE_CASE_EVIDENCE/u);
  } finally {
    cleanupWorkspace(root, { success: true, prefixes: ['freelog-form-oracle-'] });
  }
});

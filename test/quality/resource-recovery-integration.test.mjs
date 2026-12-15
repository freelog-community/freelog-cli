/** Registration and protocol controls only; synthetic fixtures never approve an installed package. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { deliveryRules } from '../../scripts/release/delivery-contract.mjs';
import { acceptanceCatalog, acceptanceScripts } from '../acceptance/catalog.mjs';
import { evaluateResourceManagementMatrix } from '../acceptance/resource-management-matrix-evidence.mjs';
import { evaluateResourceRecovery } from '../acceptance/resource-recovery-evidence.mjs';
import { acceptanceScope } from '../run-final-acceptance.mjs';
import { resourceManagementMatrixObservationFixture } from './fixtures/resource-management-matrix.mjs';
import { resourceRecoveryObservationFixture } from './fixtures/resource-recovery.mjs';

const hash = (value) => createHash('sha256').update(value).digest('hex');
async function validator() {
  const location = new URL('../acceptance/protocol.mjs', import.meta.url);
  const source = readFileSync(location, 'utf8').replace(
    /from '(\.[^']+)'/gu,
    (_, relative) => `from '${new URL(relative, location).href}'`,
  );
  return (
    await import(
      `data:text/javascript;base64,${Buffer.from(`${source}\nexport {validateProductTrace};`).toString('base64')}`
    )
  ).validateProductTrace;
}
function fixture(t, management = false) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-resource-recovery-protocol-')));
  t.after(() => {
    assert.equal(path.dirname(root), realpathSync(tmpdir()));
    assert.ok(path.basename(root).startsWith('freelog-resource-recovery-protocol-'));
    rmSync(root, { recursive: true });
  });
  const observed = management
    ? resourceManagementMatrixObservationFixture(root)
    : resourceRecoveryObservationFixture(root);
  const result = management ? evaluateResourceManagementMatrix(observed) : evaluateResourceRecovery(observed);
  assert.equal(result.status, 'PASS', result.reason);
  const file = path.join(root, 'outer.json');
  const save = () => {
    const bytes = JSON.stringify({
      schemaVersion: 1,
      runId: observed.runId,
      caseId: result.id,
      assertions: result.assertions,
      observations: observed,
    });
    writeFileSync(file, bytes);
    result.evidenceRef = { runId: observed.runId, path: file, sha256: hash(bytes) };
  };
  const rewriteScene = (scene) => {
    const { evidenceRef, ...raw } = scene,
      bytes = JSON.stringify(raw);
    writeFileSync(evidenceRef.path, bytes);
    evidenceRef.sha256 = hash(bytes);
  };
  save();
  return {
    observed,
    result,
    file,
    save,
    rewriteScene,
    report: {
      runId: observed.runId,
      evidenceDir: root,
      cliBin: observed.cliBin,
      startedAt: observed.startedAt,
      finishedAt: observed.finishedAt,
    },
  };
}
test('single-resource recovery has one registered producer and mapped designs, preserving all seven gaps', () => {
  const matches = acceptanceCatalog.filter((item) => item.id === 'RESOURCE.RECOVERY.INSTALLED_MATRIX');
  assert.equal(matches.length, 1);
  const leaf = matches[0];
  assert.equal(leaf.script, 'verify-resource-recovery.mjs');
  assert.equal(leaf.required, true);
  assert.equal(leaf.assertionIds.length, 44);
  assert.equal(acceptanceScripts().filter((script) => script === leaf.script).length, 1);
  assert.equal(acceptanceCatalog.filter((item) => item.gap && !item.retired).length, 7);
  const rule = deliveryRules.find((item) => item.id === leaf.parentRule);
  assert.ok(rule.caseIds.includes(leaf.id));
  for (const ref of leaf.designRefs) assert.ok(rule.designPaths.includes(ref.path));
  assert.deepEqual(acceptanceScope('resource-recovery'), {
    scope: 'resource-recovery',
    scripts: ['verify-resource-recovery.mjs'],
    needsTty: false,
  });
});
test('management matrix is registered/mapped and the actual protocol validates complete original observations', async (t) => {
  const leaf = acceptanceCatalog.find((item) => item.id === 'RESOURCE.MANAGEMENT.INSTALLED_MATRIX');
  assert.ok(leaf);
  assert.equal(leaf.assertionIds.length, 57);
  assert.equal(leaf.script, 'verify-resource-management-matrix.mjs');
  const rule = deliveryRules.find((item) => item.id === leaf.parentRule);
  assert.ok(rule.caseIds.includes(leaf.id));
  for (const ref of leaf.designRefs) assert.ok(rule.designPaths.includes(ref.path));
  assert.deepEqual(acceptanceScope('resource-management'), {
    scope: 'resource-management',
    scripts: [leaf.script],
    needsTty: false,
  });
  const validate = await validator(),
    f = fixture(t, true);
  assert.doesNotThrow(() => validate(f.result, f.report));
});
test('management raw hashes cannot hide changed requests, remote state, files or run bindings', async (t) => {
  const validate = await validator();
  for (const change of [
    (f) => {
      f.observed.scenarios[0].requests.push({ method: 'POST', path: '/forbidden', body: {} });
      f.rewriteScene(f.observed.scenarios[0]);
    },
    (f) => {
      f.observed.scenarios[0].after = [];
      f.rewriteScene(f.observed.scenarios[0]);
    },
    (f) => {
      f.observed.scenarios[0].remoteAfter = {};
      f.rewriteScene(f.observed.scenarios[0]);
    },
    (f) => {
      f.observed.scenarios.pop();
    },
    (f) => {
      f.observed.binSha256 = 'f'.repeat(64);
    },
    (f) => {
      f.report.finishedAt = f.observed.startedAt;
    },
    (f) => {
      f.result.assertions = f.result.assertions.map(({ id }) => ({ id, passed: true, expected: true, actual: true }));
    },
  ]) {
    const f = fixture(t, true);
    change(f);
    f.save();
    assert.throws(() => validate(f.result, f.report), /SOURCE_CASE_EVIDENCE/u);
  }
});
test('actual semantic/raw-file protocol branch accepts a full synthetic control', async (t) => {
  const validate = await validator(),
    f = fixture(t);
  assert.doesNotThrow(() => validate(f.result, f.report));
});
test('rewritten summary/hashes cannot conceal changed resource recovery outcomes', async (t) => {
  const validate = await validator();
  for (const change of [
    (f) => {
      f.observed.scenarios[0].result.status = 1;
      f.rewriteScene(f.observed.scenarios[0]);
    },
    (f) => {
      const scene = f.observed.scenarios.find((item) => item.name === 'sending-apply');
      scene.requests.push({ method: 'POST', path: '/v2/resources/versions', body: {} });
      f.rewriteScene(scene);
    },
    (f) => {
      f.observed.scenarios[1].after = [];
      f.rewriteScene(f.observed.scenarios[1]);
    },
    (f) => {
      f.observed.scenarios.pop();
    },
    (f) => {
      f.result.assertions = f.result.assertions.map(({ id }) => ({ id, passed: true, expected: true, actual: true }));
    },
    (f) => {
      f.report.finishedAt = f.observed.startedAt;
    },
    (f) => {
      f.observed.binSha256 = 'f'.repeat(64);
    },
  ]) {
    const f = fixture(t);
    change(f);
    f.save();
    assert.throws(() => validate(f.result, f.report), /SOURCE_CASE_EVIDENCE/u);
  }
});
test('a reference for another run is rejected before trusting the source observations', async (t) => {
  const validate = await validator(),
    f = fixture(t);
  f.observed.runId = 'another-run';
  f.save();
  assert.throws(
    () => validate(f.result, f.report),
    /^Error: Missing run-bound product evidence: RESOURCE\.RECOVERY\.INSTALLED_MATRIX$/u,
  );
});
test('original scenario, outer file and installed bin remain required after matching summary construction', async (t) => {
  const validate = await validator();
  for (const change of [
    (f) => rmSync(f.file),
    (f) => writeFileSync(f.file, '{}'),
    (f) => rmSync(f.observed.scenarios[0].evidenceRef.path),
    (f) => writeFileSync(f.observed.scenarios[1].evidenceRef.path, '{}'),
    (f) => writeFileSync(f.observed.cliBin, '// replaced'),
  ]) {
    const f = fixture(t);
    change(f);
    assert.throws(() => validate(f.result, f.report), /evidence|SOURCE_CASE_EVIDENCE/u);
  }
});

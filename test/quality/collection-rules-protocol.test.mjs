/** C05 source contract and hostile evidence controls; fixtures never approve a candidate. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { deliveryRules } from '../../scripts/release/delivery-contract.mjs';
import { acceptanceCatalog } from '../acceptance/catalog.mjs';
import { rulesRouteAllowed } from '../acceptance/collection-rules-control.mjs';
import {
  collectionRulesCases,
  evaluateCollectionRules,
  rulesCommand,
  rulesEntries,
  rulesExpectedRequests,
  rulesExpectedResult,
  rulesHash,
  rulesIsTty,
  rulesModel,
  rulesNames,
  rulesPayload,
  rulesTtySteps,
  validateCollectionRulesFiles,
} from '../acceptance/collection-rules-evidence.mjs';
import { acceptanceScope } from '../run-final-acceptance.mjs';

test('C05 installed rules matrix is registered without deleting the seven parent gaps', () => {
  const leaf = acceptanceCatalog.find((item) => item.id === 'COLLECTION.RULES.INSTALLED_MATRIX');
  assert.ok(leaf, 'C05 installed producer is missing');
  assert.equal(leaf.script, 'verify-collection-rules.mjs');
  assert.equal(leaf.scenarioRules.length, 51);
  assert.equal(leaf.assertionIds.length, 52);
  assert.equal(acceptanceCatalog.filter((item) => item.gap && !item.retired).length, 7);
  assert.deepEqual(acceptanceScope('collection-rules'), {
    scope: 'collection-rules',
    scripts: ['verify-collection-rules.mjs'],
    needsTty: true,
  });
  assert.ok(deliveryRules.find((rule) => rule.id === leaf.parentRule).caseIds.includes(leaf.id));
});

async function validator() {
  const at = new URL('../acceptance/protocol.mjs', import.meta.url);
  const source = readFileSync(at, 'utf8').replace(
    /from '(\.[^']+)'/gu,
    (_, relative) => `from '${new URL(relative, at).href}'`,
  );
  return (
    await import(
      `data:text/javascript;base64,${Buffer.from(source + '\nexport {validateProductTrace};').toString('base64')}`
    )
  ).validateProductTrace;
}
function fixture(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-c05-protocol-')));
  t.after(() => {
    assert.equal(path.dirname(realpathSync(root)), realpathSync(tmpdir()));
    assert.ok(path.basename(root).startsWith('freelog-c05-protocol-'));
    rmSync(root, { recursive: true, force: false });
  });
  const cliBin = path.join(root, 'node_modules', '@freelog', 'cli', 'dist', 'bin', 'index.js');
  mkdirSync(path.dirname(cliBin), { recursive: true });
  writeFileSync(cliBin, '// SYNTHETIC VALIDATOR CONTROL; NEVER EXECUTED\n');
  const begin = Date.now() - 20_000,
    at = (offset) => new Date(begin + offset).toISOString();
  const observations = {
    runId: 'synthetic-c05-control',
    evidenceDir: root,
    cliBin,
    packageName: '@freelog/cli',
    version: '0.5.8',
    binSha256: rulesHash(readFileSync(cliBin)),
    platform: process.platform,
    nodeVersion: process.version,
    startedAt: at(0),
    finishedAt: at(15000),
    apparatusErrors: [],
    scenarios: [],
  };
  const rewrite = (scene) => {
    const { evidenceRef, ...raw } = scene,
      bytes = JSON.stringify(raw) + '\n';
    writeFileSync(evidenceRef.path, bytes);
    evidenceRef.sha256 = rulesHash(bytes);
  };
  for (const [index, name] of rulesNames.entries()) {
    const requests = rulesExpectedRequests(name),
      scene = {
        name,
        cwd: path.join(root, `workspace-${name}`),
        controls: path.join(root, `controls-${name}`),
        candidate: { runId: observations.runId, cliBin: observations.cliBin, binSha256: observations.binSha256 },
        argv: rulesCommand(name),
        childPid: 1234 + index,
        startedAt: at(100 + index * 200),
        finishedAt: at(200 + index * 200),
        result: rulesExpectedResult(name),
        before: rulesEntries(name),
        after: rulesEntries(name),
        homeBefore: [],
        homeAfter: [],
        remoteBefore: rulesModel(name),
        remoteAfter: rulesModel(name, true),
        requests,
        apparatusErrors: [],
        trace: '',
        evidenceRef: { path: path.join(root, `raw-${name}.json`), sha256: '' },
      };
    const trace = [
      {
        schemaVersion: 1,
        event: 'ready',
        guard: 'collection-rules-local-v1',
        tty: { stdin: rulesIsTty(name), stdout: rulesIsTty(name), stderr: rulesIsTty(name) },
      },
      ...requests.map(({ method, path }) => ({ schemaVersion: 1, event: 'request', method, path })),
    ];
    if (rulesIsTty(name)) {
      const payload = rulesPayload(name),
        steps = rulesTtySteps(name),
        preview = `更新状态：${payload.serializeStatus === 1 ? '已完结' : '连载中'}\n自动收录：${payload.status === 1 ? (payload.conditionType === 1 ? '全部条件' : '任一条件') : '关闭'}\n规则数：${payload.filterConditions.length}\n确认写入？`;
      scene.result.stdout = preview + '\n已取消\n';
      scene.ttySteps = steps;
      scene.tty = {
        status: 1,
        signal: null,
        completed: true,
        stdout: scene.result.stdout,
        stderr: '',
        completedSteps: steps.length,
        matchedPrompts: steps.map((row) => row.expect),
      };
      trace.push(
        { schemaVersion: 1, event: 'stream', kind: 'stdout', bytes: Buffer.from(preview).toString('base64') },
        { schemaVersion: 1, event: 'stream', kind: 'stderr', bytes: Buffer.from('已取消\n').toString('base64') },
      );
    }
    trace.push({ schemaVersion: 1, event: 'finished' });
    scene.trace = trace.map(JSON.stringify).join('\n') + '\n';
    rewrite(scene);
    observations.scenarios.push(scene);
  }
  const result = evaluateCollectionRules(observations);
  assert.equal(result.status, 'PASS', result.reason);
  validateCollectionRulesFiles(observations);
  const file = path.join(root, 'outer.json');
  const save = () => {
    const bytes =
      JSON.stringify({
        schemaVersion: 1,
        runId: observations.runId,
        caseId: result.id,
        assertions: result.assertions,
        observations,
      }) + '\n';
    writeFileSync(file, bytes);
    result.evidenceRef = { runId: observations.runId, path: file, sha256: rulesHash(bytes) };
  };
  save();
  return {
    observations,
    result,
    save,
    rewrite,
    report: {
      runId: observations.runId,
      evidenceDir: root,
      cliBin,
      startedAt: observations.startedAt,
      finishedAt: observations.finishedAt,
    },
  };
}
test('synthetic C05 positive traverses actual nested raw and semantic protocol, not candidate approval', async (t) => {
  const f = fixture(t),
    validate = await validator();
  assert.doesNotThrow(() => validate(f.result, f.report));
});
for (const [name, mutate] of [
  ...['serialize-completed', 'serialize-serial'].map((transition) => [
    `${transition}-silently-keeps-auto`,
    (f) => {
      const s = f.observations.scenarios.find((scene) => scene.name === transition);
      s.requests.find((request) => request.method === 'POST').body.status = 1;
      s.remoteAfter.rules.status = 1;
      const result = JSON.parse(s.result.stdout);
      result.status = 1;
      s.result.stdout = `${JSON.stringify(result, null, 2)}\n`;
      f.rewrite(s);
    },
  ]),
  [
    'post-body',
    (f) => {
      const s = f.observations.scenarios[9];
      s.requests.find((r) => r.method === 'POST').body.filterConditions[1].value = 'wrong/prefix';
      f.rewrite(s);
    },
  ],
  [
    'false-success',
    (f) => {
      const s = f.observations.scenarios[20];
      s.result.status = 0;
      f.rewrite(s);
    },
  ],
  [
    'replay',
    (f) => {
      const s = f.observations.scenarios[23];
      s.requests.push(structuredClone(s.requests.at(-1)));
      f.rewrite(s);
    },
  ],
  [
    'local-byte',
    (f) => {
      const s = f.observations.scenarios[6];
      s.after.find((e) => e.path === 'keep.bin').bytes = 'AA==';
      f.rewrite(s);
    },
  ],
  [
    'home-write',
    (f) => {
      const s = f.observations.scenarios[6];
      s.homeAfter = [{ path: 'unexpected', kind: 'file', bytes: 'AA==' }];
      f.rewrite(s);
    },
  ],
  [
    'remote-state',
    (f) => {
      const s = f.observations.scenarios[8];
      s.remoteAfter.rules.filterConditions = [];
      f.rewrite(s);
    },
  ],
  [
    'missing-page',
    (f) => {
      const s = f.observations.scenarios[18];
      s.requests = s.requests.filter((r) => !r.path.includes('skip=100'));
      f.rewrite(s);
    },
  ],
  [
    'signal',
    (f) => {
      const s = f.observations.scenarios[0];
      s.result.signal = 'SIGTERM';
      f.rewrite(s);
    },
  ],
  [
    'hidden-transport',
    (f) => {
      const s = f.observations.scenarios[0];
      s.trace += '{"schemaVersion":1,"event":"blocked"}\n';
      f.rewrite(s);
    },
  ],
  ['missing-raw', (f) => unlinkSync(f.observations.scenarios[0].evidenceRef.path)],
  [
    'wrong-bin',
    (f) => {
      f.observations.binSha256 = '0'.repeat(64);
    },
  ],
  [
    'old-window',
    (f) => {
      f.report.startedAt = new Date().toISOString();
    },
  ],
  [
    'missing-scene',
    (f) => {
      f.observations.scenarios.pop();
    },
  ],
  [
    'tty-yes',
    (f) => {
      const s = f.observations.scenarios.find((s) => rulesIsTty(s.name));
      s.argv.push('--yes');
      f.rewrite(s);
    },
  ],
  [
    'tty-no-steps',
    (f) => {
      const s = f.observations.scenarios.find((s) => rulesIsTty(s.name));
      s.tty.completedSteps = 0;
      f.rewrite(s);
    },
  ],
  [
    'tty-default-yes',
    (f) => {
      const s = f.observations.scenarios.find((s) => rulesIsTty(s.name));
      s.ttySteps[0].send = '\r';
      f.rewrite(s);
    },
  ],
  [
    'tty-fake-terminal',
    (f) => {
      const s = f.observations.scenarios.find((s) => rulesIsTty(s.name));
      s.trace = s.trace.replace('"stdin":true', '"stdin":false');
      f.rewrite(s);
    },
  ],
  [
    'tty-cancel-post',
    (f) => {
      const s = f.observations.scenarios.find((s) => rulesIsTty(s.name));
      s.requests.push({
        method: 'POST',
        path: '/v2/resources/catalogue/local_collection/items/collectRules',
        body: rulesPayload(s.name),
        response: { ret: 0, errCode: 0, data: null },
      });
      f.rewrite(s);
    },
  ],
  [
    'missing-final-info',
    (f) => {
      const s = f.observations.scenarios.find((s) => s.name === 'auto-all'),
        post = s.requests.findIndex((r) => r.method === 'POST');
      s.requests.splice(post - 1, 1);
      f.rewrite(s);
    },
  ],
  [
    'missing-second-catalogue',
    (f) => {
      const s = f.observations.scenarios.find((s) => s.name === 'auto-all'),
        indices = s.requests.flatMap((r, i) => (r.path.includes('/drafts/local_collection/items?') ? [i] : []));
      s.requests.splice(indices.at(-1), 1);
      f.rewrite(s);
    },
  ],
  [
    'raw-other-run',
    (f) => {
      const s = f.observations.scenarios[0];
      s.candidate.runId = 'different';
      f.rewrite(s);
    },
  ],
  [
    'bad-ack-readback-rescue',
    (f) => {
      const s = f.observations.scenarios.find((s) => s.name === 'bad-ack');
      s.requests.push(structuredClone(s.requests[0]));
      s.result.status = 0;
      f.rewrite(s);
    },
  ],
])
  test(`claimed PASS and rewritten hashes cannot hide rules ${name}`, async (t) => {
    const f = fixture(t),
      validate = await validator();
    assert.doesNotThrow(() => validate(f.result, f.report));
    mutate(f);
    f.save();
    assert.throws(() => validate(f.result, f.report), /SOURCE_CASE_EVIDENCE/u);
  });
test('C05 routes accept exact source requests only, and expected wire objects never alias the oracle', () => {
  for (const name of rulesNames)
    for (const request of rulesExpectedRequests(name))
      assert.equal(rulesRouteAllowed(request.method, request.path), true, request.path);
  for (const [method, route] of [
    ['POST', '/v2/resources'],
    ['POST', '/v2/contracts'],
    ['GET', '/v2/resources/local_collection?token=bad'],
    ['POST', '/v2/resources/catalogues/drafts/local_collection/items'],
    ['GET', '/v2/resources/types/getInfoByCode?code=CT001'],
  ])
    assert.equal(rulesRouteAllowed(method, route), false);
  const before = rulesExpectedRequests('auto-all'),
    changed = rulesExpectedRequests('auto-all');
  changed.find((r) => r.method === 'POST').body.filterConditions[0].value = 'mutated';
  changed[0].response.data.serializeStatus = 0;
  assert.deepEqual(rulesExpectedRequests('auto-all'), before);
  const spec = readFileSync(
    new URL(
      '../../packages/cli/engineering/产品设计/PHASE/合集/测试/00-功能拓扑与证据驱动测试门禁.md',
      import.meta.url,
    ),
    'utf8',
  );
  for (const row of collectionRulesCases[0].scenarioRules)
    assert.ok(spec.includes(`| ${row.ruleId} | ${row.scenario} |`));
});

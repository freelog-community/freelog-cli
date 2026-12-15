/** Synthetic R89 semantic/evidence controls only; these fixtures do not approve a candidate. */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { expectedCliError, expectedCliExit } from '../acceptance/cli-failure-expectations.mjs';
import { tmpdir } from 'node:os';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import {
  readonlyNames,
  readonlySpecs,
  readonlySpec,
  readonlyCommand,
  readonlyError,
  readonlyEntries,
  readonlyExpectedRequests,
  readonlyRows,
  readonlyDetailResponse,
  readonlyTtySteps,
  readonlyTarget,
  readonlyRouteAllowed,
  readonlyHash,
  evaluateCollectionReadonly,
  validateCollectionReadonlyFiles,
} from '../acceptance/collection-readonly-evidence.mjs';
const copy = (value) => structuredClone(value);
let cachedFixture;
function fixture() {
  if (cachedFixture) return copy(cachedFixture);
  const root = path.join(tmpdir(), 'synthetic-readonly-only'),
    start = Date.now() - 100_000,
    at = (offset) => new Date(start + offset).toISOString();
  const observed = {
    runId: 'synthetic-r-oracle',
    evidenceDir: root,
    cliBin: path.join(root, 'node_modules', '@freelog', 'cli', 'dist', 'bin', 'index.js'),
    packageName: '@freelog/cli',
    version: '0.5.9',
    binSha256: 'b'.repeat(64),
    platform: process.platform,
    nodeVersion: process.version,
    startedAt: at(0),
    finishedAt: at(99_000),
    scenarios: [],
    apparatusErrors: [],
  };
  for (const [index, name] of readonlyNames.entries()) {
    const spec = readonlySpec(name),
      error = readonlyError(name),
      requests = readonlyExpectedRequests(name),
      before = readonlyEntries();
    let stdout = error
      ? JSON.stringify(expectedCliError(error, 'Synthetic safe message')) + '\n'
      : JSON.stringify(
          spec.detail
            ? readonlyDetailResponse(name).data
            : readonlyRows(name).slice(0, spec.all ? readonlyRows(name).length : Number(spec.limit)),
        ) + '\n';
    if (spec.unknown)
      stdout =
        '未识别 ' +
        (spec.unknown === 'status' ? '99' : spec.unknown === 'auth' ? '999' : 'FUTURE\\u001b[31m control\\u202e') +
        '\n';
    if (spec.tty)
      stdout = error
        ? '已取消读取全部分页\n'
        : readonlyRows(name)
            .slice(0, spec.all ? readonlyRows(name).length : spec.pageCount * Number(spec.limit))
            .map((row, rowIndex) =>
              spec.kind === 'log'
                ? `日志：本页第${spec.all ? rowIndex + 1 : (rowIndex % Number(spec.limit)) + 1}条（非ID）\n时间：${JSON.stringify(row.createDate)}；操作者：平台未提供\n影响对象："local_collection"\n操作：首次发布；对象/服务端记录：[]`
                : `合同：${JSON.stringify(row.contractId)}\n被授权方："buyer" "Buyer"\n标的："local_collection"；策略："policy_one" "Terms"\n合同状态：生效中\n授权状态：未获得授权（如需支付请在浏览器处理）\n创建："2026-10-01"；更新："2026-10-02"`,
            )
            .join('\n\n') + '\n';
    const result = {
      status: error ? expectedCliExit(error) : 0,
      signal: null,
      error: null,
      timedOut: false,
      stdout,
      stderr: '',
    };
    const scene = {
      name,
      cwd: path.join(tmpdir(), `freelog-collection-recovery-work-synthetic-${index}`),
      controls: path.join(tmpdir(), `freelog-collection-recovery-controls-synthetic-${index}`),
      candidate: { runId: observed.runId, cliBin: observed.cliBin, binSha256: observed.binSha256 },
      argv: readonlyCommand(name),
      childPid: index + 1200,
      startedAt: at(index * 1000 + 100),
      finishedAt: at(index * 1000 + 400),
      result,
      before,
      after: copy(before),
      homeBefore: [],
      homeAfter: [],
      remoteBefore: { target: readonlyTarget(name) },
      remoteAfter: { target: readonlyTarget(name) },
      requests,
      apparatusErrors: [],
      trace:
        [
          {
            schemaVersion: 1,
            event: 'ready',
            guard: 'collection-readonly-local-v1',
            terminal: { stdin: Boolean(spec.tty), stdout: Boolean(spec.tty), stderr: Boolean(spec.tty) },
          },
          ...requests.map(({ method, path }) => ({ schemaVersion: 1, event: 'request', method, path })),
          { schemaVersion: 1, event: 'finished' },
        ]
          .map(JSON.stringify)
          .join('\n') + '\n',
    };
    if (spec.tty) {
      const steps = readonlyTtySteps(name);
      scene.ttySteps = steps;
      scene.tty = {
        status: result.status,
        signal: null,
        stderr: '',
        stdout,
        completed: true,
        completedSteps: steps.length,
        matchedPrompts: steps.map((step) => step.expect),
      };
    }
    observed.scenarios.push(scene);
  }
  cachedFixture = observed;
  return copy(observed);
}
test('R89 source-fixed groups include independent page/row caps, exact typed filters and eight physical menu requirements', () => {
  assert.equal(readonlyNames.length, 89);
  assert.equal(new Set(readonlyNames).size, 89);
  assert.equal(readonlySpecs.filter((spec) => spec.tty).length, 8);
  const result = evaluateCollectionReadonly(fixture());
  assert.equal(result.status, 'PASS', result.reason);
  assert.equal(result.assertions.length, 90);
  for (const name of readonlyNames)
    for (const request of readonlyExpectedRequests(name))
      assert.equal(readonlyRouteAllowed(request.method, request.path), true, `${name}: ${request.path}`);
  for (const kind of ['log', 'contract']) {
    assert.equal(readonlyExpectedRequests(`${kind}-all-100-pages`).length, 101);
    assert.equal(readonlyExpectedRequests(`${kind}-all-101-pages`).length, 2);
    assert.equal(readonlyExpectedRequests(`${kind}-all-10001-rows`).length, 2);
    assert.equal(readonlyExpectedRequests(`${kind}-tty-all-cancel`).length, 1);
  }
});
for (const field of ['message', 'category']) {
  test(`readonly error protocol rejects invalid ${field} without deriving expected from actual`, () => {
    const observed = fixture();
    const name = readonlyNames.find((value) => readonlyError(value) && !readonlySpec(value).tty);
    const scene = observed.scenarios.find((item) => item.name === name);
    const output = JSON.parse(scene.result.stdout);
    output[field] = field === 'message' ? '' : 'rejected';
    scene.result.stdout = JSON.stringify(output) + '\n';
    const result = evaluateCollectionReadonly(observed);
    assert.equal(result.status, 'FAIL');
    assert.equal(result.assertions.find((item) => item.id === `readonly-${name}`)?.passed, false);
  });
}

test('read-only route whitelist blocks writes, unrelated principals, duplicate query keys and arbitrary detail paths', () => {
  for (const [method, raw] of [
    ['POST', '/v2/contracts'],
    ['PUT', '/v2/resources/local_collection'],
    ['GET', '/v2/contracts/other?isLoadPolicyInfo=1'],
    ['GET', '/v2/contracts?identityType=1&licensorId=other&skip=0&limit=2&order=desc'],
    ['GET', '/v2/contracts?identityType=1&licensorId=local_collection&skip=0&limit=2&order=desc&subjectType=4'],
    ['GET', '/v2/resources/local_collection?isLoadLatestVersionInfo=1&isLoadPolicyInfo=1&isLoadPolicyInfo=1'],
    ['GET', '//example.test/v2/contracts'],
  ])
    assert.equal(readonlyRouteAllowed(method, raw), false);
});
for (const [label, mutate] of [
  [
    'signal',
    (scene) => {
      scene.result.signal = 'SIGTERM';
    },
  ],
  [
    'timeout',
    (scene) => {
      scene.result.timedOut = true;
    },
  ],
  [
    'status',
    (scene) => {
      scene.result.status = scene.result.status ? 0 : 1;
    },
  ],
  [
    'state write',
    (scene) => {
      scene.after.find((entry) => entry.path === 'keep.bin').bytes = 'AA==';
    },
  ],
  [
    'home write',
    (scene) => {
      scene.homeAfter.push({ path: 'unexpected', kind: 'file', bytes: 'AA==' });
    },
  ],
  [
    'request',
    (scene) => {
      scene.requests.push(copy(scene.requests[0] ?? { method: 'POST', path: '/v2/contracts', body: {}, response: {} }));
    },
  ],
])
  test(`every R scene rejects ${label}`, () => {
    for (let index = 0; index < readonlyNames.length; index++) {
      const observed = fixture();
      mutate(observed.scenarios[index]);
      assert.equal(evaluateCollectionReadonly(observed).status, 'FAIL', readonlyNames[index]);
    }
  });
test('R JSON does not accept omitted same-version logs, guessed contract subject types or partial output on page failure', () => {
  for (const [name, output] of [
    ['log-same-version', [readonlyRows('log-same-version')[0]]],
    ['detail-type-4', { ...readonlyDetailResponse('detail-type-4').data, subjectType: 1 }],
    ['log-json-second-malformed', readonlyRows('log-json-second-malformed').slice(0, 2)],
  ]) {
    const observed = fixture();
    observed.scenarios.find((scene) => scene.name === name).result.stdout = JSON.stringify(output) + '\n';
    assert.equal(evaluateCollectionReadonly(observed).status, 'FAIL', name);
  }
});
test('R physical menu evidence cannot be replaced by piped stdout or incomplete input steps', () => {
  for (const spec of readonlySpecs.filter((spec) => spec.tty)) {
    const observed = fixture(),
      scene = observed.scenarios.find((item) => item.name === spec.name);
    scene.tty.completedSteps -= 1;
    assert.equal(evaluateCollectionReadonly(observed).status, 'FAIL');
    const other = fixture(),
      target = other.scenarios.find((item) => item.name === spec.name);
    target.trace = target.trace.replace('"stdin":true', '"stdin":false');
    assert.equal(evaluateCollectionReadonly(other).status, 'FAIL');
  }
});

test('R per-scene candidate and owned directory separation cannot be relabelled as another run/bin/workspace', () => {
  for (const mutate of [
    (scene) => {
      scene.candidate.runId = 'different-run';
    },
    (scene) => {
      scene.candidate.cliBin += '.other';
    },
    (scene) => {
      scene.candidate.binSha256 = '0'.repeat(64);
    },
  ]) {
    const observed = fixture();
    mutate(observed.scenarios[0]);
    assert.equal(evaluateCollectionReadonly(observed).status, 'FAIL');
  }
  const shared = fixture();
  shared.scenarios[1].cwd = shared.scenarios[0].cwd;
  assert.equal(evaluateCollectionReadonly(shared).status, 'FAIL');
  const swapped = fixture();
  [swapped.scenarios[0], swapped.scenarios[1]] = [swapped.scenarios[1], swapped.scenarios[0]];
  assert.equal(evaluateCollectionReadonly(swapped).status, 'FAIL');
});

test('R physical terminal must display every selected field and the actual unauthorized browser-payment explanation', () => {
  for (const [name, remove] of [
    ['log-tty-next-stop', '影响对象："local_collection"'],
    ['log-tty-all-confirm', '操作：首次发布；对象/服务端记录：[]'],
    ['contract-tty-next-stop', '授权状态：未获得授权（如需支付请在浏览器处理）'],
    ['contract-tty-all-confirm', '策略："policy_one" "Terms"'],
  ]) {
    const observed = fixture(),
      scene = observed.scenarios.find((item) => item.name === name);
    scene.result.stdout = scene.result.stdout.replaceAll(remove, '');
    scene.tty.stdout = scene.result.stdout;
    assert.equal(evaluateCollectionReadonly(observed).status, 'FAIL', name);
  }
});

test('R registered source protocol reopens exact raw files and rejects wrong bin/run/window, tampered fields and swapped raw references', async (t) => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-readonly-protocol-')));
  t.after(() => rmSync(root, { recursive: true, force: false }));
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
  const observed = fixture();
  observed.evidenceDir = root;
  observed.cliBin = path.join(root, 'node_modules', '@freelog', 'cli', 'dist', 'bin', 'index.js');
  mkdirSync(path.dirname(observed.cliBin), { recursive: true });
  writeFileSync(observed.cliBin, '// synthetic protocol only, never executed\n');
  observed.binSha256 = readonlyHash(readFileSync(observed.cliBin));
  const rewrite = (scene) => {
    const { evidenceRef, ...raw } = scene,
      bytes = JSON.stringify(raw) + '\n';
    writeFileSync(evidenceRef.path, bytes);
    evidenceRef.sha256 = readonlyHash(bytes);
  };
  for (const [index, scene] of observed.scenarios.entries()) {
    scene.candidate = { runId: observed.runId, cliBin: observed.cliBin, binSha256: observed.binSha256 };
    scene.evidenceRef = { path: path.join(root, `raw-${index}.json`), sha256: '' };
    rewrite(scene);
  }
  const result = evaluateCollectionReadonly(observed),
    outer = path.join(root, 'outer.json');
  const save = () => {
    const bytes =
      JSON.stringify({
        schemaVersion: 1,
        runId: observed.runId,
        caseId: result.id,
        assertions: result.assertions,
        observations: observed,
      }) + '\n';
    writeFileSync(outer, bytes);
    result.evidenceRef = { runId: observed.runId, path: outer, sha256: readonlyHash(bytes) };
  };
  const report = {
    runId: observed.runId,
    cliBin: observed.cliBin,
    evidenceDir: root,
    startedAt: observed.startedAt,
    finishedAt: observed.finishedAt,
  };
  const failure = (currentReport = report) => {
    try {
      validate(result, currentReport);
      return null;
    } catch (error) {
      return error.message;
    }
  };
  save();
  assert.equal(failure(), null);
  assert.doesNotThrow(() => validateCollectionReadonlyFiles(observed));
  observed.binSha256 = '0'.repeat(64);
  save();
  assert.match(failure(), /SOURCE_CASE_EVIDENCE/u);
  observed.binSha256 = readonlyHash(readFileSync(observed.cliBin));
  save();
  assert.match(failure({ ...report, runId: 'other-run' }), /Missing run-bound product evidence/u);
  assert.match(failure({ ...report, startedAt: new Date().toISOString() }), /SOURCE_CASE_EVIDENCE/u);
  const first = observed.scenarios[0],
    second = observed.scenarios[1],
    original = copy(first.evidenceRef);
  first.evidenceRef = second.evidenceRef;
  save();
  assert.match(failure(), /SOURCE_CASE_EVIDENCE/u);
  first.evidenceRef = original;
  save();
  first.after.find((entry) => entry.path === 'keep.bin').bytes = 'AA==';
  rewrite(first);
  save();
  assert.match(failure(), /SOURCE_CASE_EVIDENCE/u);
  first.after = copy(first.before);
  rewrite(first);
  save();
  assert.equal(failure(), null);
  unlinkSync(first.evidenceRef.path);
  assert.match(failure(), /SOURCE_CASE_EVIDENCE/u);
});

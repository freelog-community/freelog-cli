/** Synthetic positive/hostile controls for the S18 checker, not installed or platform approval. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {
  evaluateResourceRecovery,
  resourceRecoveryCases,
  resourceRecoveryCommand,
  resourceRecoveryExpected,
  resourceRecoveryId,
  resourceRecoveryRouteAllowed,
  resourceRecoveryScenarios,
  validateResourceRecoveryFiles,
} from '../acceptance/resource-recovery-evidence.mjs';
import { resourceRecoveryChildEnvironment, runResourceRecoveryCases } from '../verify-resource-recovery.mjs';
import { resourceRecoveryObservationFixture } from './fixtures/resource-recovery.mjs';

const clone = (value) => JSON.parse(JSON.stringify(value));
function fixture(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-resource-recovery-quality-')));
  t.after(() => {
    assert.equal(path.dirname(root), realpathSync(tmpdir()));
    assert.ok(path.basename(root).startsWith('freelog-resource-recovery-quality-'));
    rmSync(root, { recursive: true });
  });
  return resourceRecoveryObservationFixture(root);
}

test('S18 registers 43 distinct fixed cases, their original rules and 44 nonempty assertions', () => {
  assert.equal(resourceRecoveryScenarios.length, 43);
  assert.equal(new Set(resourceRecoveryScenarios).size, 43);
  assert.equal(resourceRecoveryCases.length, 1);
  assert.equal(resourceRecoveryCases[0].id, resourceRecoveryId);
  assert.equal(resourceRecoveryCases[0].assertionIds.length, 44);
  assert.equal(resourceRecoveryCases[0].script, 'verify-resource-recovery.mjs');
  assert.equal(resourceRecoveryCases[0].required, true);
  assert.equal(resourceRecoveryCases[0].parentRule, 'RESOURCE.MANAGEMENT_MATRIX');
  assert.ok(
    resourceRecoveryCases[0].designRefs.every((ref) => typeof ref.path === 'string' && typeof ref.section === 'string'),
  );
});

test('complete synthetic positive controls accept exact requests, full bytes, stdout and original files', (t) => {
  const observed = fixture(t),
    evaluated = evaluateResourceRecovery(observed);
  assert.equal(evaluated.status, 'PASS', evaluated.reason);
  assert.equal(evaluated.assertions.length, 44);
  assert.ok(
    evaluated.assertions
      .slice(1)
      .every(
        (item) =>
          Array.isArray(item.expected.before) &&
          Array.isArray(item.actual.after) &&
          typeof item.expected.result.stdout === 'string',
      ),
  );
  assert.doesNotThrow(() => validateResourceRecoveryFiles(observed));
});

for (const name of resourceRecoveryScenarios)
  test(`${name}: forged completion or changed workspace cannot become PASS`, (t) => {
    const observed = fixture(t),
      index = resourceRecoveryScenarios.indexOf(name);
    const scene = observed.scenarios[index];
    for (const mutate of [
      (value) => {
        value.result.status = value.result.status === 0 ? 1 : 0;
      },
      (value) => {
        value.result.stdout = '{}\n';
      },
      (value) => {
        value.result.signal = 'SIGKILL';
      },
      (value) => {
        value.result.error = 'synthetic failure';
      },
      (value) => {
        value.result.timedOut = true;
      },
      (value) => {
        value.after = [];
      },
      (value) => {
        value.before[0].path = 'forged-state';
      },
      (value) => {
        value.requests.push({ method: 'POST', path: '/v2/resources/versions', body: {} });
      },
      (value) => {
        value.homeAfter.push({ path: 'unexpected-auth', kind: 'file', bytes: 'eA==' });
      },
      (value) => {
        value.trace.push({ schemaVersion: 1, event: 'blocked', kind: 'native-keyring' });
      },
      (value) => {
        value.childPid = null;
      },
    ]) {
      const copy = clone(observed);
      mutate(copy.scenarios[index]);
      const result = evaluateResourceRecovery(copy);
      assert.equal(result.status, 'FAIL');
      assert.equal(result.assertions.find((item) => item.id === `recovery-${name}`).passed, false);
    }
    assert.ok(scene.result.stdout.length > 0);
  });

test('source expectations preserve later/invalid/legacy draft bytes and never query missing-confirmation paths', () => {
  for (const name of ['changed-draft', 'broken-draft', 'legacy-v1', 'legacy-v2', 'draft-changed-during-query']) {
    const expected = resourceRecoveryExpected(name);
    assert.ok(expected.after.some((entry) => entry.path === '.freelog/1.version.json'));
    assert.ok(!expected.after.some((entry) => entry.path === '.freelog/.pending-operation.json'));
    assert.match(expected.result.stdout, /工作稿已保留/u);
  }
  for (const name of ['prepared-no-yes', 'prepared-no-yes-txn', 'sending-no-yes']) {
    const expected = resourceRecoveryExpected(name);
    assert.deepEqual(expected.requests, []);
    assert.deepEqual(expected.after, expected.before);
    assert.equal(JSON.parse(expected.result.stdout).code, 'RECOVER_APPLY_NEED_YES');
  }
  for (const name of ['readonly-txn', 'readonly-bad-txn', 'readonly-live-lock']) {
    const expected = resourceRecoveryExpected(name);
    assert.deepEqual(expected.before, expected.after);
    assert.equal(expected.result.status, 0);
  }
});

test('only the exact two SDK GET paths are forwarded, not writes, queries or alternative hosts', () => {
  for (const route of ['/v2/resources/local_resource', '/v2/resources/local_resource/versions/1.1.0'])
    assert.equal(resourceRecoveryRouteAllowed('GET', route), true);
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'HEAD'])
    assert.equal(resourceRecoveryRouteAllowed(method, '/v2/resources/local_resource'), false);
  for (const route of [
    '/v2/resources/other',
    '/v2/resources/local_resource?extra=1',
    'https://api.devfreelog.com/v2/resources/local_resource',
    '//api.devfreelog.com/v2/resources/local_resource',
    '/v2/resources/local_resource/versions/1.2.0',
    '/v2/resources/%6cocal_resource',
  ])
    assert.equal(resourceRecoveryRouteAllowed('GET', route), false);
  assert.throws(() => resourceRecoveryCommand('unknown'), /Unknown/u);
});

test('null success-envelope data cannot borrow matching top-level identity to clear pending/draft', () => {
  for (const [name, requests, code] of [
    ['info-null-data-top-identity', 1, 'RECOVER_RESOURCE_INFO_INVALID'],
    ['version-null-data-top-identity', 2, 'RECOVER_NOT_CONFIRMED'],
  ]) {
    const expected = resourceRecoveryExpected(name);
    assert.equal(expected.requests.length, requests);
    assert.deepEqual(expected.after, expected.before);
    assert.equal(expected.result.status, 1);
    assert.equal(JSON.parse(expected.result.stdout).code, code);
  }
});

test('actual SDK request and Node error adapter forward failed-ret/zero-errCode but reject nonzero errCode before domain', async () => {
  const requireTools = createRequire(new URL('../../packages/tools-lib/package.json', import.meta.url));
  const ts = requireTools('typescript');
  const compile = (file, dependencies, globals = {}) => {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    const emitted = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    const module = { exports: {} };
    const controlledRequire = (specifier) => {
      assert.ok(Object.hasOwn(dependencies, specifier), 'unexpected actual SDK import boundary');
      return dependencies[specifier];
    };
    vm.runInNewContext(emitted, { module, exports: module.exports, require: controlledRequire, ...globals });
    return module.exports;
  };
  const protection = compile(
    '../../packages/tools-lib/src/platform/nodeRequestProtection.ts',
    {
      'node:async_hooks': requireTools('node:async_hooks'),
      'node:https': requireTools('node:https'),
      'node:stream': requireTools('node:stream'),
      axios: requireTools('axios'),
    },
    { AbortController, FormData, clearTimeout, setTimeout },
  );
  const errors = compile('../../packages/tools-lib/src/platform/apiError.ts', {
    './apiResponse': compile('../../packages/tools-lib/src/platform/apiResponse.ts', {}),
  });
  // The real SDK dispatch and error hooks run above the fixture's synthetic Axios response.
  const nodePlatform = compile(
    '../../packages/tools-lib/src/platform/node.ts',
    {
      'node:crypto': requireTools('node:crypto'),
      './apiError': errors,
      './nodeRequestProtection': protection,
    },
    { process: { env: {} }, Blob, FormData, ArrayBuffer, Uint8Array },
  ).createNodePlatform();
  let onRequest, onResponse, payload;
  const client = {
    interceptors: {
      request: {
        use(callback) {
          onRequest = callback;
        },
      },
      response: {
        use(callback) {
          onResponse = callback;
        },
      },
    },
    async request(config) {
      await onRequest(config);
      return onResponse({ status: 200, headers: {}, data: payload });
    },
  };
  const actual = compile('../../packages/tools-lib/src/utils/axios.ts', {
    axios: { create: () => client },
    './domain': { completeUrlByDomain: () => 'https://api.devfreelog.com' },
    '../platform/runtime': { getPlatform: () => nodePlatform },
  });
  const request = () =>
    protection.withNodeRequestProtection(() => actual.request({ url: '/v2/resources/local_resource' }));
  for (const data of [
    { resourceId: 'local_resource', userId: 7 },
    { resourceId: 'local_resource', version: '1.1.0', fileSha1: 'a'.repeat(40) },
  ]) {
    payload = { ret: 1, errCode: 0, data };
    assert.equal(await request(), payload);
    payload = { ret: 0, errCode: 9, data, msg: 'synthetic SDK rejection' };
    await assert.rejects(request, (error) => {
      assert.ok(error instanceof errors.ApiResponseError);
      assert.equal(error.message, 'synthetic SDK rejection');
      assert.equal(error.result, payload);
      assert.equal(error.rejection.ret, 0);
      assert.equal(error.rejection.errCode, 9);
      return true;
    });
  }
});

test('child environment uses synthetic whitelist only and never inherits auth/proxies/hooks', (t) => {
  const observed = fixture(t),
    home = path.join(observed.evidenceDir, 'home'),
    control = path.join(observed.evidenceDir, 'control.json');
  const env = resourceRecoveryChildEnvironment(
    {
      PATH: 'synthetic-path',
      ANTHROPIC_AUTH_TOKEN: 'FAKE_TOKEN',
      NODE_OPTIONS: '--require bad',
      HTTPS_PROXY: 'fake-proxy',
      HOME: 'host-home',
      FREELOG_TEST_CLI_BIN: 'host-bin',
    },
    home,
    control,
  );
  assert.equal(env.PATH, 'synthetic-path');
  assert.equal(env.HOME, home);
  assert.equal(env.NODE_OPTIONS, '');
  assert.equal(Object.hasOwn(env, 'ANTHROPIC_AUTH_TOKEN'), false);
  assert.equal(Object.hasOwn(env, 'HTTPS_PROXY'), false);
  assert.equal(Object.hasOwn(env, 'FREELOG_TEST_CLI_BIN'), false);
  assert.equal(env.FREELOG_TEST_RECOVERY_CONTROL, control);
});

test('missing, duplicate, reordered scenarios and wrong run/bin/time cannot claim a complete matrix', (t) => {
  const original = fixture(t);
  for (const mutate of [
    (value) => value.scenarios.pop(),
    (value) => {
      value.scenarios[1] = clone(value.scenarios[0]);
    },
    (value) => value.scenarios.reverse(),
    (value) => {
      value.runId = '';
    },
    (value) => {
      value.candidateMode = false;
    },
    (value) => {
      value.binSha256 = 'invalid';
    },
    (value) => {
      value.cliBin = 'relative-bin.js';
    },
    (value) => {
      value.scenarios[0].finishedAt = '2026-10-25T00:00:03.000Z';
    },
    (value) => {
      value.startedAt = value.finishedAt;
    },
    (value) => {
      value.apparatusErrors = ['real failure'];
    },
  ]) {
    const changed = clone(original);
    mutate(changed);
    assert.equal(evaluateResourceRecovery(changed).status, 'FAIL');
  }
});

test('raw missing/changed/duplicate/cross-directory evidence and replaced bin reject, even with rewritten hashes', (t) => {
  const observed = fixture(t);
  for (const mutate of [
    (value) => {
      value.scenarios[0].evidenceRef.path = path.join(value.evidenceDir, 'missing.json');
    },
    (value) => {
      value.scenarios[1].evidenceRef = clone(value.scenarios[0].evidenceRef);
    },
    (value) => {
      value.scenarios[0].evidenceRef.path = path.join(value.evidenceDir, '../escape.json');
    },
    (value) => {
      value.scenarios[0].result.stdout = 'forged';
    },
    (value) => {
      value.binSha256 = 'f'.repeat(64);
    },
  ]) {
    const changed = clone(observed);
    mutate(changed);
    assert.throws(() => validateResourceRecoveryFiles(changed));
  }
  writeFileSync(observed.scenarios[0].evidenceRef.path, '{}');
  assert.throws(() => validateResourceRecoveryFiles(observed), /changed/u);
});

test('producer rejects unsupported/missing run and preexisting output before opening any transport', async (t) => {
  const observed = fixture(t),
    output = path.join(observed.evidenceDir, 'suite.json');
  await assert.rejects(() => runResourceRecoveryCases({ env: {}, output }), /run ID/u);
  writeFileSync(output, 'existing');
  await assert.rejects(() => runResourceRecoveryCases({ env: {}, output }), /new absolute/u);
});

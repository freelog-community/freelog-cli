/** Exercise real Node adapter callbacks in an isolated module realm; no host env, credentials or network. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

const requireTools = createRequire(new URL('../../packages/tools-lib/package.json', import.meta.url));
const ts = requireTools('typescript');
function load(file, dependencies = {}) {
  const source = readFileSync(new URL(`../../packages/tools-lib/src/platform/${file}`, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  runInNewContext(
    code,
    {
      exports,
      process: { env: {} },
      require: (specifier) => {
        if (Object.hasOwn(dependencies, specifier)) return dependencies[specifier];
        if (specifier === 'node:crypto') return requireTools('node:crypto');
        throw new Error('Unexpected SDK dependency');
      },
    },
    { filename: fileURLToPath(new URL(`../../packages/tools-lib/src/platform/${file}`, import.meta.url)) },
  );
  return exports;
}
const errors = load('apiError.ts', { './apiResponse': load('apiResponse.ts') });
const protection = load('nodeRequestProtection.ts', {
  'node:async_hooks': requireTools('node:async_hooks'),
  'node:https': requireTools('node:https'),
  'node:stream': requireTools('node:stream'),
  axios: requireTools('axios'),
});
const { createNodePlatform } = load('node.ts', { './apiError': errors, './nodeRequestProtection': protection });
const { ApiResponseError } = errors;

test('actual Node API errors retain legacy fields and expose only an immutable numeric rejection summary', () => {
  const body = { ret: 1, errCode: 403, msg: 'denied', privateField: 'SYNTHETIC_PRIVATE' };
  let failure;
  try {
    createNodePlatform().onApiError({ errCode: 403, result: body });
  } catch (error) {
    failure = error;
  }
  assert.ok(failure instanceof ApiResponseError);
  assert.equal(failure.message, 'denied');
  assert.equal(failure.errCode, 403);
  assert.equal(failure.result === body, true);
  assert.equal(JSON.stringify(failure.rejection), JSON.stringify({ ret: 1, errCode: 403 }));
  assert.equal(Object.isFrozen(failure.rejection), true);
});
for (const body of [{ errCode: 403 }, { ret: '1', errCode: 403 }, { ret: 1, errCode: '403' }, { ret: 0, errCode: 0 }]) {
  test(`missing/non-numeric codes and successful envelopes cannot prove rejection: ${JSON.stringify(body)}`, () => {
    assert.equal(new ApiResponseError('message', body).rejection, undefined);
  });
}
test('actual authentication rejection preserves numeric provenance without probing host credentials', () => {
  let failure;
  try {
    createNodePlatform().onAuthError({ kind: 'unauthorized', result: { ret: 1, errCode: 30 } });
  } catch (error) {
    failure = error;
  }
  assert.ok(failure instanceof ApiResponseError);
  assert.equal(JSON.stringify(failure.rejection), JSON.stringify({ ret: 1, errCode: 30 }));
});

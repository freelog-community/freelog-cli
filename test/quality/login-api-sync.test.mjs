/** Login API wire contracts from web b55b9521; no credentials, browser globals or network. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

const requireTools = createRequire(new URL('../../packages/tools-lib/package.json', import.meta.url));
const ts = requireTools('typescript');

function loadApi(file) {
  let source = readFileSync(new URL(`../../packages/tools-lib/src/service-API/${file}.ts`, import.meta.url), 'utf8');
  source = source.replace("import FUtil from '../utils';", 'const FUtil = { Request: capture };');
  source = source.replace(
    "import { getPlatform } from '../platform/runtime';",
    'const getPlatform = () => { throw new Error("Unexpected platform access"); };',
  );
  const emitted = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  assert.doesNotMatch(emitted, /\brequire\(/u);
  const calls = [];
  const response = Promise.resolve({ ret: 0, errCode: 0, data: 'untouched' });
  const exports = {};
  runInNewContext(emitted, {
    exports,
    capture: (...args) => {
      calls.push(structuredClone(args));
      return response;
    },
  });
  return { api: exports, calls, response };
}

test('SMS login uses loginCode and forwards remember/return/JWT options without redirects', () => {
  const { api, calls, response } = loadApi('user');
  const data = {
    loginName: 'example-account',
    loginCode: '123456',
    isRemember: 1,
    returnUrl: '/next',
    jwtType: 'header',
  };
  assert.equal(typeof api.loginByCode, 'function');
  assert.equal(api.loginByCode(data), response);
  assert.deepEqual(calls, [[{ method: 'POST', url: '/v2/passport/loginByCode', data }, { noRedirect: true }]]);
});

test('user lookup reuses the exact public endpoint with private transport and unchanged default behavior', async () => {
  const { api, calls, response } = loadApi('user');
  assert.equal(api.userDetails({ username: 'example-account' }), response);
  assert.deepEqual(calls, [[{ method: 'GET', url: '/v2/users/detail', params: { username: 'example-account' } }]]);
  const privateCalls = [];
  const request = (...args) => {
    privateCalls.push(structuredClone(args));
    return Promise.resolve({ ret: 0, errCode: 0, data: null });
  };
  assert.deepEqual(await api.userDetails({ mobile: '13800000000' }, { request }), { ret: 0, errCode: 0, data: null });
  assert.deepEqual(privateCalls, [[{ method: 'GET', url: '/v2/users/detail', params: { mobile: '13800000000' } }]]);
  assert.equal(calls.length, 1);
});

test('image captcha uses its key only in the path and requests raw SVG text', () => {
  const { api, calls, response } = loadApi('captcha');
  assert.equal(typeof api.getImageCaptcha, 'function');
  assert.equal(api.getImageCaptcha({ captchaKey: 'login', width: 100, height: 38, size: 4, noise: 1 }), response);
  assert.equal(api.getImageCaptcha({ captchaKey: 'register' }), response);
  assert.deepEqual(calls, [
    [
      {
        method: 'GET',
        url: '/v2/captchas/login',
        params: { width: 100, height: 38, size: 4, noise: 1 },
        responseType: 'text',
      },
    ],
    [{ method: 'GET', url: '/v2/captchas/register', params: {}, responseType: 'text' }],
  ]);
});

test('captcha verification sends captchaInput in query and keeps key out of query', () => {
  const { api, calls, response } = loadApi('captcha');
  assert.equal(typeof api.verifyImageCaptcha, 'function');
  assert.equal(api.verifyImageCaptcha({ captchaKey: 'login', captchaInput: 'Ab3d' }), response);
  assert.deepEqual(calls, [[{ method: 'GET', url: '/v2/captchas/login/verify', params: { captchaInput: 'Ab3d' } }]]);
});

test('login code send uses image-captcha endpoint and leaves legacy verification API unchanged', () => {
  const { api, calls, response } = loadApi('captcha');
  const data = { loginName: 'example-account', captchaInput: 'Ab3d', authCodeType: 'login' };
  assert.equal(typeof api.sendCodeWithImageCaptcha, 'function');
  assert.equal(api.sendCodeWithImageCaptcha(data), response);
  assert.equal(api.sendVerificationCode({ loginName: 'example-account', authCodeType: 'register' }), response);
  assert.deepEqual(calls, [
    [{ method: 'POST', url: '/v2/messages/sendCodeWithImageCaptcha', data }, { noRedirect: true }],
    [{ method: 'POST', url: '/v2/messages/send', data: { loginName: 'example-account', authCodeType: 'register' } }],
  ]);
});

test('four code-login APIs can share a private request transport without changing global Request', async () => {
  const captcha = loadApi('captcha');
  const user = loadApi('user');
  const captured = [];
  const request = (...args) => {
    captured.push(structuredClone(args));
    return Promise.resolve({ privateSession: true });
  };
  const options = { request };
  for (const operation of [
    () => captcha.api.getImageCaptcha({ captchaKey: 'login' }, options),
    () => captcha.api.verifyImageCaptcha({ captchaKey: 'login', captchaInput: 'Ab3d' }, options),
    () =>
      captcha.api.sendCodeWithImageCaptcha(
        { loginName: 'example', captchaInput: 'Ab3d', authCodeType: 'login' },
        options,
      ),
    () => user.api.loginByCode({ loginName: 'example', loginCode: '123456', isRemember: 1 }, options),
  ])
    assert.deepEqual(await operation(), { privateSession: true });
  assert.deepEqual(captcha.calls, []);
  assert.deepEqual(user.calls, []);
  assert.deepEqual(
    captured.map(([config]) => config.url),
    [
      '/v2/captchas/login',
      '/v2/captchas/login/verify',
      '/v2/messages/sendCodeWithImageCaptcha',
      '/v2/passport/loginByCode',
    ],
  );
});

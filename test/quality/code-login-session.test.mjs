/** Console b55b9521 wire chain; synthetic cookies only. No host credentials or network. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

const requireTools = createRequire(new URL('../../packages/tools-lib/package.json', import.meta.url));
const ts = requireTools('typescript');

function loadSession(fetchImpl) {
  let domain = 'https://api.devfreelog.com';
  const FUtil = {
    Format: { completeUrlByDomain: () => domain },
    Request: () => {
      throw new Error('Must not use globally authenticated transport');
    },
  };
  const cache = new Map();
  const load = (file) => {
    if (cache.has(file)) return cache.get(file);
    const exports = {};
    cache.set(file, exports);
    const sourceUrl = new URL(`../../packages/tools-lib/src/${file}.ts`, import.meta.url);
    const emitted = ts.transpileModule(readFileSync(sourceUrl, 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    }).outputText;
    runInNewContext(
      emitted,
      {
        exports,
        URL,
        AbortController,
        setTimeout,
        clearTimeout,
        fetch: fetchImpl,
        require: (specifier) => {
          if (specifier === './utils' || specifier === '../utils') return { __esModule: true, default: FUtil };
          if (specifier.includes('/platform/runtime'))
            return {
              getPlatform: () => {
                throw new Error('No global identity');
              },
            };
          const path = file.includes('/') ? `${file.slice(0, file.lastIndexOf('/'))}/${specifier}` : specifier;
          const normalized = path
            .split('/')
            .reduce((parts, item) => {
              if (item === '..') parts.pop();
              else if (item !== '.') parts.push(item);
              return parts;
            }, [])
            .join('/');
          return load(normalized);
        },
      },
      { filename: sourceUrl.pathname },
    );
    return exports;
  };
  const api = load('codeLoginSession');
  return {
    ...api,
    setDomain: (value) => {
      domain = value;
    },
  };
}

function response(data, cookies = [], status = 200, text = false) {
  const headers = new Headers();
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(text ? data : JSON.stringify(data), { status, headers });
}

test('account existence lookup is an anonymous same-origin GET, retains null and closes with the login session', async () => {
  const calls = [];
  const { createCodeLoginSession } = loadSession(async (url, init) => {
    calls.push({ url, init });
    return response({ ret: 0, errCode: 0, data: null });
  });
  const session = createCodeLoginSession();
  const result = await session.lookupUser({ username: '1234567890' });
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { ret: 0, errCode: 0, data: null });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.devfreelog.com/v2/users/detail?username=1234567890');
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.body, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].init.headers)), {});
  session.close();
  await assert.rejects(session.lookupUser({ mobile: '13800000000' }), { code: 'LOGIN_SESSION_CLOSED' });
  assert.equal(calls.length, 1);
});

test('one private session follows four exact endpoints, rotates cookies and pins the original API origin', async () => {
  const calls = [];
  const replies = [
    response('<svg xmlns="http://www.w3.org/2000/svg"/>', ['captcha-login=synthetic-a; HttpOnly; Path=/'], 200, true),
    response({ ret: 0, errCode: 0, data: true }, ['captcha-login=synthetic-b; Path=/']),
    response({ ret: 0, errCode: 0, data: { address: '138****0000' } }),
    response({ ret: 0, errCode: 0, data: { userId: 7, username: 'synthetic', tokenSn: 'synthetic-sn' } }, [
      'authInfo=synthetic-auth; HttpOnly; Path=/',
      'uid=7; Path=/',
      'captcha-login=; Max-Age=0; Path=/',
    ]),
  ];
  const { createCodeLoginSession, setDomain } = loadSession(async (url, init) => {
    calls.push({ url, init });
    return replies.shift();
  });
  const session = createCodeLoginSession();
  await session.getImageCaptcha();
  setDomain('https://api.testfreelog.com');
  await session.verifyImageCaptcha('Ab3d');
  await session.sendCode('synthetic-account', 'Ab3d');
  const result = await session.login('synthetic-account', '123456');
  assert.deepEqual(
    calls.map(({ url }) => url),
    [
      'https://api.devfreelog.com/v2/captchas/login?width=200&height=76',
      'https://api.devfreelog.com/v2/captchas/login/verify?captchaInput=Ab3d',
      'https://api.devfreelog.com/v2/messages/sendCodeWithImageCaptcha',
      'https://api.devfreelog.com/v2/passport/loginByCode',
    ],
  );
  assert.deepEqual(
    calls.map(({ init }) => init.method),
    ['GET', 'GET', 'POST', 'POST'],
  );
  assert.deepEqual(
    calls.map(({ init }) => init.headers.cookie),
    [undefined, 'captcha-login=synthetic-a', 'captcha-login=synthetic-b', 'captcha-login=synthetic-b'],
  );
  assert.deepEqual(JSON.parse(calls[2].init.body), {
    loginName: 'synthetic-account',
    captchaInput: 'Ab3d',
    authCodeType: 'login',
  });
  assert.deepEqual(JSON.parse(calls[3].init.body), {
    loginName: 'synthetic-account',
    loginCode: '123456',
    isRemember: 1,
  });
  for (const { init } of calls) {
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal);
    assert.equal(init.headers.Authorization, undefined);
  }
  assert.equal(result.cookie, 'authInfo=synthetic-auth; uid=7');
  assert.equal(result.envelope.data.userId, 7);
  session.close();
  await assert.rejects(session.getImageCaptcha(), { code: 'LOGIN_SESSION_CLOSED' });
  assert.equal(calls.length, 4);
});

test('a rejected code reply cannot add credentials to the next request or the next success', async () => {
  const sent = [];
  const replies = [
    response('<svg/>', ['captcha-login=synthetic-flow; Path=/'], 200, true),
    response({ ret: 0, errCode: 2, msg: 'auth-code-error-or-expired', data: null }, [
      'authInfo=synthetic-rejected; HttpOnly; Path=/',
      'uid=9; Path=/',
    ]),
    response({ ret: 0, errCode: 0, data: { userId: 7, username: 'synthetic', tokenSn: 'fresh' } }),
  ];
  const { createCodeLoginSession } = loadSession(async (_url, init) => {
    sent.push(init.headers.cookie);
    return replies.shift();
  });
  const session = createCodeLoginSession();
  try {
    await session.getImageCaptcha();
    const rejected = await session.login('synthetic', '123456');
    assert.equal(rejected.envelope.errCode, 2);
    const accepted = await session.login('synthetic', '654321');
    assert.equal(accepted.envelope.data.userId, 7);
    assert.equal(accepted.cookie, undefined);
    assert.deepEqual(sent, [undefined, 'captcha-login=synthetic-flow', 'captcha-login=synthetic-flow']);
  } finally {
    session.close();
  }
});

test('separate instances never reuse another login attempt cookie', async () => {
  const calls = [];
  const { createCodeLoginSession } = loadSession(async (_url, init) => {
    calls.push(init.headers.cookie);
    return response('<svg/>', ['captcha-login=synthetic-cookie; Path=/'], 200, true);
  });
  const a = createCodeLoginSession(),
    b = createCodeLoginSession();
  await a.getImageCaptcha();
  await b.getImageCaptcha();
  assert.deepEqual(calls, [undefined, undefined]);
  a.close();
  b.close();
});

test('timeout covers response body, aborts the transport and cannot accept a late cookie', async () => {
  let release;
  let signal;
  const { createCodeLoginSession } = loadSession(async (_url, init) => {
    signal = init.signal;
    return {
      status: 200,
      headers: new Headers({ 'set-cookie': 'captcha-login=synthetic-late' }),
      text: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    };
  });
  const session = createCodeLoginSession({ timeoutMs: 15 });
  await assert.rejects(session.getImageCaptcha(), { code: 'LOGIN_TIMEOUT' });
  assert.equal(signal.aborted, true);
  release('<svg xmlns="http://www.w3.org/2000/svg"/>');
  await assert.rejects(session.verifyImageCaptcha('Ab3d'), { code: 'LOGIN_SESSION_CLOSED' });
});

test('explicit close rejects pending operations even when an injected fetch ignores abort', async () => {
  const { createCodeLoginSession } = loadSession(() => new Promise(() => {}));
  const session = createCodeLoginSession();
  const pending = session.getImageCaptcha();
  session.close();
  await assert.rejects(pending, { code: 'LOGIN_SESSION_CLOSED' });
});

test('HTTP redirect/rejection and malformed bodies fail without persisting response cookies', async () => {
  for (const status of [302, 400, 401, 500]) {
    let count = 0;
    const { createCodeLoginSession } = loadSession(async (_url, init) => {
      count += 1;
      if (count === 1) return response('bad', ['captcha-login=synthetic-rejected'], status, true);
      assert.equal(init.headers.cookie, undefined);
      return response({ ret: 0, errCode: 0, data: true });
    });
    const session = createCodeLoginSession();
    await assert.rejects(session.getImageCaptcha(), { code: 'LOGIN_CODE_REQUEST_FAILED' });
    await session.verifyImageCaptcha('Ab3d');
    session.close();
  }
  const { createCodeLoginSession } = loadSession(async () => response('not json', [], 200, true));
  const session = createCodeLoginSession();
  await assert.rejects(session.login('example', '123456'), { code: 'LOGIN_CODE_REQUEST_FAILED' });
  session.close();
});

test('invalid image responses are refused and a retained captcha cookie never becomes a stored login cookie', async () => {
  for (const body of ['', '<html>not a captcha</html>', '{"ret":1}', '<svg>' + ' '.repeat(1_048_577)]) {
    const { createCodeLoginSession } = loadSession(async () => response(body, [], 200, true));
    const session = createCodeLoginSession();
    await assert.rejects(session.getImageCaptcha(), { code: 'LOGIN_CODE_REQUEST_FAILED' });
    session.close();
  }
  let count = 0;
  const { createCodeLoginSession } = loadSession(async () =>
    ++count === 1
      ? response('<svg xmlns="http://www.w3.org/2000/svg"/>', ['captcha-login=synthetic-temporary'], 200, true)
      : response({ data: { userId: 7, username: 'example', tokenSn: 'synthetic-sn' } }, [
          'authInfo=synthetic-auth',
          'uid=7',
        ]),
  );
  const session = createCodeLoginSession();
  await session.getImageCaptcha();
  const result = await session.login('example', '123456');
  assert.equal(result.cookie, 'authInfo=synthetic-auth; uid=7');
  session.close();
});

test('network failures are projected to a fixed error without original URL or sensitive message', async () => {
  const { createCodeLoginSession } = loadSession(async () => {
    throw new Error('synthetic-secret-cookie');
  });
  const session = createCodeLoginSession();
  await assert.rejects(session.getImageCaptcha(), (error) => {
    assert.equal(error.code, 'LOGIN_CODE_REQUEST_FAILED');
    assert.equal(error.message, 'LOGIN_CODE_REQUEST_FAILED');
    assert.equal(error.cause, undefined);
    return true;
  });
  session.close();
});

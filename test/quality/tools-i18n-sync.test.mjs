import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';

const requireTools = createRequire(new URL('../../packages/tools-lib/package.json', import.meta.url));
const ts = requireTools('typescript');
const i18nDirectory = fileURLToPath(new URL('../../packages/tools-lib/src/i18n/', import.meta.url));
const tick = () => new Promise((resolve) => setImmediate(resolve));
const initialSource = {
  'account.name': { en_US: 'Account', zh_CN: '账户' },
  'terms:link': { en_US: 'Terms', zh_CN: '条款' },
};

function bundle(source) {
  return {
    en_US: { translation: Object.fromEntries(Object.entries(source).map(([key, value]) => [key, value.en_US])) },
    zh_CN: { translation: Object.fromEntries(Object.entries(source).map(([key, value]) => [key, value.zh_CN])) },
  };
}

// Execute the actual TypeScript modules, replacing only their external boundaries.
// A real isolated i18next instance makes separator/translation assertions behavioral.
function harness({
  cached,
  locale = 'en_US',
  prod = false,
  installed = true,
  cacheReadThrows = false,
  cacheWriteThrows = false,
} = {}) {
  const engines = [];
  const calls = {
    init: [],
    add: [],
    network: [],
    client: [],
    cache: [],
    locale: [],
    parsed: [],
    state: [],
    platform: [],
    loginSessions: [],
  };
  const createEngine = () => {
    const engine = requireTools('i18next').createInstance();
    engines.push(engine);
    const initialize = engine.init.bind(engine);
    engine.init = (...args) => {
      calls.init.push(args);
      const initialized = initialize(...args);
      const addBundle = engine.addResourceBundle.bind(engine);
      engine.addResourceBundle = (...values) => {
        calls.add.push(values);
        return addBundle(...values);
      };
      return initialized;
    };
    return engine;
  };
  const requests = [];
  const request = (index) =>
    (requests[index] ??= (() => {
      let resolve, reject;
      const promise = new Promise((yes, no) => {
        resolve = yes;
        reject = no;
      });
      return { promise, resolve, reject };
    })());
  const platform = {
    getLocale: () => {
      calls.platform.push('locale');
      return locale;
    },
    getEnv: () => 'dev',
    useProdI18nBundle: () => prod,
    getI18nCache: () => {
      calls.platform.push('cache');
      if (cacheReadThrows) throw new Error('synthetic cache read');
      return cached;
    },
    setI18nCache: (value) => {
      if (cacheWriteThrows) throw new Error('synthetic cache write');
      calls.cache.push(value);
    },
    setLocale: (value) => calls.locale.push(value),
  };
  let effect;
  const react = {
    useSyncExternalStore: (subscribe, getSnapshot, getServerSnapshot) => {
      effect = { callback: () => subscribe(() => calls.state.push(getSnapshot())), dependencies: [] };
      assert.equal(getServerSnapshot(), 0);
      return getSnapshot();
    },
    useState: (value) => [
      value,
      (update) => {
        const previous = calls.state.at(-1) ?? value;
        calls.state.push(typeof update === 'function' ? update(previous) : update);
      },
    ],
    useEffect: (callback, dependencies) => {
      effect = { callback, dependencies };
    },
  };
  const runtime = {
    getPlatform: () => {
      if (!installed) throw new Error('i18n constructed before platform installation');
      return platform;
    },
    setPlatform: () => {
      installed = true;
      calls.platform.push('installed');
    },
  };
  const external = {
    i18next: { createInstance: createEngine },
    axios: {
      get: (...args) => {
        const index = calls.network.length;
        calls.network.push(args);
        return request(index).promise;
      },
      create: (options) => {
        calls.client.push(options);
        return {
          get: (...args) => {
            const index = calls.network.length;
            calls.network.push(args);
            return request(index).promise;
          },
        };
      },
    },
    '../platform/runtime': runtime,
    './platform/runtime': runtime,
    './platform/browser': { createBrowserPlatform: () => platform },
    './platform/node': { createNodePlatform: () => platform },
    './platform/nodeRequestProtection': {
      withNodeRequestProtection: () => assert.fail('i18n must not start an ordinary request'),
      withNodeStreamRequest: () => assert.fail('i18n must not start a stream request'),
    },
    './utils': {},
    './utils/browser': {},
    './service-API': {},
    // Code-login has its own transport tests. Keep this i18n initializer harness
    // isolated, and fail if entry import or explicit i18n access starts a login.
    './codeLoginSession': {
      createCodeLoginSession: (...args) => {
        calls.loginSessions.push(args);
        throw new Error('Unexpected login session construction');
      },
      CodeLoginSessionError: class extends Error {},
    },
    react,
    'html-react-parser': (html) => {
      calls.parsed.push(html);
      return { parsedHtml: html };
    },
  };
  const loaded = new Map();
  const load = (filename) => {
    const absolute = path.resolve(i18nDirectory, filename);
    if (loaded.has(absolute)) return loaded.get(absolute).exports;
    const source = readFileSync(absolute, 'utf8');
    if (absolute.endsWith('.json')) return JSON.parse(source);
    const emitted = ts.transpileModule(source, {
      fileName: absolute,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    const module = { exports: {} };
    loaded.set(absolute, module);
    const controlledRequire = (specifier) => {
      if (Object.hasOwn(external, specifier)) return external[specifier];
      assert.ok(specifier.startsWith('./'), `unexpected dependency ${specifier}`);
      return load(path.resolve(path.dirname(absolute), specifier.endsWith('.json') ? specifier : `${specifier}.ts`));
    };
    vm.runInNewContext(
      emitted,
      { module, exports: module.exports, require: controlledRequire },
      { filename: absolute },
    );
    return module.exports;
  };
  return {
    calls,
    engines,
    load,
    resolve: (source, axiosEnvelope = true, index = 0) =>
      request(index).resolve(axiosEnvelope ? { data: source } : source),
    reject: (index = 0) => request(index).reject(new Error('synthetic offline refresh failure')),
    effect: () => effect,
  };
}

test('actual core initializes once synchronously and keeps dotted/colon keys literal after bundle loading', async () => {
  const h = harness();
  const Core = h.load('I18nNext.core.ts').I18nNextCore;
  const service = new Core();
  assert.equal(service.t('  before.ready:key  '), 'before.ready:key');
  assert.equal(service.tAuto('  before.ready:key  '), 'before.ready:key');
  assert.equal(h.calls.init.length, 1);
  assert.equal(h.calls.init[0][0].keySeparator, false);
  assert.equal(h.calls.init[0][0].nsSeparator, false);
  h.resolve(initialSource);
  await service.ready();
  assert.equal(h.calls.init.length, 1);
  assert.equal(h.calls.init[0][0].initImmediate, false);
  assert.equal(service.t('account.name'), 'Account');
  assert.equal(service.t('terms:link'), 'Terms');
  assert.equal(h.calls.network.length, 1);
  assert.match(h.calls.network[0][0], /\/configs-test\/i18n\.json\?timestamp=\d+$/);
  assert.equal(h.calls.client[0].withCredentials, false);
  assert.equal(h.calls.client[0].timeout, 5000);
});

test('changed cached resources apply real bundles, notify once, and honor detached subscription/unsubscribe', async () => {
  const h = harness({ cached: JSON.stringify(bundle(initialSource)) });
  const service = new (h.load('I18nNext.core.ts').I18nNextCore)();
  await service.ready();
  assert.equal(service.t('account.name'), 'Account');
  let updates = 0;
  const subscribe = service.subscribe;
  const unsubscribe = subscribe(() => {
    updates += 1;
  });
  const removed = subscribe(() => {
    updates += 100;
  });
  removed();
  removed();
  const changed = { ...initialSource, 'account.name': { en_US: 'Updated', zh_CN: '更新' } };
  h.resolve(changed);
  await tick();
  assert.equal(service.t('account.name'), 'Updated');
  assert.equal(h.calls.init.length, 1, 'refresh adds bundles without reinitializing');
  assert.equal(h.calls.add.length, 2);
  assert.deepEqual(
    h.calls.add.map((args) => [args[0], args[1], args[3], args[4]]),
    [
      ['zh_CN', 'translation', true, true],
      ['en_US', 'translation', true, true],
    ],
  );
  assert.equal(updates, 1);
  assert.deepEqual(JSON.parse(h.calls.cache.at(-1)), bundle(changed));
  unsubscribe();
  assert.equal(typeof unsubscribe, 'function');
});

test('identical background resources retain translations and notify the completed loading state', async () => {
  const h = harness({ cached: JSON.stringify(bundle(initialSource)) });
  const service = new (h.load('I18nNext.core.ts').I18nNextCore)();
  await service.ready();
  let updates = 0;
  service.subscribe(() => {
    updates += 1;
  });
  h.resolve(initialSource);
  await tick();
  assert.equal(service.t('terms:link'), 'Terms');
  assert.equal(h.calls.add.length, 2);
  assert.equal(updates, 1);
  assert.equal(service.getResourceState().status, 'ready');
});

test('a rejected background refresh keeps ready cached translations while publishing error state', async () => {
  const h = harness({ cached: JSON.stringify(bundle(initialSource)) });
  const service = new (h.load('I18nNext.core.ts').I18nNextCore)();
  await service.ready();
  h.reject();
  await tick();
  await service.ready();
  assert.equal(service.t('account.name'), 'Account');
  assert.equal(h.calls.cache.length, 0);
  assert.equal(h.calls.add.length, 0);
  assert.equal(service.getResourceState().status, 'error');
  assert.equal(service.getResourceState().hasResources, true);
});

test('actual browser parser recognizes general HTML and wrapped HTML while preserving plain text', async () => {
  const h = harness();
  const service = new (h.load('I18nNext.browser.ts').default)();
  h.resolve({
    plain: { en_US: '  Plain text  ', zh_CN: '纯文本' },
    link: { en_US: ' \nRead <a href="/terms">terms</a> ', zh_CN: '条款' },
    wrapped: { en_US: " \n<DIV class = 'i18n'>Rich</DIV> ", zh_CN: '富文本' },
    less: { en_US: '2 < 3 and 5 > 4', zh_CN: '比较' },
  });
  await service.ready();
  assert.equal(service.tAuto('plain'), '  Plain text  ');
  assert.equal(service.tAuto('less'), '2 < 3 and 5 > 4');
  assert.equal(service.tAuto('link').parsedHtml, 'Read <a href="/terms">terms</a>');
  assert.equal(service.tAuto('wrapped').parsedHtml, "<DIV class = 'i18n'>Rich</DIV>");
  assert.equal(service.tJSXElement('link').parsedHtml, 'Read <a href="/terms">terms</a>');
  assert.equal(h.calls.parsed.length, 3);
});

test('dynamic core without parser returns strings for HTML and retains platform locale/environment adapters', async () => {
  const h = harness({ prod: true });
  const service = new (h.load('I18nNext.core.ts').I18nNextCore)();
  h.resolve({ link: { en_US: ' <a>Terms</a> ', zh_CN: '<b>条款</b>' } });
  await service.ready();
  assert.equal(service.tAuto('link'), ' <a>Terms</a> ');
  assert.equal(service.tJSXElement('link'), ' <a>Terms</a> ');
  assert.equal(h.calls.parsed.length, 0);
  service.changeLanguage('zh_CN');
  assert.equal(service.getCurrentLanguage(), 'zh_CN');
  assert.equal(service.tAuto('link'), '<b>条款</b>');
  assert.deepEqual(h.calls.locale, ['zh_CN']);
  assert.match(h.calls.network[0][0], /\/configs\/i18n\.json\?timestamp=\d+$/);
});

test('actual browser resource hook increments on refresh and returns subscription cleanup', async () => {
  const h = harness({ cached: JSON.stringify(bundle(initialSource)) });
  const createBrowserI18n = h.load('browser.ts').default;
  assert.equal(h.calls.init.length, 0, 'importing the factory must not construct i18n');
  assert.equal(h.calls.network.length, 0);
  const api = createBrowserI18n();
  await api.i18nNext.ready();
  assert.equal(typeof api.useResourcesTick, 'function');
  const listeners = new Set();
  const actualSubscribe = api.i18nNext.subscribe;
  api.i18nNext.subscribe = (listener) => {
    listeners.add(listener);
    const unsubscribe = actualSubscribe(listener);
    return () => {
      listeners.delete(listener);
      unsubscribe();
    };
  };
  assert.equal(api.useResourcesTick(), 1);
  const effect = h.effect();
  assert.equal(effect.dependencies.length, 0);
  const cleanup = effect.callback();
  assert.equal(listeners.size, 1);
  h.resolve({ ...initialSource, added: { en_US: 'New', zh_CN: '新' } });
  await tick();
  assert.deepEqual(h.calls.state, [2]);
  for (const listener of listeners) listener();
  assert.deepEqual(h.calls.state, [2, 2], 'hook reads the same stable revision without inventing a new tick');
  cleanup();
  assert.equal(listeners.size, 0);
  assert.equal(api.i18nNext.t('added'), 'New');
});

test('public browser entry exposes the resource hook and installs its platform before constructing i18n', async () => {
  const h = harness({ cached: JSON.stringify(bundle(initialSource)), installed: false });
  const api = h.load('../browser.ts');
  await api.FI18n.i18nNext.ready();
  assert.deepEqual(h.calls.platform, ['installed', 'locale', 'cache']);
  assert.equal(typeof api.FI18n.useResourcesTick, 'function');
  assert.equal(api.FI18n.useResourcesTick(), 1);
  const cleanup = h.effect().callback();
  h.resolve({ ...initialSource, public: { en_US: 'Public hook', zh_CN: '公共钩子' } });
  await tick();
  assert.deepEqual(h.calls.state, [2]);
  assert.equal(api.FI18n.i18nNext.t('public'), 'Public hook');
  assert.equal(typeof cleanup, 'function');
  cleanup();
});

test('resource state is a stable snapshot; uncached failure settles ready with keys and retry shares the exact promise', async () => {
  const h = harness();
  const service = new (h.load('I18nNext.core.ts').I18nNextCore)();
  const initial = service.getResourceState();
  assert.equal(service.getResourceState(), initial);
  assert.equal(initial.status, 'loading');
  assert.equal(initial.hasResources, false);
  await tick();
  h.reject();
  await service.ready();
  const failed = service.getResourceState();
  assert.equal(failed.status, 'error');
  assert.equal(failed.hasResources, false);
  assert.ok(failed.revision > initial.revision);
  assert.equal(service.t('missing:key'), 'missing:key');
  const retry = service.retry;
  const first = retry(),
    second = retry();
  assert.equal(first, second);
  assert.equal(h.calls.network.length, 2);
  h.resolve(initialSource, true, 1);
  await first;
  assert.equal(service.getResourceState().status, 'ready');
  assert.equal(service.getResourceState().hasResources, true);
  assert.equal(service.t('account.name'), 'Account');
  assert.equal(service.getResourceState(), service.getResourceState());
  assert.equal(initial.hasResources, false, 'prior snapshots stay immutable');
  assert.equal(h.calls.client.length, 1);
  assert.equal(h.calls.client[0].timeout, 5000);
  assert.equal(h.calls.client[0].withCredentials, false);
});

test('cached ready returns during pending refresh; failed retry retains words and notifies until unsubscribe', async () => {
  const h = harness({ cached: JSON.stringify(bundle(initialSource)) });
  const service = new (h.load('I18nNext.core.ts').I18nNextCore)();
  await service.ready();
  assert.equal(service.getResourceState().hasResources, true);
  assert.equal(service.getResourceState().status, 'loading');
  let updates = 0;
  const unsubscribe = service.subscribe(() => {
    updates++;
  });
  h.reject();
  await tick();
  assert.equal(service.getResourceState().status, 'error');
  assert.equal(service.t('account.name'), 'Account');
  assert.equal(updates, 1);
  const pending = service.retry();
  assert.equal(updates, 2);
  unsubscribe();
  unsubscribe();
  h.resolve(initialSource, true, 1);
  await pending;
  assert.equal(updates, 2);
  assert.equal(service.getResourceState().status, 'ready');
});

test('retry publishes its inflight promise before notifying reentrant loading subscribers', async () => {
  const h = harness();
  const service = new (h.load('I18nNext.core.ts').I18nNextCore)();
  h.resolve(initialSource);
  await service.ready();
  let entered = false;
  let reentrant;
  const unsubscribe = service.subscribe(() => {
    if (!entered && service.getResourceState().status === 'loading') {
      entered = true;
      reentrant = service.retry();
    }
  });
  const retry = service.retry();
  assert.equal(entered, true, 'loading is still published synchronously');
  assert.equal(h.calls.network.length, 2, 'one initial request plus one shared retry');
  assert.equal(reentrant, retry, 'subscription reentry must get the identical inflight promise');
  h.resolve(initialSource, true, 1);
  await retry;
  assert.equal(service.getResourceState().status, 'ready');
  unsubscribe();
});

for (const cached of [
  '{bad',
  '{}',
  JSON.stringify({ zh_CN: { translation: { key: 7 } }, en_US: { translation: {} } }),
]) {
  test(`invalid cache falls back to bounded resource request: ${cached}`, async () => {
    const h = harness({ cached });
    const service = new (h.load('I18nNext.core.ts').I18nNextCore)();
    h.resolve(initialSource);
    await service.ready();
    assert.equal(service.getResourceState().status, 'ready');
    assert.equal(service.t('terms:link'), 'Terms');
  });
}

for (const source of [null, [], {}, { key: {} }, { key: { zh_CN: 7 } }, { key: { zh_CN: '词', en_US: 7 } }]) {
  test(`malformed OSS schema refuses to cache/apply: ${JSON.stringify(source)}`, async () => {
    const h = harness();
    const service = new (h.load('I18nNext.core.ts').I18nNextCore)();
    h.resolve(source);
    await service.ready();
    assert.equal(service.getResourceState().status, 'error');
    assert.equal(service.getResourceState().hasResources, false);
    assert.equal(h.calls.cache.length, 0);
    assert.equal(service.t('key'), 'key');
  });
}

test('cache read/write exceptions do not prevent successful loading or optional English fallback', async () => {
  const h = harness({ cacheReadThrows: true, cacheWriteThrows: true });
  const service = new (h.load('I18nNext.core.ts').I18nNextCore)();
  h.resolve({ key: { zh_CN: '中文' } });
  await service.ready();
  assert.equal(service.getResourceState().status, 'ready');
  assert.equal(service.t('key'), '中文');
});

test('malformed refresh retains the complete cached vocabulary and does not persist invalid content', async () => {
  const h = harness({ cached: JSON.stringify(bundle(initialSource)) });
  const service = new (h.load('I18nNext.core.ts').I18nNextCore)();
  await service.ready();
  const previous = service.getResourceState();
  h.resolve({ 'account.name': { en_US: 'partial without Chinese' } });
  await tick();
  assert.equal(service.getResourceState().status, 'error');
  assert.equal(service.getResourceState().hasResources, true);
  assert.ok(service.getResourceState().revision > previous.revision);
  assert.equal(service.t('account.name'), 'Account');
  assert.equal(service.t('terms:link'), 'Terms');
  assert.equal(h.calls.cache.length, 0);
  assert.equal(h.calls.add.length, 0);
});

test('resource client requires an axios response data object rather than trusting a bare resource body', async () => {
  const h = harness();
  const service = new (h.load('I18nNext.core.ts').I18nNextCore)();
  h.resolve(initialSource, false);
  await service.ready();
  assert.equal(service.getResourceState().status, 'error');
  assert.equal(h.calls.cache.length, 0);
  assert.equal(service.t('account.name'), 'account.name');
});

test('public Node entry stays lazy then synchronously translates in Chinese without locale, cache or network I/O', async () => {
  const h = harness({ installed: false, locale: 'en_US', cached: JSON.stringify(bundle(initialSource)) });
  const entry = h.load('../node.ts');
  assert.equal(h.calls.init.length, 0);
  assert.equal(h.calls.network.length, 0);
  assert.equal(typeof entry.createCodeLoginSession, 'function');
  assert.equal(typeof entry.CodeLoginSessionError, 'function');
  assert.equal(h.calls.loginSessions.length, 0);
  const service = entry.FI18n.i18nNext;
  assert.equal(entry.FI18n.i18nNext, service);
  assert.equal(service.exists('console.ui.sms_send_fail_msg'), true, 'first exists is synchronous');
  assert.equal(service.t('console.ui.sms_send_fail_msg'), '验证码发送失败', 'first t is synchronous');
  assert.equal(Object.hasOwn(entry, 'getConsoleMessage'), false);
  assert.equal(service.t('flw_signup_alert_phonenumber_invalid'), '手机号格式不正确');
  assert.equal(service.getCurrentLanguage(), 'zh_CN');
  assert.equal(service.getResourceState().status, 'ready');
  await service.ready();
  assert.equal(service.getResourceState().status, 'ready');
  const snapshot = service.getResourceState();
  await service.retry();
  assert.equal(service.getResourceState(), snapshot, 'offline retry does not invent a refresh');
  assert.equal(service.getResourceState().hasResources, true);
  assert.equal(service.t('unknown.key', { defaultValue: '中文兜底{name}', name: '甲' }), '中文兜底甲');
  assert.equal(service.tAuto('missing.html', { defaultValue: ' <b>词</b> ' }), ' <b>词</b> ');
  assert.equal(
    service.tJSXElement('missing.wrapped', { defaultValue: ' <div class="i18n">词</div> ' }),
    '<div class="i18n">词</div>',
  );
  for (const key of ['unknown.translation.key', 'toString', '__proto__', 'constructor', 'hasOwnProperty', '']) {
    assert.equal(service.exists(key), false, key);
    assert.equal(service.t(key, { defaultValue: '中文兜底' }), '中文兜底', key);
  }
  assert.equal(service.exists(' console.ui.sms_send_fail_msg '), true);
  assert.equal(h.calls.network.length, 0);
  assert.deepEqual(h.calls.platform, ['installed'], 'no locale or cache reads');
  assert.equal(h.calls.locale.length, 0);
  assert.equal(h.calls.cache.length, 0);
  assert.equal(h.calls.parsed.length, 0);
  assert.equal(h.calls.loginSessions.length, 0);
});

test('browser and Node engines isolate resources, state and languages in both directions', async () => {
  const h = harness();
  const Node = h.load('I18nNext.node-runtime.ts').default;
  const Browser = h.load('I18nNext.browser.ts').default;
  const node = new Node();
  const otherNode = new Node();
  const browser = new Browser();
  await tick();
  assert.equal(h.calls.network.length, 1, 'only browser starts a refresh');
  const nodeState = node.getResourceState();
  let nodeUpdates = 0;
  node.subscribe(() => nodeUpdates++);
  h.resolve({
    'console.ui.sms_send_fail_msg': { zh_CN: '浏览器词', en_US: 'Browser word' },
    added: { zh_CN: '新增', en_US: 'Added' },
    empty: { zh_CN: '', en_US: '' },
  });
  await browser.ready();
  assert.equal(browser.t('console.ui.sms_send_fail_msg'), 'Browser word');
  assert.equal(node.t('console.ui.sms_send_fail_msg'), '验证码发送失败');
  assert.equal(node.exists('added'), false);
  assert.equal(node.getResourceState(), nodeState);
  assert.equal(nodeUpdates, 0);
  assert.equal(browser.exists('empty'), true);
  assert.equal(browser.t('empty', { defaultValue: '兜底' }), '');
  browser.changeLanguage('zh_CN');
  assert.equal(browser.t('added'), '新增');
  node.changeLanguage('en_US');
  assert.equal(browser.getCurrentLanguage(), 'zh_CN');
  assert.equal(browser.t('added'), '新增');
  assert.equal(otherNode.getCurrentLanguage(), 'zh_CN');
  assert.equal(node.getCurrentLanguage(), 'en_US');
  assert.equal(node.t('console.ui.sms_send_fail_msg'), '验证码发送失败');
  const [nodeEngine, otherEngine, browserEngine] = h.engines;
  assert.notEqual(nodeEngine, otherEngine);
  assert.notEqual(nodeEngine, browserEngine);
  nodeEngine.addResourceBundle('zh_CN', 'translation', { 'console.ui.sms_send_fail_msg': '节点实例修改' }, true, true);
  assert.equal(node.t('console.ui.sms_send_fail_msg'), '节点实例修改');
  assert.equal(otherNode.t('console.ui.sms_send_fail_msg'), '验证码发送失败');
  assert.equal(browser.t('console.ui.sms_send_fail_msg'), '浏览器词');
  assert.deepEqual(h.calls.locale, ['zh_CN'], 'only browser language persists');
  assert.equal(h.calls.network.length, 1);
});

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const packageRoot = fileURLToPath(new URL('../../packages/cli/', import.meta.url));
const require = createRequire(path.join(packageRoot, 'package.json'));
const vitestRoot = path.dirname(require.resolve('vitest/package.json'));
const framework = pathToFileURL(path.join(vitestRoot, 'dist/index.js')).href;
const setup = path.join(packageRoot, 'tests/setup.ts');

function temporary(t) {
  const root = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'freelog-unit-network-')));
  t.after(() => {
    assert.equal(path.dirname(root), realpathSync.native(tmpdir()));
    assert.ok(path.basename(root).startsWith('freelog-unit-network-'));
    rmSync(root, { recursive: true, force: true });
  });
  return root;
}

function environment(root) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key, value]) =>
        /^(?:PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|TEMP|TMP|LANG|LC_ALL|TZ)$/iu.test(key) &&
        typeof value === 'string',
    ),
  );
  return {
    ...env,
    HOME: root,
    USERPROFILE: root,
    APPDATA: root,
    LOCALAPPDATA: root,
    XDG_CONFIG_HOME: root,
    NODE_OPTIONS: '',
  };
}

async function runVitest(root, signal) {
  const report = path.join(root, 'result.json');
  const config = path.join(root, 'vitest.config.mjs');
  writeFileSync(
    config,
    `export default ${JSON.stringify({
      root,
      test: {
        include: ['*.test.mjs'],
        setupFiles: [setup],
        pool: 'threads',
        maxWorkers: 1,
        minWorkers: 1,
        fileParallelism: false,
        passWithNoTests: false,
        reporters: ['json'],
        outputFile: report,
      },
    })};`,
  );
  const child = spawn(process.execPath, [path.join(vitestRoot, 'vitest.mjs'), 'run', '--config', config], {
    cwd: packageRoot,
    env: environment(root),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let outputBytes = 0;
  let overflow = false;
  let timedOut = false;
  let stopping = false;
  const stop = () => {
    if (stopping || child.exitCode !== null || child.signalCode !== null) return;
    stopping = true;
    child.kill('SIGKILL');
  };
  const discard = (chunk) => {
    outputBytes += chunk.length;
    if (outputBytes > 1024 * 1024 && !overflow) {
      overflow = true;
      stop();
    }
  };
  child.stdout.on('data', discard);
  child.stderr.on('data', discard);
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
  }, 25_000);
  signal?.addEventListener('abort', stop, { once: true });
  if (signal?.aborted) stop();
  const outcome = await new Promise((resolve) => {
    child.once('error', () => resolve({ error: true }));
    child.once('close', (code, signal) => resolve({ code, signal }));
  });
  clearTimeout(timer);
  signal?.removeEventListener('abort', stop);
  assert.equal(timedOut, false, 'inner Vitest must finish within its fixed deadline');
  assert.equal(overflow, false, 'inner Vitest must retain bounded output');
  assert.equal(outcome.error, undefined, 'inner Vitest must actually start');
  assert.equal(outcome.signal, null, 'a killed runner cannot prove a rejected network attempt');
  assert.ok(existsSync(report), 'inner Vitest must write actual structured test results');
  return { code: outcome.code, report: JSON.parse(readFileSync(report, 'utf8')) };
}

async function localServer(t) {
  let requests = 0;
  const server = createServer((_request, response) => {
    requests += 1;
    response.end('synthetic local response');
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return { origin: `http://127.0.0.1:${address.port}`, port: address.port, requests: () => requests };
}

test(
  'real Vitest fails swallowed and top-level network attempts while the next clean file still passes',
  { timeout: 30_000 },
  async (t) => {
    const root = temporary(t);
    let requests = 0;
    const server = createServer((_request, response) => {
      requests += 1;
      response.end('synthetic local response');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    });
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const origin = `http://127.0.0.1:${address.port}`;
    const bodyMarker = path.join(root, 'after-all-body.txt');
    const caughtMarker = path.join(root, 'after-all-caught.txt');
    const imports = `import {test,expect,vi} from ${JSON.stringify(framework)}; import http from 'node:http';`;
    const attempt = `await new Promise((resolve,reject)=>{const req=http.get(${JSON.stringify(origin)},res=>{res.resume();res.on('end',resolve);});req.on('error',reject);}).catch(()=>{});`;
    const fixtures = {
      '01-swallowed.test.mjs': `${imports} test('swallowed request fails the unit',async()=>{${attempt}expect(true).toBe(true);});`,
      '02-import.test.mjs': `${imports} ${attempt} test('top-level swallowed request is not erased',()=>expect(true).toBe(true));`,
      '03-reset.test.mjs': `${imports} test('restoring mocks and resetting modules keeps the guard',async()=>{vi.restoreAllMocks();vi.resetModules();${attempt}expect(true).toBe(true);});`,
      '04-clean.test.mjs': `${imports} test('separate clean unit',()=>expect(2+2).toBe(4));`,
      '05-after-all.test.mjs': `${imports}
        import {afterAll} from ${JSON.stringify(framework)}; import {writeFileSync} from 'node:fs';
        test('body completes before the afterAll request',()=>{expect(2+2).toBe(4);writeFileSync(${JSON.stringify(bodyMarker)},'body-completed');});
        afterAll(async()=>{await new Promise((resolve,reject)=>{const req=http.get(${JSON.stringify(origin)},res=>{res.resume();res.on('end',resolve);});req.on('error',reject);}).catch(error=>{writeFileSync(${JSON.stringify(caughtMarker)},error.code==='UNIT_NETWORK_ATTEMPT_FORBIDDEN'?'network-rejection-caught':'unexpected-failure');});});`,
    };
    for (const [name, source] of Object.entries(fixtures)) writeFileSync(path.join(root, name), source);
    const result = await runVitest(root, t.signal);
    const cases = result.report.testResults.flatMap((suite) => suite.assertionResults);
    assert.equal(cases.length, 5, 'all five inner cases must actually execute');
    assert.equal(result.report.numFailedTests, 3, 'caught network violations must fail their own tests');
    for (const name of [
      'swallowed request fails the unit',
      'top-level swallowed request is not erased',
      'restoring mocks and resetting modules keeps the guard',
    ]) {
      const item = cases.find((candidate) => candidate.title === name);
      assert.equal(item?.status, 'failed', 'the intended inner unit must fail');
      assert.ok(item.failureMessages.some((message) => message.includes('UNIT_NETWORK_ATTEMPT_FORBIDDEN')));
    }
    assert.equal(cases.find((item) => item.title === 'separate clean unit')?.status, 'passed');
    const teardown = result.report.testResults.find((suite) => path.basename(suite.name) === '05-after-all.test.mjs');
    assert.equal(teardown?.assertionResults.length, 1);
    assert.equal(teardown.assertionResults[0].title, 'body completes before the afterAll request');
    assert.equal(teardown.assertionResults[0].status, 'passed', 'the body succeeds before file teardown');
    assert.equal(readFileSync(bodyMarker, 'utf8'), 'body-completed');
    assert.equal(readFileSync(caughtMarker, 'utf8'), 'network-rejection-caught');
    assert.equal(teardown.status, 'failed', 'the setup final afterAll must reject the swallowed file teardown attempt');
    assert.ok(teardown.message.includes('UNIT_NETWORK_ATTEMPT_FORBIDDEN'));
    assert.equal(result.code, 1);
    assert.equal(requests, 0, 'unregistered local endpoints must not receive a request either');
    t.diagnostic(
      JSON.stringify({
        bodyStatus: teardown.assertionResults[0].status,
        suiteStatus: teardown.status,
        guardCode: teardown.message.includes('UNIT_NETWORK_ATTEMPT_FORBIDDEN')
          ? 'UNIT_NETWORK_ATTEMPT_FORBIDDEN'
          : 'missing',
        bodyMarker: readFileSync(bodyMarker, 'utf8'),
        caughtMarker: readFileSync(caughtMarker, 'utf8'),
        requestCount: requests,
        runExitCode: result.code,
      }),
    );
  },
);

test(
  'actual HTTP, fetch, socket and datagram entry points are denied before transport',
  { timeout: 30_000 },
  async (t) => {
    const root = temporary(t);
    const server = await localServer(t);
    const httpOrigin = JSON.stringify(server.origin);
    const httpsOrigin = JSON.stringify(server.origin.replace('http:', 'https:'));
    const actions = [
      ['http.request', `http.request(${httpOrigin})`],
      ['http.get', `http.get(${httpOrigin})`],
      ['https.request', `https.request(${httpsOrigin})`],
      ['https.get', `https.get(${httpsOrigin})`],
      ['fetch', `fetch(${httpOrigin})`],
      ['net.connect', `net.connect(${server.port},'127.0.0.1')`],
      ['net.createConnection', `net.createConnection(${server.port},'127.0.0.1')`],
      ['net.Socket.connect', `new net.Socket().connect(${server.port},'127.0.0.1')`],
      ['tls.connect', `tls.connect(${server.port},'127.0.0.1')`],
      ['dgram.createSocket', "dgram.createSocket('udp4')"],
      ['http2.connect', `http2.connect(${httpsOrigin})`],
      ['named live binding', `namedGet(${httpOrigin})`],
    ];
    const imports = `import {test,expect} from ${JSON.stringify(framework)};
    import http,{get as namedGet} from 'node:http'; import https from 'node:https'; import net from 'node:net';
    import tls from 'node:tls'; import dgram from 'node:dgram'; import http2 from 'node:http2';`;
    writeFileSync(
      path.join(root, 'transport.test.mjs'),
      imports +
        actions
          .map(
            ([name, action]) =>
              `test(${JSON.stringify(name)},async()=>{try{await (${action});}catch{} expect(true).toBe(true);});`,
          )
          .join('\n'),
    );
    const result = await runVitest(root, t.signal);
    const cases = result.report.testResults.flatMap((suite) => suite.assertionResults);
    assert.equal(cases.length, actions.length);
    assert.equal(result.report.numFailedTests, actions.length);
    for (const [name] of actions) {
      const item = cases.find((candidate) => candidate.title === name);
      assert.equal(item?.status, 'failed');
      assert.ok(item.failureMessages.some((message) => message.includes('UNIT_NETWORK_ATTEMPT_FORBIDDEN')));
    }
    assert.equal(result.code, 1);
    assert.equal(server.requests(), 0);
  },
);

test(
  'only the registered loopback endpoint works, and credential cleanup survives a swallowed attempt',
  { timeout: 30_000 },
  async (t) => {
    const root = temporary(t);
    const allowed = await localServer(t);
    const other = await localServer(t);
    const helper = pathToFileURL(path.join(packageRoot, 'tests/helpers/unit-network-guard.mjs')).href;
    const authModule = pathToFileURL(path.join(packageRoot, 'src/local/auth.ts')).href;
    const imports = `import {test,expect} from ${JSON.stringify(framework)}; import http from 'node:http';
    import {allowUnitLoopback} from ${JSON.stringify(helper)};
    const request=(origin)=>new Promise((resolve,reject)=>{const req=http.get(origin,res=>{res.resume();res.on('end',resolve);});req.on('error',reject);});`;
    writeFileSync(
      path.join(root, 'loopback.test.mjs'),
      `${imports}
    test('exact registered loopback works',async()=>{const release=allowUnitLoopback(${JSON.stringify(allowed.origin)});try{await request(${JSON.stringify(allowed.origin)});}finally{release();}});
    test('different owned port stays blocked',async()=>{const release=allowUnitLoopback(${JSON.stringify(allowed.origin)});try{await request(${JSON.stringify(other.origin)}).catch(()=>{});}finally{release();}});
    test('revoked permission stays blocked',async()=>{allowUnitLoopback(${JSON.stringify(allowed.origin)})();await request(${JSON.stringify(allowed.origin)}).catch(()=>{});});
    test('non-loopback allowance is rejected',()=>{expect(()=>allowUnitLoopback('http://example.invalid:1234')).toThrow('UNIT_NETWORK_ALLOWANCE_INVALID');});
    test('unreleased permission fails cleanup',()=>{allowUnitLoopback(${JSON.stringify(allowed.origin)});});
  `,
    );
    writeFileSync(
      path.join(root, 'credentials.test.mjs'),
      `${imports}
    import {writeAuth,loadAuth,workspaceAuthPath} from ${JSON.stringify(authModule)};
    const account={env:'test',userId:7,loginName:'synthetic-network-user',token:'synthetic-only-token'};
    test('credential writer hits a swallowed network attempt',async()=>{writeAuth(workspaceAuthPath(${JSON.stringify(root)}),account);expect(loadAuth({cwd:${JSON.stringify(root)}}).auth.userId).toBe(7);await request(${JSON.stringify(other.origin)}).catch(()=>{});});
    test('next unit has no preceding credentials',()=>{expect(()=>loadAuth({cwd:${JSON.stringify(root)}})).toThrow(expect.objectContaining({code:'AUTH_CREDENTIAL_MISSING'}));});
  `,
    );
    const result = await runVitest(root, t.signal);
    const cases = result.report.testResults.flatMap((suite) => suite.assertionResults);
    assert.equal(cases.length, 7);
    for (const name of [
      'exact registered loopback works',
      'non-loopback allowance is rejected',
      'next unit has no preceding credentials',
    ]) {
      assert.equal(cases.find((item) => item.title === name)?.status, 'passed', name);
    }
    for (const name of [
      'different owned port stays blocked',
      'revoked permission stays blocked',
      'credential writer hits a swallowed network attempt',
    ]) {
      const item = cases.find((candidate) => candidate.title === name);
      assert.equal(item?.status, 'failed', name);
      assert.ok(item.failureMessages.some((message) => message.includes('UNIT_NETWORK_ATTEMPT_FORBIDDEN')));
    }
    const leaked = cases.find((item) => item.title === 'unreleased permission fails cleanup');
    assert.equal(leaked?.status, 'failed');
    assert.ok(leaked.failureMessages.some((message) => message.includes('UNIT_NETWORK_ALLOWANCE_LEAK')));
    assert.equal(result.code, 1);
    assert.equal(allowed.requests(), 1);
    assert.equal(other.requests(), 0);
  },
);

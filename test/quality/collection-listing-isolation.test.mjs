/** Local apparatus controls, never installed candidate acceptance. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { listingSnapshot } from '../acceptance/collection-listing-workspace.mjs';
import {
  listingAssets,
  listingHash,
  listingInitialEntries,
  listingExternalEntries,
  validateCollectionListingFiles,
  listingMultipartFile,
} from '../acceptance/collection-listing-evidence.mjs';
import { startListingPlatform } from '../acceptance/collection-listing-model.mjs';
import { syntheticCollectionListing } from './fixtures/collection-listing.mjs';
import { itemChildEnvironment } from '../acceptance/collection-workspace.mjs';
const preload = new URL('../acceptance/collection-listing-preload.mjs', import.meta.url).href;
const loader = new URL('../acceptance/collection-recovery-loader.mjs', import.meta.url).href;
const sdkRequire = createRequire(new URL('../../packages/tools-lib/package.json', import.meta.url));
function owned(t, prefix) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  t.after(() => {
    assert.equal(path.dirname(realpathSync(root)), realpathSync(tmpdir()));
    assert.ok(path.basename(root).startsWith(prefix));
    rmSync(root, { recursive: true, force: false });
  });
  return root;
}
function fixture(t, fault = 'none') {
  const cwd = owned(t, 'freelog-collection-recovery-work-'),
    controls = owned(t, 'freelog-collection-recovery-controls-');
  mkdirSync(path.join(controls, 'home'));
  const trace = path.join(controls, 'trace.jsonl'),
    control = path.join(controls, 'control.json');
  writeFileSync(trace, '');
  writeFileSync(control, JSON.stringify({ cwd, trace, fault, port: 1 }));
  return { cwd, controls, trace, control };
}
function child(f, source) {
  return new Promise((resolve) => {
    const processChild = spawn(
      process.execPath,
      ['--no-warnings', '--experimental-loader', loader, '--import', preload, '--input-type=module', '-e', source],
      {
        cwd: f.cwd,
        env: itemChildEnvironment(process.env, f.controls, f.control),
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 10_000,
        windowsHide: true,
      },
    );
    let stdout = '',
      stderr = '',
      error = null;
    for (const [channel, stream] of [
      ['stdout', processChild.stdout],
      ['stderr', processChild.stderr],
    ])
      stream.on('data', (bytes) => {
        if (channel === 'stdout') stdout += bytes;
        else stderr += bytes;
        if (stdout.length + stderr.length > 100_000) processChild.kill();
      });
    processChild.once('error', () => {
      error = 'Controlled listing probe spawn failed';
    });
    processChild.once('close', (status, signal) => resolve({ status, signal, error, stdout, stderr }));
  });
}
test('only fixed image assets use real size/hash; full-sized materialization and every state byte remain observed', (t) => {
  const root = owned(t, 'freelog-collection-recovery-work-'),
    assets = listingAssets();
  for (const row of listingInitialEntries()) {
    const file = path.join(root, row.path);
    if (row.kind === 'directory') mkdirSync(file, { recursive: true });
    else writeFileSync(file, Object.hasOwn(row, 'bytes') ? Buffer.from(row.bytes, 'base64') : assets[row.path]);
  }
  assert.equal(readFileSync(path.join(root, 'large.png')).length, 5 * 1024 * 1024 + 1);
  assert.deepEqual(listingSnapshot(root), listingInitialEntries());
  writeFileSync(path.join(root, 'unexpected.png'), Buffer.from([0, 255, 254]));
  assert.deepEqual(
    listingSnapshot(root).find((row) => row.path === 'unexpected.png'),
    { path: 'unexpected.png', kind: 'file', bytes: 'AP/+' },
  );
  const outside = owned(t, 'freelog-collection-recovery-controls-');
  writeFileSync(path.join(outside, 'cover.png'), assets['cover.png']);
  assert.deepEqual(listingSnapshot(outside, { external: true }), listingExternalEntries());
});

test('raw file validator rejects missing, altered, wrong-hash and oversized observations at the original limit', (t) => {
  const root = owned(t, 'freelog-collection-recovery-controls-'),
    observed = syntheticCollectionListing(root);
  for (const scenario of observed.scenarios) {
    const file = path.join(root, `listing.${scenario.name}.json`),
      bytes = JSON.stringify(scenario) + '\n';
    writeFileSync(file, bytes);
    scenario.evidenceRef = { path: file, sha256: listingHash(bytes) };
  }
  assert.doesNotThrow(() => validateCollectionListingFiles(observed));
  const first = observed.scenarios[0],
    original = first.evidenceRef.sha256;
  first.evidenceRef.sha256 = 'f'.repeat(64);
  assert.throws(() => validateCollectionListingFiles(observed));
  first.evidenceRef.sha256 = original;
  writeFileSync(first.evidenceRef.path, '{}\n');
  assert.throws(() => validateCollectionListingFiles(observed));
  writeFileSync(first.evidenceRef.path, Buffer.alloc(2_000_001));
  assert.throws(() => validateCollectionListingFiles(observed));
  renameSync(first.evidenceRef.path, first.evidenceRef.path + '.retained');
  assert.throws(() => validateCollectionListingFiles(observed));
});

test('precise cache rename fault preserves original identity and permits an unrelated rename', async (t) => {
  const f = fixture(t, 'cleanup');
  mkdirSync(path.join(f.cwd, '.freelog'));
  writeFileSync(path.join(f.cwd, '.freelog', '1.json'), 'ORIGINAL');
  const result = await child(
    f,
    `import fs from 'node:fs';import path from 'node:path';
const target=path.join(process.cwd(),'.freelog','1.json'),source=path.join(process.cwd(),'.freelog','pending');fs.writeFileSync(source,'NEW');
let failed=false;try{fs.renameSync(source,target)}catch(e){failed=e.code==='EIO'}
fs.writeFileSync('other.tmp','other');fs.renameSync('other.tmp','other');console.log(JSON.stringify({failed,original:fs.readFileSync(target,'utf8'),other:fs.readFileSync('other','utf8')}));`,
  );
  assert.deepEqual(result, {
    status: 0,
    signal: null,
    error: null,
    stdout: '{"failed":true,"original":"ORIGINAL","other":"other"}\n',
    stderr: '',
  });
  const trace = readFileSync(f.trace, 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(
    trace.filter((row) => row.event === 'fault'),
    [{ schemaVersion: 1, event: 'fault', kind: 'listing-cache-rename' }],
  );
  assert.equal(
    Buffer.from(trace.find((row) => row.event === 'stream' && row.kind === 'stdout').bytes, 'base64').toString(),
    result.stdout,
  );
});

test('listing preload rejects alternate network, process, keyring access and unsupported recovery faults', async (t) => {
  const f = fixture(t),
    result = await child(
      f,
      `import https from 'node:https';import http from 'node:http';import cp from 'node:child_process';import {Entry} from '@napi-rs/keyring';
let denied=0;for(const fn of [()=>https.request({hostname:'api.devfreelog.com',method:'POST',path:'/v2/contracts'}),()=>https.request({hostname:'api.freelog.com',path:'/v2/resources/local_collection'}),()=>http.get('http://127.0.0.1:1'),()=>cp.spawn('node'),()=>new Entry('freelog-runtime-cli','wrong'),()=>new Entry('freelog-runtime-cli','v1/dev/7').setPassword('forbidden')])try{fn()}catch{denied++}console.log(denied);`,
    );
  assert.deepEqual(result, { status: 0, signal: null, error: null, stdout: '6\n', stderr: '' });
  assert.equal(
    readFileSync(f.trace, 'utf8')
      .trim()
      .split('\n')
      .map(JSON.parse)
      .filter((row) => row.event === 'blocked').length,
    6,
  );
  for (const fault of ['prepared', 'sending']) {
    const invalid = fixture(t, fault),
      probe = await child(invalid, "console.log('FORBIDDEN')");
    assert.equal(probe.status, 1);
    assert.equal(probe.stdout, '');
    assert.match(probe.stderr, /Invalid listing fault\/cwd/u);
  }
});

test('actual SDK Node form adapter and installed axios serializer preserve the multipart image bytes to loopback', async (t) => {
  const ts = sdkRequire('typescript');
  const platformSource = (file) =>
    readFileSync(new URL(`../../packages/tools-lib/src/platform/${file}`, import.meta.url), 'utf8');
  const moduleUrl = (source) => {
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    });
    return `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`;
  };
  // An inline module cannot resolve relative or package imports on its own. Wire the actual sibling module and
  // installed Axios so the test exercises the SDK implementation, including its Node request dependency.
  const protectionUrl = moduleUrl(
    platformSource('nodeRequestProtection.ts').replace(
      /import \{ AxiosError, CanceledError, isAxiosError, type AxiosRequestConfig \} from 'axios';/u,
      `import axios from ${JSON.stringify(pathToFileURL(sdkRequire.resolve('axios')).href)};
const { AxiosError, CanceledError, isAxiosError } = axios;`,
    ),
  );
  const errorSource = platformSource('apiError.ts').replace(
    /import \{ classifyApiResponse \} from '[^']+';/u,
    platformSource('apiResponse.ts'),
  );
  const { createNodePlatform } = await import(
    moduleUrl(
      platformSource('node.ts')
        .replace(/import \{ ApiResponseError \} from '[^']+';/u, errorSource)
        .replace("'./nodeRequestProtection'", JSON.stringify(protectionUrl)),
    )
  );
  const axios = sdkRequire('axios'),
    model = await startListingPlatform('cover-png');
  t.after(() => model.close());
  const bytes = listingAssets()['cover.png'];
  const reply = await axios.post(
    `http://127.0.0.1:${model.port}/v2/storages/files/uploadImage`,
    createNodePlatform().createFormData({ file: bytes }),
    { proxy: false },
  );
  assert.deepEqual(reply.data, { ret: 0, errCode: 0, data: { url: 'https://synthetic.invalid/accepted-cover' } });
  assert.deepEqual(model.errors, []);
  assert.deepEqual(listingMultipartFile(model.requests[0].contentType, model.requests[0].rawBody), bytes);
});

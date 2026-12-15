import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

const requireTools = createRequire(new URL('../../packages/tools-lib/package.json', import.meta.url));
const ts = requireTools('typescript');
let loadSequence = 0;

async function loadNodeEntry() {
  const source = readFileSync(new URL('../../packages/tools-lib/src/node.ts', import.meta.url), 'utf8');
  // Evaluate the real entry initializer with observable import boundaries. This unit test
  // proves lazy construction; the actual installed-package network guard proves zero traffic.
  const dependencies = [
    [
      /export \{ ApiResponseError \} from '[^']+';/u,
      readFileSync(new URL('../../packages/tools-lib/src/platform/apiError.ts', import.meta.url), 'utf8').replace(
        /import \{ classifyApiResponse \} from '[^']+';/u,
        '',
      ),
    ],
    [/import \{ setPlatform \} from '[^']+';/u, 'const setPlatform = () => {};'],
    [/import \{ createNodePlatform \} from '[^']+';/u, 'const createNodePlatform = () => ({});'],
    [/import FUtil from '[^']+';/u, 'const FUtil = {};'],
    [/import FServiceAPI from '[^']+';/u, 'const FServiceAPI = {};'],
    [
      /export \{ classifyApiResponse \} from '\.\/platform\/apiResponse';/u,
      // 真实纯分类器保留，既有拒绝来源测试不能由恒定fixture代替。
      readFileSync(new URL('../../packages/tools-lib/src/platform/apiResponse.ts', import.meta.url), 'utf8'),
    ],
    [
      /export \{ apiFailureDetails \} from '\.\/platform\/apiFailure';/u,
      // 只隔离入口初始化，不替代api-failure.test.ts对真实SDK投影的测试。
      'export function apiFailureDetails() { throw new Error("Entry initialization must not inspect failures"); }',
    ],
    [
      /export \{ createCodeLoginSession, CodeLoginSessionError \} from '\.\/codeLoginSession';/u,
      // This initializer test isolates the new unrelated login module as explicitly as
      // the API/util imports; importing its factory must never create a session.
      'let loginSessions = 0; export function createCodeLoginSession() { loginSessions += 1; throw new Error("Unexpected login session construction"); } export class CodeLoginSessionError extends Error {}',
    ],
    [
      /export \{ withNodeRequestProtection, withNodeStreamRequest \} from '\.\/platform\/nodeRequestProtection';/u,
      // Keep the entry initialization isolated. The real bundle test below exercises actual imports.
      'export function withNodeRequestProtection() { throw new Error("Unexpected ordinary request"); } export function withNodeStreamRequest() { throw new Error("Unexpected stream request"); }',
    ],
    [
      /import NodeI18nNext from '[^']+';/u,
      'let constructed = 0; class NodeI18nNext { constructor() { constructed += 1; } }',
    ],
  ];
  let isolated = source;
  for (const [pattern, replacement] of dependencies) {
    assert.match(isolated, pattern, 'the actual import boundary must still match');
    isolated = isolated.replace(pattern, replacement);
  }
  const emitted = ts.transpileModule(
    `${isolated}\nexport const constructionCount = () => constructed;\nexport const loginSessionCount = () => loginSessions;`,
    {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    },
  ).outputText;
  assert.doesNotMatch(emitted, /from ['"]\./u, 'every runtime import must have an explicit isolated boundary');
  return import(`data:text/javascript;base64,${Buffer.from(emitted).toString('base64')}#isolated-${++loadSequence}`);
}

test('Node API/tool entry import does not construct the internationalization service', async () => {
  const entry = await loadNodeEntry();
  assert.equal(typeof entry.FUtil, 'object');
  assert.equal(typeof entry.FServiceAPI, 'object');
  assert.equal(typeof entry.createCodeLoginSession, 'function');
  assert.equal(typeof entry.CodeLoginSessionError, 'function');
  assert.equal(Object.hasOwn(entry, 'getConsoleMessage'), false);
  assert.equal(typeof entry.apiFailureDetails, 'function');
  assert.equal(entry.loginSessionCount(), 0);
  assert.equal(entry.constructionCount(), 0);
  assert.ok(Object.hasOwn(entry.FI18n, 'i18nNext'));
  assert.equal(entry.constructionCount(), 0);
});

test('explicit Node internationalization access constructs once and retains its public object identity', async () => {
  const entry = await loadNodeEntry();
  const first = entry.FI18n.i18nNext;
  assert.equal(entry.constructionCount(), 1);
  assert.equal(entry.FI18n.i18nNext, first);
  assert.equal(entry.constructionCount(), 1);
  assert.equal(entry.loginSessionCount(), 0);
});

test('fresh real Node entry bundles keep first t, exists, ready and retry offline in ESM and CJS', async (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'freelog-fi18n-entry-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  // Build the actual entry rather than trusting stale dist or replacing its i18n/network boundaries.
  await requireTools('tsup').build({
    entry: { node: fileURLToPath(new URL('../../packages/tools-lib/src/node.ts', import.meta.url)) },
    outDir: directory,
    config: false,
    format: ['esm', 'cjs'],
    outExtension: ({ format }) => ({ js: format === 'esm' ? '.mjs' : '.cjs' }),
    platform: 'node',
    target: 'node22',
    noExternal: [/.*/],
    esbuildOptions(options, context) {
      if (context.format === 'esm') {
        options.banner = {
          js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
        };
      }
    },
    splitting: false,
    dts: false,
    silent: true,
  });
  const guard = new URL('../acceptance/deny-network.mjs', import.meta.url).href;
  for (const extension of ['mjs', 'cjs']) {
    const log = path.join(directory, `${extension}.jsonl`);
    writeFileSync(log, '');
    const entry = pathToFileURL(path.join(directory, `node.${extension}`)).href;
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        guard,
        '--input-type=module',
        '-e',
        `
      import assert from 'node:assert/strict';
      const entry = await import(${JSON.stringify(entry)});
      assert.equal(Object.hasOwn(entry, 'getConsoleMessage'), false);
      const service = entry.FI18n.i18nNext;
      assert.equal(entry.FI18n.i18nNext, service);
      assert.equal(service.t('console.ui.sms_send_fail_msg'), '验证码发送失败');
      assert.equal(service.exists('console.ui.sms_send_fail_msg'), true);
      assert.equal(service.exists('toString'), false);
      assert.equal(service.t('missing', { defaultValue: '中文兜底{name}', name: '甲' }), '中文兜底甲');
      assert.equal(service.t('msg_reflect_rules_import_timestamp', { ImportedTime: '今天' }), '导入时间今天');
      await service.ready();
      await service.retry();
      assert.equal(service.getCurrentLanguage(), 'zh_CN');
      assert.equal(service.getResourceState().status, 'ready');
      console.log('REAL_NODE_FI18N_PASS');
    `,
      ],
      { encoding: 'utf8', env: { ...process.env, FREELOG_TEST_NETWORK_LOG: log }, timeout: 15_000 },
    );
    assert.equal(result.error, undefined);
    assert.equal(result.signal, null);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), 'REAL_NODE_FI18N_PASS');
    assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse), [
      { schemaVersion: 1, event: 'ready', guard: 'local-parameter-no-network-v1' },
      { schemaVersion: 1, event: 'finished', attempts: 0 },
    ]);
  }
});

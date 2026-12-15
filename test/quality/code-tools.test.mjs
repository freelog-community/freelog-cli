import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ESLint } from 'eslint';
import * as prettier from 'prettier';
import {
  activeCodeConfigs,
  activeCodeFiles,
  activeCodeRoots,
  assertCodeFileList,
  isActiveCodeFile,
  repositoryRoot,
} from '../../scripts/quality/code-targets.mjs';
import {
  assertFormattingOnly,
  formatSources,
  stableFormat,
  syntaxNodePrimitives,
} from '../../scripts/quality/format.mjs';
import { lintSources } from '../../scripts/quality/lint.mjs';

/** Owned source fixture; no SDK, credentials, terminal or build artifacts are loaded. */
function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'freelog-code-tools-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of activeCodeRoots) mkdirSync(path.join(root, dir), { recursive: true });
  for (const file of activeCodeConfigs) writeFileSync(path.join(root, file), 'export default {};\n');
  writeFileSync(
    path.join(root, 'prettier.config.mjs'),
    "export default { semi: true, singleQuote: true, trailingComma: 'all', printWidth: 120, endOfLine: 'lf' };\n",
  );
  return root;
}

test('active inventory includes every owned code root and configuration, excluding docs/templates/data and generated files', () => {
  for (const file of [
    'packages/cli/src/main.ts',
    'packages/cli/src/platform/os/process.mjs',
    'packages/cli/tests/core/case.test.ts',
    'packages/cli/scripts/check.mjs',
    'packages/tools-lib/src/browser.ts',
    'test/quality/fixtures/model.mjs',
    'scripts/release/core.mjs',
    'eslint.config.mjs',
  ]) {
    assert.equal(isActiveCodeFile(file), true, file);
  }
  for (const file of [
    'archive/old.ts',
    'packages/templates/theme/template/main.ts',
    'test/fixtures/theme-artifact/main.js',
    'packages/cli/dist/main.js',
    'packages/cli/tests/__snapshots__/case.snap',
    '.artifacts/private.mjs',
    'pnpm-lock.yaml',
    '../outside.ts',
  ]) {
    assert.equal(isActiveCodeFile(file), false, file);
  }
  const files = activeCodeFiles();
  assert.ok(files.length > 100);
  for (const root of activeCodeRoots)
    assert.ok(
      files.some((file) => file.startsWith(`${root}/`)),
      root,
    );
  assert.equal(new Set(files).size, files.length);
});

test('empty, duplicate, missing and outside targets cannot pass source gates', async (t) => {
  const root = fixture(t);
  assert.throws(() => assertCodeFileList([], root), /EMPTY/u);
  assert.throws(() => assertCodeFileList(['eslint.config.mjs', 'eslint.config.mjs'], root), /DUPLICATE/u);
  assert.throws(() => assertCodeFileList(['../outside.ts'], root), /TARGET_INVALID/u);
  assert.throws(() => activeCodeFiles(path.join(root, 'missing')));
  await assert.rejects(lintSources({ root, files: [] }), /EMPTY/u);
  await assert.rejects(formatSources({ root, files: [] }), /EMPTY/u);
});

test('real ESLint configuration accepts clean CLI code and rejects undefined names or explicit any in CLI', async () => {
  const eslint = new ESLint({
    cwd: repositoryRoot,
    overrideConfigFile: path.join(repositoryRoot, 'eslint.config.mjs'),
    fix: false,
  });
  const lint = async (text, filePath) => (await eslint.lintText(text, { filePath }))[0];
  assert.equal(
    (await lint('export const value: number = 1;\n', 'packages/cli/src/__quality_probe__.ts')).errorCount,
    0,
  );
  const any = await lint(
    'export function identity(value: any) { return value; }\n',
    'packages/cli/src/__quality_probe__.ts',
  );
  assert.ok(any.messages.some((message) => message.ruleId === '@typescript-eslint/no-explicit-any'));
  const missing = await lint('export const value = unknownQualityGlobal;\n', 'scripts/quality/__quality_probe__.mjs');
  assert.ok(missing.messages.some((message) => message.ruleId === 'no-undef'));
});

test('SDK dynamic any exception is exact-file only, and does not disable other recommended rules', async () => {
  const eslint = new ESLint({
    cwd: repositoryRoot,
    overrideConfigFile: path.join(repositoryRoot, 'eslint.config.mjs'),
    fix: false,
  });
  const text = 'export function identity(value: any) { return value; }\n';
  const permitted = (await eslint.lintText(text, { filePath: 'packages/tools-lib/src/service-API/resources.ts' }))[0];
  assert.equal(permitted.errorCount, 0);
  const other = (await eslint.lintText(text, { filePath: 'packages/tools-lib/src/platform/runtime.ts' }))[0];
  assert.ok(other.messages.some((message) => message.ruleId === '@typescript-eslint/no-explicit-any'));
  const unused = (
    await eslint.lintText('const unused = 1; export {};\n', {
      filePath: 'packages/tools-lib/src/service-API/resources.ts',
    })
  )[0];
  assert.ok(unused.messages.some((message) => message.ruleId === '@typescript-eslint/no-unused-vars'));
  const marker = 'export interface Marker {}\n';
  assert.equal(
    (await eslint.lintText(marker, { filePath: 'packages/tools-lib/src/service-API/resources.ts' }))[0].errorCount,
    0,
  );
  for (const filePath of ['packages/cli/src/__quality_probe__.ts', 'packages/tools-lib/src/platform/runtime.ts']) {
    const result = (await eslint.lintText(marker, { filePath }))[0];
    assert.ok(result.messages.some((message) => message.ruleId === '@typescript-eslint/no-empty-object-type'));
  }
  const emptyType = (
    await eslint.lintText('export type Empty = {};\n', { filePath: 'packages/tools-lib/src/service-API/resources.ts' })
  )[0];
  assert.ok(emptyType.messages.some((message) => message.ruleId === '@typescript-eslint/no-empty-object-type'));
  const emptyPattern = (
    await eslint.lintText('export function accept({} = {}) {}\n', {
      filePath: 'packages/tools-lib/src/service-API/resources.ts',
    })
  )[0];
  assert.ok(emptyPattern.messages.some((message) => message.ruleId === 'no-empty-pattern'));
});

test('ESLint invalid/missing config refuses the gate instead of returning empty success', async (t) => {
  const root = fixture(t);
  const file = 'scripts/probe.mjs';
  writeFileSync(path.join(root, file), 'export const n = 1;\n');
  await assert.rejects(lintSources({ root, files: [file], configFile: path.join(root, 'missing.config.mjs') }));
  writeFileSync(path.join(root, 'broken.config.mjs'), 'export default [{ rules: { missingQualityRule: "error" } }];\n');
  await assert.rejects(lintSources({ root, files: [file], configFile: path.join(root, 'broken.config.mjs') }));
});

test('Prettier check reports an unformatted file without changing bytes; explicit write preserves originals and proof', async (t) => {
  const root = fixture(t);
  const file = 'packages/cli/src/probe.ts';
  const before = 'export const value:number=1; // i18n: cli.quality.probe\n';
  writeFileSync(path.join(root, file), before);
  assert.deepEqual(await formatSources({ root, files: [file] }), { filesChecked: 1, unformatted: [file] });
  assert.equal(readFileSync(path.join(root, file), 'utf8'), before);
  const written = await formatSources({ root, files: [file], write: true });
  assert.equal(written.filesWritten, 1);
  const manifest = JSON.parse(readFileSync(path.join(written.evidenceDirectory, 'manifest.json'), 'utf8'));
  assert.equal(manifest.completed, true);
  assert.deepEqual(manifest.scope, [file]);
  assert.equal(readFileSync(path.join(written.evidenceDirectory, 'originals', file), 'utf8'), before);
  assertFormattingOnly(before, readFileSync(path.join(root, file), 'utf8'), file);
  assert.deepEqual((await formatSources({ root, files: [file] })).unformatted, []);
});

test('Prettier missing or invalid config is a failure', async (t) => {
  const root = fixture(t);
  const file = 'scripts/probe.mjs';
  writeFileSync(path.join(root, file), 'export const n = 1;\n');
  await assert.rejects(formatSources({ root, files: [file], configFile: path.join(root, 'missing.config.mjs') }));
  writeFileSync(path.join(root, 'broken.config.mjs'), 'export default {\n');
  await assert.rejects(formatSources({ root, files: [file], configFile: path.join(root, 'broken.config.mjs') }));
});

test('one explicit format write reaches the stable layout for the real vi chain regression', async (t) => {
  const root = fixture(t);
  const file = 'packages/cli/src/chain.ts';
  const before =
    "const resolve = vi.spyOn(target, 'resolveCollectionTarget').mockResolvedValue({resourceId: 'selected',resourceName:'alice/selected',title:'合集',typeCode:'CT',info:{}});";
  const options = { ...(await import('../../prettier.config.mjs')).default, parser: 'typescript' };
  const first = await prettier.format(before, options);
  const second = await prettier.format(first, options);
  assert.notEqual(first, second, 'The pinned upstream formatter must reproduce the two-pass chain layout defect.');
  assert.equal(await prettier.format(second, options), second);
  writeFileSync(path.join(root, file), before);
  const written = await formatSources({ root, files: [file], write: true });
  assert.equal(written.filesWritten, 1);
  assert.equal(readFileSync(path.join(root, file), 'utf8'), second);
  assert.equal(readFileSync(path.join(written.evidenceDirectory, 'originals', file), 'utf8'), before);
  assert.deepEqual((await formatSources({ root, files: [file] })).unformatted, []);
  assertFormattingOnly(before, second, file);
});

test('stable formatting uses exactly one, two or three calls and refuses a fourth call', async () => {
  for (const expectedCalls of [1, 2, 3]) {
    let calls = 0;
    const formatted = await stableFormat('initial', { filepath: 'probe.ts' }, async () => {
      calls += 1;
      return calls < expectedCalls ? `pass-${calls}` : expectedCalls === 1 ? 'initial' : `pass-${expectedCalls - 1}`;
    });
    assert.equal(calls, expectedCalls);
    assert.equal(formatted, expectedCalls === 1 ? 'initial' : `pass-${expectedCalls - 1}`);
  }
  let calls = 0;
  await assert.rejects(
    stableFormat('initial', { filepath: 'probe.ts' }, async () => `pass-${++calls}`),
    /NOT_STABLE/u,
  );
  assert.equal(calls, 3);
});

test('an unstable later target prevents all writes and backup creation, including an earlier prepared change', async (t) => {
  const root = fixture(t);
  const files = ['packages/cli/src/first.ts', 'packages/cli/src/oscillates.ts'];
  const before = 'export const n=1;';
  const formatted = 'export const n = 1;\n';
  for (const file of files) writeFileSync(path.join(root, file), before);
  let unstableCalls = 0;
  await assert.rejects(
    formatSources({
      root,
      files,
      write: true,
      formatter: async (text, options) => {
        if (options.filepath.endsWith('first.ts')) return formatted;
        unstableCalls += 1;
        return text === before ? formatted : before;
      },
    }),
    /NOT_STABLE/u,
  );
  assert.equal(unstableCalls, 3);
  for (const file of files) assert.equal(readFileSync(path.join(root, file), 'utf8'), before);
  assert.equal(existsSync(path.join(root, '.artifacts')), false);
});

test('formatting proof accepts layout/quote trivia but detects declaration, operator, identifier and literal changes', () => {
  assertFormattingOnly('export const n="ok";', "export const n = 'ok';\n", 'probe.ts');
  assertFormattingOnly('export const n=(1);', 'export const n = 1;\n', 'probe.ts');
  assertFormattingOnly('const n={"title":1};', 'const n = { title: 1 };\n', 'probe.ts');
  assertFormattingOnly('const f = async value => value;', 'const f = async (value) => value;\n', 'probe.ts');
  for (const [before, after] of [
    ['const n=1;', 'let n=1;'],
    ['const n=a+b;', 'const n=a-b;'],
    ['const n=a;', 'const n=b;'],
    ['const n="ok";', 'const n="bad";'],
    ['const n=1;', 'const n=2;'],
    ['const n=/a+/g;', 'const n=/a*/g;'],
    ['const n=`raw\\n`;', 'const n=`raw\\r`'],
    ['const n=x?.a;', 'const n=x.a;'],
    ['const n=(x?.a).b;', 'const n=x?.a.b;'],
    ['const n=(a+b)*c;', 'const n=a+b*c;'],
    ['const n={"title":1};', 'const n={other:1};'],
    ['const n={title:"value"};', 'const n={title:value};'],
  ])
    assert.throws(() => assertFormattingOnly(before, after, 'probe.ts'), /SEMANTICS_CHANGED/u);
});

test('formatting proof preserves JSX text and real comment/i18n content', () => {
  assert.throws(
    () => assertFormattingOnly('const a=<div>one</div>;', 'const a=<div>two</div>;', 'probe.tsx'),
    /SEMANTICS_CHANGED/u,
  );
  assert.throws(
    () => assertFormattingOnly('// i18n: cli.key\nconst x=1;', 'const x = 1;\n', 'probe.ts'),
    /SEMANTICS_CHANGED/u,
  );
  assert.throws(
    () => assertFormattingOnly('const x=1; // keep reason\n', 'const x = 1; // changed reason\n', 'probe.ts'),
    /SEMANTICS_CHANGED/u,
  );
});

for (const [name, before, after] of [
  ['prefix operator', 'export const n = -value;', 'export const n = +value;'],
  ['prefix update operator', 'let n=0; ++n;', 'let n=0; --n;'],
  ['postfix update operator', 'let n=0; n++;', 'let n=0; n--;'],
  ['type operator', 'type T = keyof number[];', 'type T = readonly number[];'],
  ['import clause type-only', 'import type { Foo } from "pkg";', 'import { Foo } from "pkg";'],
  ['import specifier type-only', 'import { type Foo } from "pkg";', 'import { Foo } from "pkg";'],
  ['import equals type-only', 'import type Foo = require("pkg");', 'import Foo = require("pkg");'],
  ['export declaration type-only', 'export type { Foo } from "pkg";', 'export { Foo } from "pkg";'],
  ['export specifier type-only', 'export { type Foo } from "pkg";', 'export { Foo } from "pkg";'],
  ['export assignment kind', 'export = value;', 'export default value;'],
  ['import type query', 'type T = typeof import("pkg");', 'type T = import("pkg");'],
  ['heritage clause token', 'class A extends B {}', 'class A implements B {}'],
  ['async modifier', 'const f = async (value) => value;', 'const f = (value) => value;'],
  ['await expression', 'async function f() { return await value; }', 'async function f() { return value; }'],
  [
    'for await modifier',
    'async function f() { for await (const value of stream) {} }',
    'async function f() { for (const value of stream) {} }',
  ],
  [
    'await using declaration',
    'async function f() { await using value = source; }',
    'async function f() { using value = source; }',
  ],
])
  test(`formatting proof rejects native AST primitive change: ${name}`, () => {
    assert.throws(() => assertFormattingOnly(before, after, 'probe.ts'), /SEMANTICS_CHANGED/u);
  });

test('unknown defined AST primitive fields fail closed, while absent optional fields do not fabricate semantics', () => {
  assert.deepEqual(syntaxNodePrimitives({ kind: 1, flags: 0, operator: undefined }), { flags: 0, kind: 1 });
  for (const value of [true, 42, 'future syntax', null, 1n]) {
    assert.throws(() => syntaxNodePrimitives({ kind: 1, flags: 0, futureSyntax: value }), /UNKNOWN_PRIMITIVE/u);
  }
});

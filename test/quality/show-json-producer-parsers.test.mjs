import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// Execute the real pure parser bodies only; never import a producer's remote main.
for (const [file, start, next, name] of [
  ['verify-console-roundtrip.mjs', 'function versionOutput(', 'function completedIdentity(', 'versionOutput'],
]) {
  test(`${file} parses one entire JSON object and refuses human output`, () => {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    const from = source.indexOf(start),
      to = source.indexOf(next, from);
    assert.ok(from >= 0 && to > from);
    const context = vm.createContext({
      HarnessError: class extends Error {
        constructor(_status, message) {
          super(message);
        }
      },
    });
    vm.runInContext(`${source.slice(from, to)}\nglobalThis.parse = ${name};`, context);
    const text = JSON.stringify({
      resourceId: 'synthetic-resource',
      version: '1.0.0',
      customPropertyDescriptors: [],
      dependencies: [],
    });
    assert.deepEqual(JSON.parse(JSON.stringify(context.parse(`\n${text}\n`))), JSON.parse(text));
    for (const invalid of [`本地有未提交稿\n${text}`, `${text}\n本地有未提交稿`, `${text}\n${text}`, '[]', 'null']) {
      assert.throws(() => context.parse(invalid));
    }
  });
}

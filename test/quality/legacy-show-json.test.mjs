import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';

const require = createRequire(new URL('../../packages/cli/package.json', import.meta.url));
const ts = require('typescript');

// Execute only actual argv expressions found at the real runCli boundary; never load remote main.
function calls(source, command) {
  const ast = ts.createSourceFile('producer.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const found = [];
  function visit(node) {
    if (ts.isCallExpression(node) && node.expression.getText(ast) === 'runCli') {
      const args = node.arguments[1];
      if (
        args &&
        ts.isArrayLiteralExpression(args) &&
        command.every((word, index) => ts.isStringLiteral(args.elements[index]) && args.elements[index].text === word)
      ) {
        found.push(
          Array.from(vm.runInNewContext(args.getText(ast), { E: ['--env', 'dev'], env: 'dev' }, { timeout: 1000 })),
        );
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return found;
}

for (const [file, count] of [['verify-scenarios.mjs', 4]]) {
  test(`${file}: all ${count} version DTO reads use the explicit JSON contract`, () => {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    const actual = calls(source, ['version', 'show']);
    assert.equal(actual.length, count, 'The fixed real consumer set must not silently shrink');
    for (const argv of actual) {
      assert.equal(argv.filter((value) => value === '--json').length, 1, JSON.stringify(argv));
      assert.deepEqual(argv.slice(-2), ['--env', 'dev']);
    }
    const missing = calls(source.replaceAll("'--json',", ''), ['version', 'show']);
    assert.ok(
      missing.some((argv) => !argv.includes('--json')),
      'The regression stimulus removes an actual argv option',
    );
  });
}

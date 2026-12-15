/** The actual standalone entry must flush its summary and exit despite native PTY handles. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
const ts = createRequire(new URL('../../packages/cli/package.json', import.meta.url))('typescript');

function standaloneEntryBlock(source) {
  const ast = ts.createSourceFile(
    'verify-collection-selection.mjs',
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );
  assert.equal(ast.parseDiagnostics.length, 0);
  const named = (node, name) => Boolean(node && ts.isIdentifier(node) && node.text === name);
  const member = (node, owner, name) =>
    Boolean(node && ts.isPropertyAccessExpression(node) && named(node.expression, owner) && node.name.text === name);
  const argvOne = (node) =>
    Boolean(
      node &&
      ts.isElementAccessExpression(node) &&
      member(node.expression, 'process', 'argv') &&
      ts.isNumericLiteral(node.argumentExpression) &&
      node.argumentExpression.text === '1',
    );
  const matches = ast.statements.filter((node) => {
    if (!ts.isIfStatement(node) || node.elseStatement || !ts.isBlock(node.thenStatement)) return false;
    const condition = node.expression;
    if (
      !ts.isBinaryExpression(condition) ||
      condition.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken ||
      !argvOne(condition.left) ||
      !ts.isBinaryExpression(condition.right) ||
      condition.right.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken
    )
      return false;
    const { left, right } = condition.right;
    if (
      !ts.isCallExpression(left) ||
      !member(left.expression, 'path', 'resolve') ||
      left.arguments.length !== 1 ||
      !argvOne(left.arguments[0]) ||
      !ts.isCallExpression(right) ||
      !named(right.expression, 'fileURLToPath') ||
      right.arguments.length !== 1
    )
      return false;
    const url = right.arguments[0];
    return (
      ts.isPropertyAccessExpression(url) &&
      url.name.text === 'url' &&
      ts.isMetaProperty(url.expression) &&
      url.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
      url.expression.name.text === 'meta'
    );
  });
  assert.equal(matches.length, 1, 'Find exactly one real top-level standalone entry guard.');
  return matches[0].thenStatement.getText(ast);
}

for (const exitCode of [0, 1])
  test(`selection entry flushes and exits ${exitCode} with an outstanding PTY-like handle`, () => {
    const source = readFileSync(new URL('../verify-collection-selection.mjs', import.meta.url), 'utf8');
    const entry = standaloneEntryBlock(source);
    // Only the producer result is substituted. The actual exit/summary entry remains unchanged.
    const program = `process.argv=['node','owned-selection'];
const producer='verify-collection-selection.mjs';
async function runCollectionSelectionCases(){setInterval(()=>{},1000);return {cases:[{status:${JSON.stringify(exitCode ? 'FAIL' : 'PASS')}}],exitCode:${exitCode}};}
${entry}`;
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP)$/iu.test(key)),
    );
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', program], {
      env,
      encoding: 'utf8',
      timeout: 2000,
      maxBuffer: 100_000,
      windowsHide: true,
    });
    assert.ok(!result.error, 'Standalone entry remained alive after recording its result.');
    assert.equal(result.signal, null);
    assert.equal(result.status, exitCode);
    assert.equal(result.stderr, '');
    assert.deepEqual(JSON.parse(result.stdout), {
      producer: 'verify-collection-selection.mjs',
      result: exitCode ? 'FAIL' : 'PASS',
    });
  });

const terminalEntries = [
  { name: 'listing', file: 'verify-collection-listing.mjs', runner: 'runCollectionListingCases' },
  { name: 'readonly', file: 'verify-collection-readonly.mjs', runner: 'runCollectionReadonlyCases' },
  { name: 'rules', file: 'verify-collection-rules.mjs', runner: 'runCollectionRulesCases' },
];
const privateEntryMarker = 'PRIVATE_ENTRY_ERROR';

function probeTerminalEntry(spec, exitCode, eol, caught = false) {
  const source = readFileSync(new URL('../' + spec.file, import.meta.url), 'utf8').replace(/\r?\n/gu, eol);
  const entry = standaloneEntryBlock(source);
  const state = exitCode === 0 ? 'PASS' : exitCode === 3 ? 'BLOCKED' : 'FAIL';
  // Substitute only the runner. Delay actual pipe writes so an early exit cannot pass by luck with small output.
  const program = [
    "process.argv=['node','owned-terminal-entry'];",
    'const producer=' + JSON.stringify(spec.file) + ';',
    'for(const stream of [process.stdout,process.stderr]){const write=stream.write.bind(stream);stream.write=(...args)=>{setImmediate(()=>write(...args));return true;};}',
    'async function ' +
      spec.runner +
      '(){setInterval(()=>{},1000);' +
      (caught
        ? 'throw new Error(' + JSON.stringify(privateEntryMarker) + ');'
        : 'return {cases:[{status:' + JSON.stringify(state) + '}],exitCode:' + exitCode + '};') +
      '}',
    entry,
  ].join('\n');
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP)$/iu.test(key)),
  );
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', program], {
    env,
    encoding: 'utf8',
    timeout: 2000,
    maxBuffer: 100_000,
    windowsHide: true,
  });
  return { result, entry, state };
}

for (const spec of terminalEntries)
  for (const [label, eol] of [
    ['LF', '\n'],
    ['CRLF', '\r\n'],
  ]) {
    for (const exitCode of [0, 1, 3])
      test(spec.name + ' entry ' + label + ' exits ' + exitCode + ' after delayed stdout with held interval', () => {
        const { result, state } = probeTerminalEntry(spec, exitCode, eol);
        assert.equal(result.error?.code ?? null, null, 'Actual standalone entry must finish despite its held handle.');
        assert.equal(result.signal, null);
        assert.equal(result.status, exitCode);
        assert.equal(result.stderr, '');
        assert.deepEqual(JSON.parse(result.stdout), { producer: spec.file, result: state });
        assert.ok(result.stdout.endsWith('\n'));
      });
    test(spec.name + ' entry ' + label + ' catch flushes fixed stderr and exits 1 with held interval', () => {
      const { result, entry } = probeTerminalEntry(spec, 1, eol, true);
      const ast = ts.createSourceFile('actual-entry.mjs', entry, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
      const diagnostics = [];
      const visit = (node) => {
        if (
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === 'write' &&
          ts.isPropertyAccessExpression(node.expression.expression) &&
          node.expression.expression.name.text === 'stderr' &&
          ts.isIdentifier(node.expression.expression.expression) &&
          node.expression.expression.expression.text === 'process'
        )
          diagnostics.push(node);
        ts.forEachChild(node, visit);
      };
      visit(ast);
      assert.equal(diagnostics.length, 1, 'Catch must emit exactly one fixed stderr diagnostic.');
      assert.ok(ts.isStringLiteral(diagnostics[0].arguments[0]), 'Raw caught errors are not diagnostic text.');
      const fixed = diagnostics[0].arguments[0].text;
      assert.ok(fixed.endsWith('\n'));
      assert.equal(result.error?.code ?? null, null);
      assert.equal(result.signal, null);
      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
      assert.equal(result.stderr, fixed);
      assert.ok(!result.stderr.includes(privateEntryMarker));
    });
  }

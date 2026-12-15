/** Execute each producer's actual cleanup block; synthetic fixtures never approve an installed candidate. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cleanupWorkspace } from '../acceptance/cleanup.mjs';

const ts = createRequire(new URL('../../packages/cli/package.json', import.meta.url))('typescript');
const specs = [
  { name: 'form', file: 'verify-collection-form.mjs', runner: 'runCollectionFormCases' },
  { name: 'listing', file: 'verify-collection-listing.mjs', runner: 'runCollectionListingCases' },
];

function actualCleanup(spec) {
  const source = readFileSync(new URL('../' + spec.file, import.meta.url), 'utf8');
  const ast = ts.createSourceFile(spec.file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  assert.equal(ast.parseDiagnostics.length, 0);
  const owners = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && node.name?.text === spec.runner);
  assert.equal(owners.length, 1);
  const matches = owners[0].body.statements.filter((node) => {
    if (!ts.isIfStatement(node) || node.elseStatement || !ts.isBinaryExpression(node.expression)) return false;
    const { left, right, operatorToken } = node.expression;
    return (
      operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
      ts.isPropertyAccessExpression(left) &&
      ts.isIdentifier(left.expression) &&
      left.expression.text === 'result' &&
      left.name.text === 'status' &&
      ts.isStringLiteral(right) &&
      right.text === 'PASS'
    );
  });
  assert.equal(matches.length, 1, 'Exactly one real PASS cleanup branch is exercised.');
  return new Function(
    'observed',
    'result',
    'cleanupWorkspace',
    'console',
    matches[0].getText(ast) + '\nreturn result;',
  );
}

function fixture(t, invalidRole) {
  const temporary = realpathSync(tmpdir());
  const cwd = realpathSync(
    mkdtempSync(
      path.join(
        temporary,
        invalidRole === 'cwd' ? 'freelog-intent-cleanup-invalid-' : 'freelog-collection-recovery-work-',
      ),
    ),
  );
  const controls = realpathSync(
    mkdtempSync(
      path.join(
        temporary,
        invalidRole === 'controls' ? 'freelog-intent-cleanup-invalid-' : 'freelog-collection-recovery-controls-',
      ),
    ),
  );
  t.after(() => {
    for (const owned of [cwd, controls]) {
      assert.equal(path.dirname(owned), temporary);
      assert.match(path.basename(owned), /^freelog-(?:collection-recovery-(?:work|controls)|intent-cleanup-invalid)-/u);
      if (existsSync(owned)) rmSync(owned, { recursive: true, force: false });
    }
  });
  mkdirSync(path.join(cwd, '.freelog/collection-forms/intents'), { recursive: true });
  writeFileSync(path.join(cwd, '.freelog/collection-forms/intents/other_collection.json'), 'opaque untouched intent\n');
  writeFileSync(path.join(cwd, '.freelog/collection-forms/other_collection.json'), 'opaque untouched draft\n');
  writeFileSync(path.join(cwd, 'keep.bin'), Buffer.from([0, 1, 255]));
  writeFileSync(path.join(controls, 'control.json'), 'opaque controls\n');
  return { cwd, controls };
}

function snapshot(root) {
  const rows = [];
  const walk = (relative) => {
    for (const entry of readdirSync(path.join(root, relative), { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const key = path.join(relative, entry.name);
      if (entry.isDirectory()) {
        rows.push({ path: key, kind: 'directory' });
        walk(key);
      } else {
        assert.ok(entry.isFile());
        rows.push({ path: key, kind: 'file', bytes: readFileSync(path.join(root, key)).toString('hex') });
      }
    }
  };
  walk('');
  return rows;
}

function executeCleanup(spec, scene, status = 'PASS') {
  const calls = [],
    logs = [],
    result = { status };
  const cleanup = (target, options) => {
    calls.push({ target, success: options.success, prefixes: options.prefixes });
    return cleanupWorkspace(target, { ...options, log: options.log ?? ((message) => logs.push(message)) });
  };
  actualCleanup(spec)({ scenarios: [scene] }, result, cleanup, { log: (message) => logs.push(message) });
  return { result, calls, logs };
}

for (const spec of specs) {
  test(spec.name + ' cleanup retains intentional intent and controls after strict PASS', (t) => {
    const scene = fixture(t),
      before = [snapshot(scene.cwd), snapshot(scene.controls)];
    const { result, calls, logs } = executeCleanup(spec, scene);
    assert.equal(result.status, 'PASS');
    assert.deepEqual(
      calls.map((call) => ({ target: call.target, success: call.success })),
      [
        { target: scene.cwd, success: false },
        { target: scene.controls, success: false },
      ],
    );
    assert.deepEqual([snapshot(scene.cwd), snapshot(scene.controls)], before);
    assert.match(logs.join('\n'), /RETAIN/iu);
    assert.doesNotMatch(logs.join('\n'), /failed\/incomplete/iu);
  });
  test(spec.name + ' cleanup cannot swallow invalid owned paths or clean a non-PASS scene', (t) => {
    for (const role of ['cwd', 'controls']) {
      const scene = fixture(t, role),
        before = [snapshot(scene.cwd), snapshot(scene.controls)];
      assert.equal(executeCleanup(spec, scene).result.status, 'FAIL');
      assert.deepEqual([snapshot(scene.cwd), snapshot(scene.controls)], before);
    }
    for (const status of ['FAIL', 'BLOCKED']) {
      const scene = fixture(t),
        before = [snapshot(scene.cwd), snapshot(scene.controls)];
      const result = executeCleanup(spec, scene, status);
      assert.equal(result.result.status, status);
      assert.deepEqual(result.calls, []);
      assert.deepEqual([snapshot(scene.cwd), snapshot(scene.controls)], before);
    }
  });
}

test('shared success cleanup still refuses the real nonempty intent; retention does not weaken its guard', (t) => {
  const scene = fixture(t),
    before = [snapshot(scene.cwd), snapshot(scene.controls)];
  assert.throws(
    () =>
      cleanupWorkspace(scene.cwd, { success: true, prefixes: ['freelog-collection-recovery-work-'], log: () => {} }),
    /Pending submission evidence prevents successful cleanup/u,
  );
  assert.deepEqual([snapshot(scene.cwd), snapshot(scene.controls)], before);
});

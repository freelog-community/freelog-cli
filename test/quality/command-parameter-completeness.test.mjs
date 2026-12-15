import assert from 'node:assert/strict';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  commandCompletenessCases,
  commandCompletenessSurface,
  sharedParameterApplicability,
} from '../acceptance/command-parameter-completeness.mjs';

const requireCli = createRequire(new URL('../../packages/cli/package.json', import.meta.url));
const ts = requireCli('typescript');
const commander = requireCli('commander');
const sourceRoot = realpathSync(fileURLToPath(new URL('../../packages/cli/src', import.meta.url)));
const authSourceRoot = realpathSync(fileURLToPath(new URL('../../packages/auth-cli/src', import.meta.url)));
const packageVersion = JSON.parse(
  readFileSync(new URL('../../packages/cli/package.json', import.meta.url), 'utf8'),
).version;
const exhibitEditCommands = new Set(['exhibit update', 'exhibit properties show', 'exhibit properties set']);
const nodeCollectionCommands = new Set([
  'exhibit collection type list',
  'exhibit collection create',
  'exhibit collection list',
  'exhibit collection show',
  'exhibit collection item list',
  'exhibit collection item add',
  'exhibit collection item remove',
  'exhibit collection sort move',
  'exhibit collection sort quick',
  'exhibit collection sort direction',
  'exhibit collection auto show',
  'exhibit collection auto set',
  'exhibit collection auto on',
  'exhibit collection auto off',
]);

// Evaluate actual command factories and createProgram in memory. No bin/index, domain,
// SDK, credential backend or filesystem action may execute; parsing omissions must fail first.
function actualProgramFactory() {
  const modules = new Map();
  const forbidden = (name) =>
    new Proxy(
      function forbidExecution() {
        throw new Error(`UNEXPECTED_REGISTRATION_EFFECT:${name}`);
      },
      {
        get: (_target, key) => (key === '__esModule' ? true : forbidden(`${name}.${String(key)}`)),
      },
    );
  const load = (file) => {
    const authModule = file.startsWith(`${authSourceRoot}${path.sep}`);
    const root = authModule ? authSourceRoot : sourceRoot;
    const relative = path.relative(root, file).split(path.sep).join('/');
    assert.ok(relative && !relative.startsWith('../') && !path.isAbsolute(relative));
    assert.notEqual(relative, 'bin/index.ts');
    if (modules.has(file)) return modules.get(file).exports;
    const module = { exports: {} };
    modules.set(file, module);
    const request = (specifier) => {
      if (specifier === 'commander') return commander;
      if (specifier === 'node:path') return path;
      if (specifier === '@freelog-cli/auth-cli')
        return {
          ...load(path.join(authSourceRoot, 'module/register.ts')),
          ...load(path.join(authSourceRoot, 'module/contract.ts')),
          ...load(path.join(authSourceRoot, 'module/error.ts')),
        };
      if (!specifier.startsWith('.')) return forbidden(specifier);
      const target = path.resolve(path.dirname(file), specifier);
      const resolved = [target, target.replace(/\.js$/u, '.ts'), `${target}.ts`, path.join(target, 'index.ts')].find(
        (candidate) => existsSync(candidate) && candidate.endsWith('.ts'),
      );
      if (!resolved) return forbidden(specifier);
      const local = path.relative(root, resolved).split(path.sep).join('/');
      if (authModule) {
        if (
          [
            'module/register.ts',
            'module/contract.ts',
            'module/error.ts',
            'commands/register.ts',
            'commands/node.ts',
          ].includes(local)
        )
          return load(resolved);
        return forbidden(`auth-cli/${local}`);
      }
      if (local === 'core/packageVersion.ts') return { packageVersion: () => packageVersion };
      if (
        local.startsWith('commands/') ||
        ['core/cliArgs.ts', 'core/usageDocs.ts', 'adapters/authModuleHost.ts'].includes(local)
      )
        return load(resolved);
      return forbidden(local);
    };
    const emitted = ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText;
    vm.runInNewContext(`(function(require,module,exports){${emitted}\n})`, Object.create(null), { timeout: 3000 })(
      request,
      module,
      module.exports,
    );
    return module.exports;
  };
  return load(path.join(sourceRoot, 'bin/program.ts')).createProgram;
}

const createProgram = actualProgramFactory();

/** Decode only the approved snapshot's static array/object literals; never execute snapshot text. */
function approvedSurface() {
  const text = readFileSync(
    new URL('../../packages/cli/tests/architecture/__snapshots__/command-contracts.test.ts.snap', import.meta.url),
    'utf8',
  );
  const from = text.indexOf(' = `'),
    to = text.lastIndexOf('`');
  assert.ok(from >= 0 && to > from);
  const source = ts.createSourceFile(
    'approved.ts',
    `const value = ${text.slice(from + 4, to)};`,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  function literal(node) {
    if (ts.isArrayLiteralExpression(node)) return node.elements.map(literal);
    if (ts.isObjectLiteralExpression(node))
      return Object.fromEntries(
        node.properties.map((property) => {
          assert.ok(
            ts.isPropertyAssignment(property) && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)),
          );
          return [property.name.text, literal(property.initializer)];
        }),
      );
    if (ts.isStringLiteral(node)) return node.text;
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
    if (ts.isIdentifier(node) && node.text === 'undefined') return undefined;
    throw new Error('The approved command snapshot contains a nonliteral value.');
  }
  return literal(source.statements[0].declarationList.declarations[0].initializer);
}

function actualSurface(command, parents = []) {
  const parts = [...parents, command.name()];
  const own = {
    command: parts.slice(1).join(' ') || '<root>',
    args: command.registeredArguments.map((arg) => ({ name: arg.name(), required: arg.required })),
    valueOptions: command.options
      .filter((option) => option.required && !['--env', '--cwd', '--resource'].includes(option.long))
      .map((option) => option.flags),
    requiredOptions: command.options.filter((option) => option.mandatory).map((option) => option.flags),
  };
  return [own, ...command.commands.flatMap((child) => actualSurface(child, parts))];
}

/** Observe parser results without running a CLI entry or allowing business dependencies to execute. */
async function parserOutcome(argv) {
  const program = createProgram();
  let stdout = '',
    stderr = '',
    hookReached = false,
    error = null;
  const observe = (command) => {
    command.exitOverride().configureOutput({
      writeOut: (text) => {
        stdout += text;
      },
      writeErr: (text) => {
        stderr += text;
      },
    });
    command.commands.forEach(observe);
  };
  observe(program);
  program.hook('preAction', () => {
    hookReached = true;
    throw new Error('UNEXPECTED_ACTION');
  });
  try {
    await program.parseAsync([...argv], { from: 'user' });
  } catch (caught) {
    error = { code: caught.code ?? null, exitCode: caught.exitCode ?? null };
  }
  return { stdout, stderr, hookReached, error };
}

/** The raw Commander parser is not runCli: it retains framework exit1 and diagnostics before the public adapter. */
function expectedOutcome(item) {
  return {
    stdout: '',
    stderr:
      item.missing.kind === 'argument'
        ? `error: missing required argument '${item.missing.name}'\n`
        : `error: option '${item.missing.flags}' argument missing\n`,
    hookReached: false,
    error: { code: item.expected.commanderCode, exitCode: 1 },
  };
}

test('fixed manifest covers 126 active command entries and checks registration drift', () => {
  assert.equal(commandCompletenessSurface.length, 126);
  assert.equal(commandCompletenessCases.length, 567);
  const actual = actualSurface(createProgram());
  for (const expected of commandCompletenessSurface) {
    const found = actual.find((item) => item.command === expected.command);
    assert.ok(found, expected.command);
    assert.deepEqual(found.valueOptions, expected.valueOptions);
    assert.deepEqual(found.requiredOptions, expected.requiredOptions);
    assert.deepEqual(
      found.args.filter((arg) => arg.required).map((arg) => arg.name),
      expected.requiredArgs,
    );
  }
  assert.equal(actual.length, approvedSurface().length);
  assert.equal(new Set(commandCompletenessCases.map((item) => item.id)).size, 567);
});

test('567 fixed parser omissions reference active commands and mandatory inputs', () => {
  assert.equal(commandCompletenessSurface.length, 126);
  assert.equal(commandCompletenessCases.length, 567);
  for (const item of commandCompletenessCases) {
    const command = commandCompletenessSurface.find((entry) => entry.command === item.command);
    assert.ok(command, item.command);
    const inputs =
      item.missing.kind === 'shared-option'
        ? ['--env', '--cwd', '--resource']
        : item.missing.kind === 'option'
          ? command.valueOptions.map((flags) => flags.split(' ')[0])
          : command.requiredArgs;
    assert.ok(inputs.includes(item.missing.name), item.id);
  }
  assert.equal(new Set(commandCompletenessCases.map((item) => item.id)).size, 567);
});

test('node collections add fourteen independent parser surfaces with exactly 42 shared-value, 17 local-value and 11 positional omissions', async () => {
  const added = commandCompletenessCases.filter((item) => nodeCollectionCommands.has(item.command));
  assert.deepEqual(
    Object.fromEntries(
      [...nodeCollectionCommands].map((command) => [command, added.filter((item) => item.command === command).length]),
    ),
    {
      'exhibit collection type list': 3,
      'exhibit collection create': 10,
      'exhibit collection list': 5,
      'exhibit collection show': 4,
      'exhibit collection item list': 6,
      'exhibit collection item add': 5,
      'exhibit collection item remove': 5,
      'exhibit collection sort move': 6,
      'exhibit collection sort quick': 5,
      'exhibit collection sort direction': 4,
      'exhibit collection auto show': 4,
      'exhibit collection auto set': 5,
      'exhibit collection auto on': 4,
      'exhibit collection auto off': 4,
    },
  );
  assert.deepEqual(
    ['shared-option', 'option', 'argument'].map((kind) => added.filter((item) => item.missing.kind === kind).length),
    [42, 17, 11],
  );
  for (const item of added) assert.match(item.id, /^COMMAND\.PARAMETER\.PARSER_REQUIRED_EXHIBIT__COLLECTION__/u);
  const quickArgument = added.find(
    (item) => item.command === 'exhibit collection sort quick' && item.missing.kind === 'argument',
  );
  assert.deepEqual(quickArgument.action.argv, ['exhibit', 'collection', 'sort', 'quick', '--by', 'added']);
  assert.deepEqual(await parserOutcome(quickArgument.action.argv), expectedOutcome(quickArgument));
  for (const [tail, flag] of [
    [['item', 'add', 'synthetic-collection'], '--exhibit <id>'],
    [['item', 'remove', 'synthetic-collection'], '--item <id>'],
    [['sort', 'move', 'synthetic-collection', '--item', 'synthetic-item'], '--position <n>'],
    [['sort', 'quick', 'synthetic-collection'], '--by <field>'],
    [['auto', 'set', 'synthetic-collection'], '--file <path>'],
  ]) {
    const actual = await parserOutcome(['exhibit', 'collection', ...tail]);
    assert.deepEqual(actual, {
      stdout: '',
      stderr: `error: required option '${flag}' not specified\n`,
      hookReached: false,
      error: { code: 'commander.missingMandatoryOptionValue', exitCode: 1 },
    });
  }
});

test('exhibit editing adds exactly the declared shared flags, value flags and required exhibitId inputs', () => {
  const actual = commandCompletenessCases.filter((item) => exhibitEditCommands.has(item.command));
  assert.deepEqual(
    actual.map((item) => item.action.argv),
    [
      ['exhibit', 'update', '--env'],
      ['exhibit', 'update', '--cwd'],
      ['exhibit', 'update', '--resource'],
      ['exhibit', 'update', '--title'],
      ['exhibit', 'update', '--intro'],
      ['exhibit', 'update', '--tag'],
      ['exhibit', 'update', '--cover'],
      ['exhibit', 'update'],
      ['exhibit', 'properties', 'show', '--env'],
      ['exhibit', 'properties', 'show', '--cwd'],
      ['exhibit', 'properties', 'show', '--resource'],
      ['exhibit', 'properties', 'show'],
      ['exhibit', 'properties', 'set', '--env'],
      ['exhibit', 'properties', 'set', '--cwd'],
      ['exhibit', 'properties', 'set', '--resource'],
      ['exhibit', 'properties', 'set', '--file'],
      ['exhibit', 'properties', 'set', '--file', 'synthetic-value'],
    ],
  );
  assert.deepEqual(
    actual.filter((item) => item.missing.kind === 'argument').map((item) => [item.command, item.missing.name]),
    [
      ['exhibit update', 'exhibitId'],
      ['exhibit properties show', 'exhibitId'],
      ['exhibit properties set', 'exhibitId'],
    ],
  );
  assert.equal(actual.filter((item) => item.missing.kind === 'shared-option').length, 9);
  assert.equal(actual.filter((item) => item.missing.kind === 'option').length, 5);
  assert.equal(
    actual.some((item) => item.missing.name === '--clear-tags'),
    false,
  );
});

test('properties set distinguishes a missing mandatory file, a missing file value and a missing exhibitId before business execution', async () => {
  for (const [argv, code, stderr] of [
    [
      ['exhibit', 'properties', 'set', 'synthetic-exhibit'],
      'commander.missingMandatoryOptionValue',
      "error: required option '--file <path>' not specified\n",
    ],
    [
      ['exhibit', 'properties', 'set', 'synthetic-exhibit', '--file'],
      'commander.optionMissingArgument',
      "error: option '--file <path>' argument missing\n",
    ],
    [
      ['exhibit', 'properties', 'set', '--file', 'synthetic-properties.json'],
      'commander.missingArgument',
      "error: missing required argument 'exhibitId'\n",
    ],
  ]) {
    assert.deepEqual(await parserOutcome(argv), {
      stdout: '',
      stderr,
      hookReached: false,
      error: { code, exitCode: 1 },
    });
  }
});

test('every fixed omission fails in the real Commander tree before any preAction or business dependency executes', async () => {
  for (const item of commandCompletenessCases) {
    assert.deepEqual(await parserOutcome(item.action.argv), expectedOutcome(item), item.id);
  }
});

test('a different missing flag or unknown flag cannot satisfy the original exact error oracle', async () => {
  const item = commandCompletenessCases.find((value) => value.command === 'status' && value.missing.name === '--env');
  for (const argv of [
    ['status', '--cwd'],
    ['status', '--unregistered-option'],
  ]) {
    const actual = await parserOutcome(argv);
    assert.notDeepEqual(actual, expectedOutcome(item));
    assert.equal(actual.stdout, '');
    assert.equal(actual.error.exitCode, 1);
    assert.equal(actual.hookReached, false);
  }
});

test('mandatory options are supplied before testing required rename/sort positionals, so an unrelated error cannot count', async () => {
  for (const command of ['collection item rename', 'exhibit policy set']) {
    const item = commandCompletenessCases.find(
      (value) => value.command === command && value.missing.kind === 'argument',
    );
    const unrelated = await parserOutcome(item.commandPath);
    assert.equal(unrelated.error.code, 'commander.missingMandatoryOptionValue');
    assert.notDeepEqual(unrelated, expectedOutcome(item));
    assert.deepEqual(await parserOutcome(item.action.argv), expectedOutcome(item));
  }
});

test('login, node and collection resolution parser classes are explicit and cannot be replaced by unrelated omissions', async () => {
  for (const [command, kind, name, wrong] of [
    ['login', 'option', '--method', ['login', '--method', 'wechat']],
    ['node update', 'option', '--logo', ['node', 'update', '--cover']],
    ['node theme current', 'option', '--node', ['node', 'theme', 'current', '--page']],
    ['collection item auth resolve', 'option', '--sign-policy', ['collection', 'item', 'auth', 'resolve', '--unknown']],
    ['node show', 'argument', 'nodeId', ['node', 'show', '--env']],
  ]) {
    const item = commandCompletenessCases.find(
      (value) => value.command === command && value.missing.kind === kind && value.missing.name === name,
    );
    assert.ok(item, `${command}: missing fixed class ${name}`);
    assert.deepEqual(await parserOutcome(item.action.argv), expectedOutcome(item), item.id);
    const actual = await parserOutcome(wrong);
    assert.notDeepEqual(actual, expectedOutcome(item), item.id);
    assert.equal(actual.hookReached, false);
  }
});

test('a repaired input is not a parser omission and cannot use a business failure as parser evidence', async () => {
  const item = commandCompletenessCases.find((value) => value.command === 'status' && value.missing.name === '--env');
  const actual = await parserOutcome(['status', '--env', 'dev']);
  assert.notDeepEqual(actual, expectedOutcome(item));
  // The deliberately closed dependency boundary stops the actual preAction;
  // no authentication, SDK, TTY or filesystem action is supplied to this test.
  assert.deepEqual(actual.error, { code: null, exitCode: null });
  assert.equal(actual.stderr, '');
});

test('630 source/design fact cells describe 126 active commands without claiming business PASS', () => {
  assert.equal(sharedParameterApplicability.length, 630);
  assert.equal(new Set(sharedParameterApplicability.map((item) => item.command)).size, 126);
  assert.ok(
    sharedParameterApplicability.every(
      (item) => !/^(version dep|collection dep|exhibit authorization|payment)( |$)/u.test(item.command),
    ),
  );
});

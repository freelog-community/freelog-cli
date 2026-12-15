import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { focusedArguments, focusedFilters } from '../../scripts/quality/test-focus.mjs';

test('focused runs take explicit test files and bounded test directories', () => {
  const [file, directory] = focusedFilters(['tests/core/shared-option-values.test.ts', 'tests\\platform\\']);
  assert.equal(path.isAbsolute(file), true);
  assert.equal(path.basename(file), 'shared-option-values.test.ts');
  assert.equal(path.basename(directory), 'platform');
  assert.ok(directory.endsWith(path.sep));
});

test('empty or malformed selections cannot run the full suite or hide an unselected path', () => {
  assert.throws(() => focusedFilters([]), /用法/u);
  for (const invalid of [
    'tests',
    '--passWithNoTests',
    'tests/../src',
    'tests/setup.ts',
    'tests/helpers',
    'tests/missing',
  ]) {
    assert.throws(() => focusedFilters(['tests/core', invalid]));
  }
});

test('focused runs require explicit opt-in to a bounded worker count', () => {
  const file = 'tests/core/shared-option-values.test.ts';
  assert.ok(focusedArguments([file]).includes('--maxWorkers=1'));
  for (const workers of ['2', '4'])
    assert.ok(focusedArguments(['--workers', workers, file]).includes(`--maxWorkers=${workers}`));
  for (const argv of [
    ['--workers'],
    ['--workers', '2'],
    ['--workers', '99', file],
    ['--workers', '2', '--workers', '4', file],
  ])
    assert.throws(() => focusedArguments(argv));
});

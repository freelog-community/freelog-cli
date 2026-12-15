import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { prepareInteractiveTerminal } from '../../packages/cli/src/platform/os/interactive-terminal.mjs';

// Design-derived equivalence classes: one trigger, each independent exclusion,
// absent capability, and both other supported OS families. Expectations are
// explicit, rather than a second copy of the production eligibility condition.
const environmentCases = [
  {
    name: 'interactive Windows restores default editing',
    platform: 'win32',
    input: { isTTY: true },
    output: { isTTY: true },
    before: { TERM: 'dumb' },
    expected: {},
  },
  {
    name: 'Windows leaves an absent TERM absent',
    platform: 'win32',
    input: { isTTY: true },
    output: { isTTY: true },
    before: {},
    expected: {},
  },
  {
    name: 'Windows preserves an explicit capable terminal',
    platform: 'win32',
    input: { isTTY: true },
    output: { isTTY: true },
    before: { TERM: 'xterm-256color' },
    expected: { TERM: 'xterm-256color' },
  },
  {
    name: 'Windows does not normalize redirected input',
    platform: 'win32',
    input: { isTTY: false },
    output: { isTTY: true },
    before: { TERM: 'dumb' },
    expected: { TERM: 'dumb' },
  },
  {
    name: 'Windows does not normalize redirected output',
    platform: 'win32',
    input: { isTTY: true },
    output: { isTTY: false },
    before: { TERM: 'dumb' },
    expected: { TERM: 'dumb' },
  },
  {
    name: 'missing TTY capabilities do not qualify as interactive',
    platform: 'win32',
    input: {},
    output: {},
    before: { TERM: 'dumb' },
    expected: { TERM: 'dumb' },
  },
  {
    name: 'macOS preserves its terminal declaration',
    platform: 'darwin',
    input: { isTTY: true },
    output: { isTTY: true },
    before: { TERM: 'dumb' },
    expected: { TERM: 'dumb' },
  },
  {
    name: 'Linux preserves its terminal declaration',
    platform: 'linux',
    input: { isTTY: true },
    output: { isTTY: true },
    before: { TERM: 'dumb' },
    expected: { TERM: 'dumb' },
  },
];

for (const { name, platform, input, output, before, expected } of environmentCases) {
  test(name, () => {
    const env = { ...before, OTHER: 'preserved' };
    const options = { platform, input, output, env };
    prepareInteractiveTerminal(options);
    assert.deepEqual(env, { ...expected, OTHER: 'preserved' });
    prepareInteractiveTerminal(options);
    assert.deepEqual(env, { ...expected, OTHER: 'preserved' }, 'idempotent, preserving unrelated entries');
  });
}

for (const key of ['\u0008', '\u007f']) {
  test(`real Node readline edits Backspace ${key.codePointAt(0)} without answer contamination`, () => {
    const adapter = new URL('../../packages/cli/src/platform/os/interactive-terminal.mjs', import.meta.url).href;
    const source = `
      import { PassThrough } from 'node:stream';
      import { createInterface } from 'node:readline';
      import { prepareInteractiveTerminal } from ${JSON.stringify(adapter)};
      process.env.TERM = 'dumb';
      prepareInteractiveTerminal({ platform: 'win32', input: { isTTY: true }, output: { isTTY: true } });
      const input = new PassThrough();
      const output = new PassThrough();
      output.resume();
      const rl = createInterface({ input, output, terminal: true });
      rl.once('line', answer => { process.stdout.write(JSON.stringify({ answer })); rl.close(); });
      input.write(${JSON.stringify(`synthetic-user-123x${key}\r`)});
    `;
    // No inherited credentials, hooks or external calls; only Node standard streams.
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', source], {
      encoding: 'utf8',
      timeout: 5000,
      env: {},
    });
    assert.equal(Boolean(result.error || result.signal), false, 'probe must exit without forced termination');
    assert.equal(result.status, 0);
    assert.deepEqual(JSON.parse(result.stdout), { answer: 'synthetic-user-123' });
  });
}

test('CLI prepares terminal after Node version validation, before platform and command loading', () => {
  const source = readFileSync(new URL('../../packages/cli/src/bin/index.ts', import.meta.url), 'utf8');
  // A limited source-order guard, not proof that a built CLI or real TTY worked.
  const preparedAt = source.indexOf('  prepareInteractiveTerminal();');
  const validatedAt = source.indexOf('if (!isSupportedNodeVersion(');
  const bootstrapAt = source.indexOf("await import('../platform/bootstrap')");
  const commandsAt = source.indexOf("await import('./program')");
  assert.ok([preparedAt, validatedAt, bootstrapAt, commandsAt].every((position) => position >= 0));
  assert.ok(preparedAt > validatedAt);
  assert.ok(preparedAt < bootstrapAt);
  assert.ok(preparedAt < commandsAt);
});

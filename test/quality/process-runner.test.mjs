import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { defaultRunner } from '../../scripts/release/core.mjs';

test('standard PATH npm launcher receives literal argv without handwritten JS-entry discovery', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'freelog-runner-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tools = path.join(root, '工具 With Spaces &(safe)');
  mkdirSync(tools);
  const echo = path.join(tools, 'echo.cjs');
  writeFileSync(echo, 'process.stdout.write(JSON.stringify(process.argv.slice(2)))');
  const launcher = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  writeFileSync(
    path.join(tools, launcher),
    process.platform === 'win32'
      ? `@echo off\r\n"${process.execPath}" "%~dp0echo.cjs" %*\r\n`
      : `#!/usr/bin/env node\nrequire(${JSON.stringify(echo)})\n`,
    { mode: 0o755 },
  );
  const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
  const before = process.env[pathKey];
  process.env[pathKey] = `${tools}${path.delimiter}${before ?? ''}`;
  t.after(() => {
    if (before === undefined) delete process.env[pathKey];
    else process.env[pathKey] = before;
  });
  const args = ['--version', 'a b', '中文', '&()^%!', '& echo BAD > injected.txt'];
  const result = defaultRunner('npm', args, { cwd: root, timeoutMs: 10_000 });
  assert.equal(result.status, 0, 'launcher must complete normally');
  assert.equal(Boolean(result.error), false, 'launcher must not return a process error');
  assert.deepEqual(JSON.parse(result.stdout), args);
  assert.equal(existsSync(path.join(root, 'injected.txt')), false);
});

test('runner preserves exact output and normal nonzero exits', () => {
  const result = defaultRunner(
    process.execPath,
    ['-e', 'process.stdout.write("out\\n");process.stderr.write("err\\n");process.exit(7)'],
    { timeoutMs: 10_000 },
  );
  assert.equal(result.status, 7);
  assert.equal(Boolean(result.error), false);
  assert.equal(result.stdout, 'out\n');
  assert.equal(result.stderr, 'err\n');
});

test('missing executable and timed-out zero-exit handlers remain process failures', () => {
  const missing = defaultRunner('freelog-synthetic-missing-command-791b', [], { timeoutMs: 1_000 });
  assert.ok(missing.status !== 0 || missing.error, 'a missing command must never be a successful process');
  const timeout = defaultRunner(
    process.execPath,
    ['-e', 'process.on("SIGTERM",()=>process.exit(0));setInterval(()=>{},1000)'],
    { timeoutMs: 200 },
  );
  assert.ok(timeout.error, 'timeout cannot become a successful zero exit');
});

test('output exceeding the process limit is a failure with only a fixed safe error', () => {
  const result = defaultRunner(process.execPath, ['-e', 'process.stdout.write("x".repeat(17*1024*1024))'], {
    timeoutMs: 10_000,
  });
  assert.ok(result.error, 'output overflow must not become a successful exit');
  assert.equal(result.error.message, 'PROCESS_EXECUTION_FAILED');
  assert.equal(Object.hasOwn(result.error, 'cause'), false);
});

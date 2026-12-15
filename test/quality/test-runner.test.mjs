import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { runTests } from '../../scripts/quality/test.mjs';

const serial = path.resolve('test/quality/static.test.mjs');
const release = path.resolve('test/quality/release-candidate.test.mjs');
function harness(spawnError) {
  const calls = [],
    timers = [],
    output = { stdout: '', stderr: '' };
  const options = {
    spawn(...args) {
      calls.push({ args });
      if (spawnError) throw spawnError;
      const child = new EventEmitter();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.kills = [];
      child.kill = (signal) => {
        child.kills.push(signal);
        return true;
      };
      child.finish = (code = 0, signal = null) => {
        child.emit('exit', code, signal);
        child.stdout.end();
        child.stderr.end();
        child.emit('close', code, signal);
      };
      calls.at(-1).child = child;
      return child;
    },
    setTimer(callback, ms) {
      const timer = { callback, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer(timer) {
      timer.cleared = true;
    },
    stdout: {
      write(text) {
        output.stdout += text;
      },
    },
    stderr: {
      write(text) {
        output.stderr += text;
      },
    },
  };
  return { calls, timers, output, options };
}

test('two isolated lanes retain every file exactly once, serial arguments and the shared twelve-minute deadline', async () => {
  const h = harness();
  const pending = runTests([serial, release], h.options);
  assert.equal(h.calls.length, 2);
  assert.deepEqual(h.calls.flatMap(({ args }) => args[1].slice(3)).sort(), [serial, release].sort());
  for (const { args } of h.calls) {
    assert.equal(args[0], process.execPath);
    assert.deepEqual(args[1].slice(0, 3), ['--test', '--test-concurrency=1', '--test-reporter=tap']);
    assert.deepEqual(args[2], { stdio: ['ignore', 'pipe', 'pipe'] });
  }
  assert.deepEqual(
    h.timers.map(({ ms }) => ms),
    [720_000],
  );
  let settled = false;
  pending.then(() => {
    settled = true;
  });
  h.calls[0].child.finish();
  await Promise.resolve();
  assert.equal(settled, false, 'one successful lane cannot approve the unfinished lane');
  h.calls[1].child.finish();
  await pending;
  assert.equal(h.timers[0].cleared, true);
  assert.equal(h.timers.length, 1, 'success never needs cancellation cleanup timers');
});

test('one-lane subsets remain valid and invalid file inventories fail before any spawn', async () => {
  for (const files of [[serial], [release]]) {
    const h = harness();
    const pending = runTests(files, h.options);
    assert.equal(h.calls.length, 1);
    h.calls[0].child.finish();
    await pending;
  }
  for (const files of [[], undefined, [serial, serial], ['relative.test.mjs'], [path.resolve('x.txt')]]) {
    const h = harness();
    await assert.rejects(async () => runTests(files, h.options));
    assert.equal(h.calls.length, 0);
  }
});

test('only the audited repository release suite overlaps; an external same-name file stays serial', async () => {
  const external = path.resolve('external/release-candidate.test.mjs');
  const h = harness(),
    pending = runTests([external, release, serial], h.options);
  assert.deepEqual(h.calls[0].args[1].slice(3), [release]);
  assert.deepEqual(h.calls[1].args[1].slice(3), [external, serial].sort());
  for (const { child } of h.calls) child.finish();
  await pending;
});

test('both streams retain lane attribution, UTF-8 chunks and final unterminated lines', async () => {
  const h = harness(),
    pending = runTests([serial, release], h.options);
  for (const { args, child } of h.calls) {
    const lane = args[1].includes(release) ? 'release' : 'serial';
    const bytes = Buffer.from('分块\n末行');
    child.stdout.write(bytes.subarray(0, 2));
    child.stdout.end(bytes.subarray(2));
    child.stderr.end('diagnostic\n');
    await new Promise((resolve) => setImmediate(resolve));
    child.finish();
    assert.ok(h.output.stdout.includes(`[quality:${lane}:stdout] 分块\n`));
    assert.ok(h.output.stdout.includes(`[quality:${lane}:stdout] 末行\n`));
    assert.ok(h.output.stderr.includes(`[quality:${lane}:stderr] diagnostic\n`));
  }
  await pending;
});

test('timeout is permanently failed before synchronous kill exits and each live child is killed once', async () => {
  const h = harness();
  const pending = runTests([serial, release], h.options);
  for (const { child } of h.calls)
    child.kill = (signal) => {
      child.kills.push(signal);
      child.finish();
      return true;
    };
  h.timers[0].callback();
  await assert.rejects(pending, /QUALITY_TEST_TIMEOUT/u);
  assert.deepEqual(
    h.calls.map(({ child }) => child.kills),
    [['SIGKILL'], ['SIGKILL']],
  );
  assert.equal(
    h.timers.every(({ cleared }) => cleared),
    true,
  );
});

test('nonzero, signal, missing status and spawn error cannot become success after another lane exits zero', async () => {
  for (const [code, signal, error, expected] of [
    [1, null, false, /QUALITY_TEST_FAILED/u],
    [0, 'SIGTERM', false, /QUALITY_TEST_INCOMPLETE/u],
    [null, null, false, /QUALITY_TEST_INCOMPLETE/u],
    [0, null, true, /QUALITY_TEST_INCOMPLETE/u],
  ]) {
    const h = harness(),
      pending = runTests([serial, release], h.options);
    const rejected = assert.rejects(pending, expected);
    if (error) h.calls[0].child.emit('error', new Error('synthetic spawn failure'));
    h.calls[0].child.finish(code, signal);
    h.calls[1].child.finish();
    await rejected;
    assert.equal(h.calls[1].child.kills.length, 1);
  }
  const h = harness(new Error('synthetic synchronous spawn failure'));
  await assert.rejects(runTests([serial, release], h.options), /QUALITY_TEST_INCOMPLETE/u);
  assert.equal(h.timers[0].cleared, true);
});

test('later failure does not kill an already exited successful child', async () => {
  const h = harness(),
    pending = runTests([serial, release], h.options);
  const rejected = assert.rejects(pending, /QUALITY_TEST_FAILED/u);
  h.calls[0].child.finish();
  h.calls[1].child.finish(1);
  await rejected;
  assert.deepEqual(
    h.calls.map(({ child }) => child.kills),
    [[], []],
  );
});

test('stream errors and thrown termination remain failed until the real close event', async () => {
  const h = harness(),
    pending = runTests([serial], h.options);
  const rejected = assert.rejects(pending, /QUALITY_TEST_INCOMPLETE/u);
  let settled = false;
  pending.catch(() => {
    settled = true;
  });
  h.calls[0].child.kill = (signal) => {
    h.calls[0].child.kills.push(signal);
    throw new Error('synthetic kill error');
  };
  h.calls[0].child.stdout.emit('error', new Error('synthetic stream error'));
  await Promise.resolve();
  assert.equal(settled, false);
  h.calls[0].child.finish();
  await rejected;
  assert.deepEqual(h.calls[0].child.kills, ['SIGKILL']);
});

test('failed children get their own bounded pipe cleanup after exit, including late exits', async () => {
  const h = harness(),
    pending = runTests([serial, release], h.options);
  const rejected = assert.rejects(pending, /QUALITY_TEST_TIMEOUT/u);
  h.timers[0].callback();
  const a = h.calls[0].child,
    b = h.calls[1].child;
  a.emit('exit', null, 'SIGKILL');
  assert.equal(h.timers[1].ms, 2_000);
  h.timers[1].callback();
  assert.equal(a.stdout.destroyed && a.stderr.destroyed, true);
  assert.equal(b.stdout.destroyed, false, 'still-running child must not have pipes discarded');
  a.emit('close', null, 'SIGKILL');
  b.emit('exit', null, 'SIGKILL');
  assert.equal(h.timers[2].ms, 2_000, 'late exit also has a fresh bounded pipe cleanup');
  h.timers[2].callback();
  b.emit('close', null, 'SIGKILL');
  await rejected;
  assert.equal(
    h.timers.every(({ cleared }) => cleared),
    true,
  );
});

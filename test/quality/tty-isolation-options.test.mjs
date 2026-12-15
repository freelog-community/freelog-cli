/** Driver controls only; not actual PTY or installed candidate evidence. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { runTty } from '../tty-driver.mjs';

async function deviceQuery(chunks, { steps = [], failWrite = false, maxOutputBytes = 1000 } = {}) {
  const writes = [];
  let kills = 0,
    onExit;
  const result = await runTty({
    cwd: process.cwd(),
    program: 'not-executed',
    args: [],
    steps,
    timeoutSeconds: 0.1,
    maxOutputBytes,
    spawn: () => ({
      pid: 1234,
      onData(callback) {
        queueMicrotask(() => {
          for (const chunk of chunks) callback(chunk);
          onExit({ exitCode: 0, signal: 0 });
        });
        return { dispose() {} };
      },
      onExit(callback) {
        onExit = callback;
        return { dispose() {} };
      },
      write(value) {
        if (failWrite) throw new Error('synthetic-private-detail');
        writes.push(value);
      },
      kill() {
        kills++;
        onExit({ exitCode: 0, signal: 0 });
      },
    }),
  });
  return { result, writes, kills };
}
for (const query of ['\u001b[c', '\u001b[0c']) {
  for (let split = 0; split <= query.length; split++)
    test(`DA1 ${JSON.stringify(query)} split ${split} replies once without consuming a user step`, async () => {
      const { result, writes } = await deviceQuery([query.slice(0, split), query.slice(split), 'prompt'], {
        steps: [{ expect: 'prompt', send: '\r' }],
      });
      assert.deepEqual(writes, ['\u001b[?1;0c', '\r']);
      assert.equal(result.stdout, `${query}prompt`);
      assert.equal(result.completed, true);
      assert.equal(result.completedSteps, 1);
      assert.deepEqual(result.matchedPrompts, ['prompt']);
    });
}
test('DA1 replies are per complete query, not duplicated by following data or sent for other protocols', async () => {
  const chunks = ['\u001b[c', 'after', '\u001b[0', 'c', '\u001b[?1;0c\u001b[>0c\u001b[1c\u001b[6n'];
  const { result, writes } = await deviceQuery(chunks);
  assert.deepEqual(writes, ['\u001b[?1;0c', '\u001b[?1;0c']);
  assert.equal(result.stdout, chunks.join(''));
  assert.equal(result.completed, true);
});
test('DA1 reply failure is bounded and cannot be rescued by exit0', async () => {
  const { result, kills } = await deviceQuery(['\u001b[c'], { failWrite: true });
  assert.equal(result.completed, false);
  assert.notEqual(result.status, 0);
  assert.equal(kills, 1);
  assert.equal(result.stderr, 'PTY input delivery failed.');
  assert.ok(!result.stderr.includes('synthetic-private-detail'));
});
test('overflow fails before any device response, including late data after termination', async () => {
  const { result, writes } = await deviceQuery(['\u001b[c'.repeat(40), '\u001b[c'], { maxOutputBytes: 100 });
  assert.equal(result.completed, false);
  assert.deepEqual(writes, []);
});
test('an explicit isolated env reaches PTY unchanged, and actual child pid is observed', async () => {
  const isolated = { SAFE_ONLY: 'synthetic' };
  let seen, pid;
  const result = await runTty({
    cwd: process.cwd(),
    program: 'not-executed',
    args: [],
    steps: [],
    env: isolated,
    onSpawn: (p) => {
      pid = p;
    },
    spawn: (_program, _args, options) => {
      seen = options.env;
      return {
        pid: 1234,
        onData() {
          return { dispose() {} };
        },
        onExit(cb) {
          queueMicrotask(() => cb({ exitCode: 0, signal: 0 }));
          return { dispose() {} };
        },
        destroy() {},
        kill() {},
      };
    },
  });
  assert.equal(result.status, 0);
  assert.equal(result.completed, true);
  assert.ok(seen === isolated, 'PTY ignored the explicit isolated environment; values intentionally not printed.');
  assert.equal(pid, 1234);
});
test('output beyond the fixed limit cannot be reported as a complete successful transcript', async () => {
  const result = await runTty({
    cwd: process.cwd(),
    program: 'not-executed',
    args: [],
    steps: [],
    maxOutputBytes: 100,
    timeoutSeconds: 0.1,
    spawn: () => ({
      pid: 1234,
      onData(cb) {
        queueMicrotask(() => cb('X'.repeat(101)));
        return { dispose() {} };
      },
      onExit() {
        return { dispose() {} };
      },
      destroy() {},
      kill() {},
    }),
  });
  assert.equal(result.completed, false);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /output limit/u);
});
for (const mode of ['timeout', 'output'])
  test(`${mode} cannot race a synchronous kill/exit0 into PASS`, async () => {
    let onExit;
    const result = await runTty({
      cwd: process.cwd(),
      program: 'not-executed',
      args: [],
      steps: [],
      timeoutSeconds: 0.01,
      maxOutputBytes: 100,
      spawn: () => ({
        pid: 1234,
        onData(cb) {
          if (mode === 'output') queueMicrotask(() => cb('X'.repeat(101)));
          return { dispose() {} };
        },
        onExit(cb) {
          onExit = cb;
          return { dispose() {} };
        },
        destroy() {},
        kill() {
          onExit({ exitCode: 0, signal: 0 });
        },
      }),
    });
    assert.equal(result.completed, false);
    assert.notEqual(result.status, 0);
  });
for (const exitCode of [0, 1])
  test(`normal exit ${exitCode} only releases subscriptions, never terminates an exited native session`, async () => {
    let kills = 0,
      destroys = 0,
      disposals = 0;
    const result = await runTty({
      cwd: process.cwd(),
      program: 'not-executed',
      args: [],
      steps: [],
      spawn: () => ({
        pid: 1234,
        onData() {
          return {
            dispose() {
              disposals++;
            },
          };
        },
        onExit(callback) {
          queueMicrotask(() => callback({ exitCode, signal: 0 }));
          return {
            dispose() {
              disposals++;
            },
          };
        },
        destroy() {
          destroys++;
          kills++;
        },
        kill() {
          kills++;
        },
      }),
    });
    assert.equal(result.status, exitCode);
    assert.equal(result.completed, true);
    assert.equal(kills, 0);
    assert.equal(destroys, 0);
    assert.equal(disposals, 2);
  });
for (const mode of ['timeout', 'output'])
  test(`aborted PTY ${mode} terminates once, not destroy plus kill`, async () => {
    let kills = 0,
      destroys = 0,
      onExit;
    const result = await runTty({
      cwd: process.cwd(),
      program: 'not-executed',
      args: [],
      steps: [],
      timeoutSeconds: 0.01,
      maxOutputBytes: 100,
      spawn: () => ({
        pid: 1234,
        onData(callback) {
          if (mode === 'output') queueMicrotask(() => callback('X'.repeat(101)));
          return { dispose() {} };
        },
        onExit(callback) {
          onExit = callback;
          return { dispose() {} };
        },
        destroy() {
          destroys++;
          this.kill();
        },
        kill() {
          kills++;
          onExit({ exitCode: 0, signal: 0 });
        },
      }),
    });
    assert.equal(result.completed, false);
    assert.notEqual(result.status, 0);
    assert.equal(kills, 1);
    assert.equal(destroys, 0);
  });

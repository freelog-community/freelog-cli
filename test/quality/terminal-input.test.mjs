import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import * as terminal from '../../packages/cli/src/platform/os/interactive-terminal.mjs';

// Independent lifecycle expectations: only this prompt's bridge is owned;
// stdin and pre-existing consumers must survive success and cancellation.
function fixture({ raw = false, flowing = false } = {}) {
  let stopped = false;
  const rawChanges = [];
  const input = Object.assign(new PassThrough(), {
    isTTY: true,
    isRaw: raw,
    setRawMode(value) {
      rawChanges.push({ value, stopped });
      this.isRaw = value;
      return this;
    },
  });
  const existingListener = () => {};
  input.on('data', existingListener);
  if (!flowing) input.pause();
  input.on('pause', () =>
    setImmediate(() => {
      stopped = true;
    }),
  );
  return { input, rawChanges, existingListener };
}

for (const platform of ['linux', 'darwin']) {
  test(`${platform} does not touch input or replace prompt result`, async () => {
    const input = Object.freeze({ isTTY: true });
    const expected = {};
    const result = await terminal.withTerminalInput(
      (stream) => {
        assert.equal(stream, undefined);
        return expected;
      },
      { platform, input },
    );
    assert.equal(result, expected);
  });
}

test('redirected Windows input does not activate raw mode', async () => {
  const input = Object.freeze({ isTTY: false });
  const failure = new Error('synthetic');
  await assert.rejects(
    terminal.withTerminalInput(
      (stream) => {
        assert.equal(stream, undefined);
        throw failure;
      },
      { platform: 'win32', input },
    ),
    (error) => error === failure,
  );
});

for (const outcome of ['success', 'reject', 'throw']) {
  test(`${outcome} releases only the owned stream before restoring cooked input`, async () => {
    const f = fixture();
    const expected = {};
    const failure = Object.assign(new Error('synthetic interruption'), { name: 'ExitPromptError' });
    let bridge;
    const run = terminal.withTerminalInput(
      (stream) => {
        bridge = stream;
        assert.notEqual(stream, f.input);
        assert.equal(f.input.isRaw, true);
        let received;
        stream.on('data', (chunk) => {
          received = chunk.toString();
        });
        f.input.write('selection');
        assert.equal(received, 'selection');
        if (outcome === 'throw') throw failure;
        return outcome === 'reject' ? Promise.reject(failure) : Promise.resolve(expected);
      },
      { platform: 'win32', input: f.input },
    );
    if (outcome === 'success') assert.equal(await run, expected);
    else await assert.rejects(run, (error) => error === failure);
    assert.equal(bridge.destroyed, true);
    assert.equal(f.input.destroyed, false);
    assert.equal(f.input.isRaw, false);
    assert.equal(f.input.isPaused(), true);
    assert.deepEqual(f.input.listeners('data'), [f.existingListener]);
    assert.deepEqual(f.rawChanges, [
      { value: true, stopped: false },
      { value: false, stopped: true },
    ]);
    f.input.destroy();
  });
}

for (const state of [
  { raw: true, flowing: true },
  { raw: false, flowing: true },
  { raw: true, flowing: false },
]) {
  test(`preserves raw=${state.raw} flowing=${state.flowing} across consecutive questions`, async () => {
    const f = fixture(state);
    for (let n = 0; n < 2; n++) {
      assert.equal(await terminal.withTerminalInput(async () => n, { platform: 'win32', input: f.input }), n);
      assert.equal(f.input.isRaw, state.raw);
      assert.equal(f.input.readableFlowing, state.flowing);
      assert.deepEqual(f.input.listeners('data'), [f.existingListener]);
    }
    f.input.destroy();
  });
}

test('unused input returns to not reading without destroying stdin', async () => {
  const input = Object.assign(new PassThrough(), {
    isTTY: true,
    isRaw: false,
    setRawMode(raw) {
      this.isRaw = raw;
    },
  });
  assert.equal(input.readableFlowing, null);
  await terminal.withTerminalInput(async () => {}, { platform: 'win32', input });
  assert.equal(input.isPaused(), true);
  assert.equal(input.isRaw, false);
  assert.equal(input.destroyed, false);
  assert.deepEqual(input.listeners('data'), []);
  input.destroy();
});

test('a failed pipe setup still restores the input and keeps the original error', async () => {
  const f = fixture();
  const failure = new Error('synthetic pipe failure');
  let bridge;
  f.input.pipe = (stream) => {
    bridge = stream;
    throw failure;
  };
  await assert.rejects(
    terminal.withTerminalInput(() => assert.fail('question must not start'), { platform: 'win32', input: f.input }),
    (error) => error === failure,
  );
  assert.equal(bridge.destroyed, true);
  assert.equal(f.input.isRaw, false);
  assert.equal(f.input.isPaused(), true);
  assert.deepEqual(f.input.listeners('data'), [f.existingListener]);
  f.input.destroy();
});

import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { verifyPackage } from '../../packages/cli/scripts/verify-package.mjs';

const sourcePackage = { name: '@freelog/cli', version: '0.7.0' };
const packed = [{ ...sourcePackage, filename: 'freelog-cli-0.7.0.tgz', files: [{ path: 'dist/bin/index.js' }] }];
const secret = 'SYNTHETIC_NPM_PRIVATE_PAYLOAD';

function fixture({ mainError, cleanupError, createError, commandResult, failedCommand = 'pack' } = {}) {
  const scratch = path.join(os.tmpdir(), 'freelog-cli-pack-synthetic-owned');
  const calls = [];
  const messages = [];
  const failures = [];
  const options = {
    io: {
      async mkdtemp(prefix) {
        calls.push(['mkdtemp', prefix]);
        if (createError) throw createError;
        return scratch;
      },
      async readFile() {
        return JSON.stringify(sourcePackage);
      },
      async mkdir(directory) {
        calls.push(['mkdir', directory]);
      },
      async rm(directory, policy) {
        calls.push(['cleanup', directory, policy]);
        if (cleanupError) throw cleanupError;
      },
    },
    runner(command, args, execution) {
      calls.push([args[0], command, args, execution]);
      if (args[0] === failedCommand && commandResult) return commandResult;
      return { status: 0, signal: null, stdout: args[0] === 'pack' ? JSON.stringify(packed) : '' };
    },
    verifyInstalled(...args) {
      calls.push(['smoke', ...args]);
      if (mainError) throw mainError;
    },
    write(message) {
      calls.push(['pass']);
      messages.push(message);
    },
    reportFailure(stage) {
      failures.push(stage);
    },
  };
  return { options, scratch, calls, messages, failures };
}

test('main and cleanup failures preserve both original errors without PASS', async () => {
  const mainError = new Error('installed package differs');
  const cleanupError = Object.assign(new Error('busy'), { code: 'EBUSY' });
  const state = fixture({ mainError, cleanupError });
  await assert.rejects(verifyPackage(state.options), (error) => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [mainError, cleanupError]);
    assert.equal(error.errors[0], mainError);
    assert.equal(error.errors[1], cleanupError);
    return true;
  });
  assert.deepEqual(state.messages, []);
  assert.deepEqual(state.failures, ['installed-package', 'cleanup']);
});

test('successful main work with failed cleanup never announces PASS', async () => {
  const cleanupError = Object.assign(new Error('busy'), { code: 'EBUSY' });
  const state = fixture({ cleanupError });
  await assert.rejects(verifyPackage(state.options), (error) => error === cleanupError);
  assert.deepEqual(state.messages, []);
  assert.deepEqual(state.failures, ['cleanup']);
});

test('main failure with successful cleanup retains its original identity', async () => {
  const mainError = new Error('manual differs');
  const state = fixture({ mainError });
  await assert.rejects(verifyPackage(state.options), (error) => error === mainError);
  assert.deepEqual(state.messages, []);
  assert.equal(state.calls.filter(([step]) => step === 'cleanup').length, 1);
});

for (const cleanupFails of [false, true]) {
  test(`throwing failure diagnostics preserve the main error and ${cleanupFails ? 'failed' : 'successful'} cleanup`, async () => {
    const mainError = new Error('original main failure');
    const cleanupError = cleanupFails ? new Error('original cleanup failure') : undefined;
    const state = fixture({ mainError, cleanupError });
    const reported = [];
    state.options.reportFailure = (stage) => {
      reported.push(stage);
      throw new Error('diagnostic sink unavailable');
    };
    await assert.rejects(verifyPackage(state.options), (error) => {
      if (cleanupFails) {
        assert.ok(error instanceof AggregateError);
        assert.equal(error.errors.length, 2);
        assert.equal(error.errors[0], mainError);
        assert.equal(error.errors[1], cleanupError);
      } else {
        assert.equal(error, mainError);
      }
      return true;
    });
    assert.equal(state.calls.filter(([step]) => step === 'cleanup').length, 1);
    assert.deepEqual(reported, cleanupFails ? ['installed-package', 'cleanup'] : ['installed-package']);
    assert.deepEqual(state.messages, []);
  });
}

test('all-success runs pack/install/smoke once and emits PASS only after cleanup', async () => {
  const state = fixture();
  await verifyPackage(state.options);
  assert.deepEqual(
    state.calls.map(([step]) => step),
    ['mkdtemp', 'pack', 'mkdir', 'install', 'smoke', 'cleanup', 'pass'],
  );
  assert.equal(state.messages.length, 1);
  assert.match(state.messages[0], /package smoke passed: @freelog\/cli@0\.7\.0/u);
  assert.deepEqual(state.failures, []);
  const install = state.calls.find(([step]) => step === 'install');
  assert.equal(install[2].at(-1), path.join(state.scratch, packed[0].filename));
  assert.equal(install[3].cwd, state.scratch);
  assert.equal(install[3].timeoutMs, 300_000);
});

test('pending cleanup keeps the overall verification pending and emits no PASS', async () => {
  const state = fixture();
  let releaseCleanup;
  let reachedCleanup;
  const entered = new Promise((resolve) => {
    reachedCleanup = resolve;
  });
  const pending = new Promise((resolve) => {
    releaseCleanup = resolve;
  });
  state.options.io.rm = async () => {
    reachedCleanup();
    await pending;
  };
  const verification = verifyPackage(state.options);
  await entered;
  const beforeCleanupFinished = [...state.messages];
  releaseCleanup();
  await verification;
  assert.deepEqual(beforeCleanupFinished, []);
  assert.equal(state.messages.length, 1);
});

test('cleanup delegates bounded retries to Node for exactly the owned scratch directory', async () => {
  const state = fixture();
  await verifyPackage(state.options);
  assert.deepEqual(
    state.calls.filter(([step]) => step === 'cleanup'),
    [['cleanup', state.scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }]],
  );
});

for (const code of ['EBUSY', 'EACCES']) {
  test(`Node cleanup rejection ${code} remains a failure without retrying npm`, async () => {
    const cleanupError = Object.assign(new Error('removal failed'), { code });
    const state = fixture({ cleanupError });
    await assert.rejects(verifyPackage(state.options), (error) => error === cleanupError);
    assert.equal(state.calls.filter(([step]) => step === 'pack').length, 1);
    assert.equal(state.calls.filter(([step]) => step === 'install').length, 1);
    assert.equal(state.calls.filter(([step]) => step === 'cleanup').length, 1);
    assert.deepEqual(state.messages, []);
  });
}

for (const [reason, result] of [
  ['exit', { status: 7, signal: null }],
  ['signal', { status: null, signal: 'SIGTERM' }],
  ['timeout', { status: 0, signal: null, timedOut: true }],
  ['execution', { status: 0, signal: null, error: new Error(secret) }],
]) {
  for (const failedCommand of ['pack', 'install']) {
    test(`${failedCommand} ${reason} failure stops later stages and reports no raw process payload`, async () => {
      const state = fixture({ failedCommand, commandResult: { ...result, stdout: secret, stderr: secret } });
      await assert.rejects(verifyPackage(state.options), (error) => {
        assert.match(error.message, new RegExp(`${failedCommand}.*${reason}`, 'u'));
        assert.equal(error.message.includes(secret), false);
        assert.equal(Object.hasOwn(error, 'cause'), false);
        return true;
      });
      assert.equal(state.calls.filter(([step]) => step === failedCommand).length, 1);
      assert.equal(
        state.calls.some(([step]) => step === 'smoke'),
        false,
      );
      if (failedCommand === 'pack')
        assert.equal(
          state.calls.some(([step]) => step === 'install'),
          false,
        );
      assert.deepEqual(state.failures, [failedCommand]);
      assert.deepEqual(state.messages, []);
      assert.equal(state.calls.filter(([step]) => step === 'cleanup').length, 1);
    });
  }
}

test('mkdtemp failure runs neither commands nor cleanup and preserves the failure', async () => {
  const createError = new Error(secret);
  const state = fixture({ createError });
  await assert.rejects(verifyPackage(state.options), (error) => error === createError);
  assert.deepEqual(
    state.calls.map(([step]) => step),
    ['mkdtemp'],
  );
  assert.deepEqual(state.messages, []);
  assert.deepEqual(state.failures, ['scratch']);
});

test('a thrown runner failure still cleans up and its default diagnostic never exposes unknown errors', async () => {
  const state = fixture();
  const failure = new Error(secret);
  state.options.runner = () => {
    throw failure;
  };
  delete state.options.reportFailure;
  const diagnostic = [];
  const original = process.stderr.write;
  process.stderr.write = (message) => {
    diagnostic.push(message);
    return true;
  };
  try {
    await assert.rejects(verifyPackage(state.options), (error) => error === failure);
  } finally {
    process.stderr.write = original;
  }
  assert.deepEqual(diagnostic, ['package verification failed during pack\n']);
  assert.equal(diagnostic.join('').includes(secret), false);
  assert.equal(state.calls.filter(([step]) => step === 'cleanup').length, 1);
  assert.deepEqual(state.messages, []);
});

test('unapproved manifest stops before install and cannot redirect the cleanup target', async () => {
  const state = fixture();
  state.options.runner = () => ({
    status: 0,
    signal: null,
    stdout: JSON.stringify([{ ...packed[0], filename: '../other.tgz' }]),
  });
  await assert.rejects(verifyPackage(state.options), /Package manifest differs from approved source/u);
  assert.equal(
    state.calls.some(([step]) => ['install', 'mkdir', 'smoke'].includes(step)),
    false,
  );
  assert.deepEqual(
    state.calls.filter(([step]) => step === 'cleanup').map(([, target]) => target),
    [state.scratch],
  );
  assert.deepEqual(state.failures, ['manifest']);
  assert.deepEqual(state.messages, []);
});

test('native cleanup removes its created directory and leaves an adjacent directory intact', async (t) => {
  const neighbor = await fs.mkdtemp(path.join(os.tmpdir(), 'freelog-cli-pack-neighbor-'));
  t.after(() => fs.rm(neighbor, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const sentinel = path.join(neighbor, 'keep.txt');
  await fs.writeFile(sentinel, 'unrelated');
  const state = fixture();
  let owned;
  state.options.io = {
    ...fs,
    readFile: state.options.io.readFile,
    async mkdtemp(prefix) {
      owned = await fs.mkdtemp(prefix);
      t.after(() => fs.rm(owned, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
      return owned;
    },
  };
  await verifyPackage(state.options);
  await assert.rejects(fs.stat(owned), { code: 'ENOENT' });
  assert.equal(await fs.readFile(sentinel, 'utf8'), 'unrelated');
});

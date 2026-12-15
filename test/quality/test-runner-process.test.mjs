import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runTests } from '../../scripts/quality/test.mjs';

const releaseSuite = fileURLToPath(new URL('./release-candidate.test.mjs', import.meta.url));
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function fixture(t) {
  const root = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'freelog-quality-runner-process-')));
  t.after(() => {
    assert.equal(path.dirname(root), realpathSync.native(tmpdir()));
    assert.ok(path.basename(root).startsWith('freelog-quality-runner-process-'));
    rmSync(root, { recursive: true, force: true });
  });
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key, value]) =>
        /^(?:PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|TEMP|TMP|LANG|LC_ALL|TZ)$/iu.test(key) &&
        typeof value === 'string',
    ),
  );
  Object.assign(env, {
    HOME: root,
    USERPROFILE: root,
    APPDATA: root,
    LOCALAPPDATA: root,
    XDG_CONFIG_HOME: root,
    NODE_OPTIONS: '',
  });
  const output = { stdout: '', stderr: '' },
    children = [];
  const aborts = new Map();
  let triggerDeadline;
  const options = {
    spawn(command, args, options) {
      // Only this injected boundary substitutes synthetic code; the production allowlist stays exact.
      const actualArgs = args.map((arg) =>
        arg === releaseSuite ? path.join(root, 'release-candidate.test.mjs') : arg,
      );
      const child = spawn(command, actualArgs, { ...options, env });
      children.push(child);
      return child;
    },
    setTimer(callback, ms) {
      const timer = setTimeout(callback, ms);
      if (ms === 720_000) {
        triggerDeadline = callback;
        t.signal.addEventListener('abort', callback, { once: true });
        aborts.set(timer, callback);
      }
      return timer;
    },
    clearTimer(timer) {
      clearTimeout(timer);
      const abort = aborts.get(timer);
      if (abort) t.signal.removeEventListener('abort', abort);
      aborts.delete(timer);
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
  const put = (name, code) => {
    const file = path.join(root, name);
    writeFileSync(file, code);
    return file;
  };
  const release = (code) => {
    put('release-candidate.test.mjs', code);
    return releaseSuite;
  };
  return { root, put, release, options, output, children, triggerDeadline: () => triggerDeadline() };
}
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}

test(
  'real Node test lanes execute inner assertions and keep both attributed TAP summaries',
  { timeout: 12_000 },
  async (t) => {
    const f = fixture(t);
    const code = (name) =>
      `import assert from 'node:assert/strict'; import test from 'node:test'; test('${name}',()=>assert.equal(2+2,4));`;
    await runTests(
      [f.release(code('release inner assertion')), f.put('serial.test.mjs', code('serial inner assertion'))],
      f.options,
    );
    for (const lane of ['release', 'serial']) {
      assert.ok(f.output.stdout.includes(`[quality:${lane}:stdout] # pass 1`));
      assert.ok(f.output.stdout.includes(`[quality:${lane}:stdout] # fail 0`));
    }
    assert.equal(f.children.length, 2);
    assert.equal(
      f.children.every((child) => child.exitCode === 0),
      true,
    );
  },
);

test(
  'a real inner assertion failure cannot be approved by the successful other lane',
  { timeout: 12_000 },
  async (t) => {
    const f = fixture(t);
    const pass = f.release(`import test from 'node:test'; test('inner control',()=>{});`);
    const fail = f.put(
      'serial.test.mjs',
      `import assert from 'node:assert/strict'; import test from 'node:test'; test('inner negative control',()=>assert.equal(1,2));`,
    );
    await assert.rejects(runTests([pass, fail], f.options), /QUALITY_TEST_FAILED/u);
    assert.ok(f.output.stdout.includes('[quality:serial:stdout] not ok 1 - inner negative control'));
    assert.ok(f.output.stdout.includes('[quality:serial:stdout] # fail 1'));
  },
);

test(
  'real deadline cancellation terminates the Node runner and its test worker before returning failure',
  { timeout: 12_000 },
  async (t) => {
    const f = fixture(t),
      pidFile = path.join(f.root, 'worker.pid');
    // The worker also has its own finite fallback so a broken cancellation regression leaves no endless process.
    const file = f.put(
      'serial.test.mjs',
      `import {writeFileSync} from 'node:fs'; import test from 'node:test'; writeFileSync(${JSON.stringify(pidFile)},String(process.pid)); await new Promise(resolve=>setTimeout(resolve,5000)); test('bounded worker',()=>{});`,
    );
    const pending = runTests([file], f.options);
    const rejected = assert.rejects(pending, /QUALITY_TEST_TIMEOUT/u);
    let workerPid;
    try {
      const readyDeadline = Date.now() + 4_000;
      while (!existsSync(pidFile) && Date.now() < readyDeadline) await delay(20);
      assert.equal(existsSync(pidFile), true, 'inner test worker must actually start');
      workerPid = Number(readFileSync(pidFile, 'utf8'));
      assert.ok(Number.isSafeInteger(workerPid) && workerPid > 0);
      assert.equal(alive(workerPid), true);
    } finally {
      f.triggerDeadline();
      await rejected;
    }
    const exitDeadline = Date.now() + 500;
    while (alive(workerPid) && Date.now() < exitDeadline) await delay(20);
    assert.equal(alive(f.children[0].pid), false, 'direct Node runner survived cancellation');
    assert.equal(alive(workerPid), false, 'Node test worker survived runner cancellation');
  },
);

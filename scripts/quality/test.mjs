/** 不依赖 shell glob 或 Node 新版目录展开；空测试清单必须非零。 */
import { readdirSync } from 'node:fs';
import { spawn as nodeSpawn } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const releaseSuite = fileURLToPath(new URL('../../test/quality/release-candidate.test.mjs', import.meta.url));

export function testArguments(files) {
  if (
    !Array.isArray(files) ||
    files.length === 0 ||
    new Set(files).size !== files.length ||
    files.some((file) => typeof file !== 'string' || !path.isAbsolute(file) || !file.endsWith('.test.mjs'))
  ) {
    throw new Error('质量工具测试清单为空、重复或无效；禁止空测试通过');
  }
  // Node 22/24 的默认报告格式不同；固定 TAP，保留统一的结果与失败明细。
  return ['--test', '--test-concurrency=1', '--test-reporter=tap', ...[...files].sort()];
}

/** Only the isolated release fixtures overlap the serial remainder; the shared deadline stays strict. */
export async function runTests(
  files,
  {
    spawn = nodeSpawn,
    setTimer = setTimeout,
    clearTimer = clearTimeout,
    stdout = process.stdout,
    stderr = process.stderr,
  } = {},
) {
  testArguments(files);
  const lanes = [
    { name: 'release', files: files.filter((file) => file === releaseSuite) },
    { name: 'serial', files: files.filter((file) => file !== releaseSuite) },
  ].filter((lane) => lane.files.length);
  const children = [];
  let failure;
  const cleanupPipes = (state) => {
    if (!failure || !state.exited || state.closed || state.cleanupTimer) return;
    // A descendant may retain inherited pipes after the direct child exits. Closing our read
    // ends bounds output cleanup; it does not prove that descendant processes were terminated.
    state.cleanupTimer = setTimer(() => {
      state.child.stdout.destroy();
      state.child.stderr.destroy();
    }, 2_000);
  };
  const cancel = (state) => {
    if (!state.exited && !state.closed && !state.killed) {
      state.killed = true;
      try {
        state.child.kill('SIGKILL');
      } catch {
        /* The first failure remains authoritative. */
      }
    }
    cleanupPipes(state);
  };
  const fail = (message) => {
    failure ??= new Error(message);
    for (const state of children) cancel(state);
  };
  const statusFailure = (code, signal) => {
    if (signal || !Number.isInteger(code)) fail('QUALITY_TEST_INCOMPLETE: signal or missing exit status');
    else if (code !== 0) fail(`QUALITY_TEST_FAILED: exit ${code}`);
  };
  const timer = setTimer(
    () => fail('QUALITY_TEST_TIMEOUT: twelve-minute execution budget exceeded; no test approval was produced'),
    720_000,
  );
  try {
    await Promise.all(
      lanes.map(
        (lane) =>
          new Promise((resolve) => {
            let child;
            try {
              child = spawn(process.execPath, testArguments(lane.files), { stdio: ['ignore', 'pipe', 'pipe'] });
            } catch {
              fail('QUALITY_TEST_INCOMPLETE: spawn failed');
              resolve();
              return;
            }
            const state = { child, exited: false, closed: false, killed: false, cleanupTimer: undefined };
            children.push(state);
            const readers = [];
            child.once('error', () => fail('QUALITY_TEST_INCOMPLETE: spawn or process error'));
            child.once('exit', (code, signal) => {
              state.exited = true;
              statusFailure(code, signal);
              cleanupPipes(state);
            });
            child.once('close', (code, signal) => {
              state.closed = true;
              statusFailure(code, signal);
              if (state.cleanupTimer) clearTimer(state.cleanupTimer);
              for (const reader of readers) reader.close();
              resolve();
            });
            for (const [name, output] of [
              ['stdout', stdout],
              ['stderr', stderr],
            ]) {
              const reader = createInterface({ input: child[name], crlfDelay: Infinity });
              reader.on('line', (line) => output.write(`[quality:${lane.name}:${name}] ${line}\n`));
              reader.on('error', () => fail('QUALITY_TEST_INCOMPLETE: output stream error'));
              readers.push(reader);
            }
            if (failure) cancel(state);
          }),
      ),
    );
  } finally {
    clearTimer(timer);
  }
  if (failure) throw failure;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../test/quality');
    const files = readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.test.mjs'))
      .map((entry) => path.join(directory, entry.name));
    await runTests(files);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

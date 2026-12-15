import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import {
  syncDirectory,
  executableModeFingerprint,
  matchesGitExecutableMode,
} from '../../packages/cli/src/platform/os/filesystem.mjs';
import {
  pathsForPlatform,
  nodeExecutableName,
  npmLauncherName,
  fileUrlForPlatform,
} from '../../packages/cli/src/platform/os/paths.mjs';
import { ptyPlatformOptions } from '../../packages/cli/src/platform/os/terminal.mjs';
import { runCommandSync } from '../../packages/cli/src/platform/os/process.mjs';

test('Windows directory sync performs no filesystem operations', () => {
  syncDirectory('not-accessed', {
    platform: 'win32',
    io: new Proxy(
      {},
      {
        get() {
          throw Error('must not touch IO');
        },
      },
    ),
  });
});

for (const platform of ['darwin', 'linux']) {
  for (const stage of ['open', 'sync']) {
    for (const code of ['EINVAL', 'ENOTSUP', 'EISDIR', 'EIO', 'EACCES'])
      test(`${platform} directory ${stage} ${code} preserves failure and descriptor ownership`, () => {
        const calls = [],
          failure = Object.assign(new Error('synthetic failure'), { code });
        const io = {
          openSync(directory, flag) {
            calls.push(['open', directory, flag]);
            if (stage === 'open') throw failure;
            return 17;
          },
          fsyncSync(fd) {
            calls.push(['sync', fd]);
            throw failure;
          },
          closeSync(fd) {
            calls.push(['close', fd]);
          },
        };
        const action = () => syncDirectory('owned-dir', { platform, io });
        if (['EIO', 'EACCES'].includes(code)) assert.throws(action, (error) => error === failure);
        else assert.doesNotThrow(action);
        assert.deepEqual(
          calls,
          stage === 'open'
            ? [['open', 'owned-dir', 'r']]
            : [
                ['open', 'owned-dir', 'r'],
                ['sync', 17],
                ['close', 17],
              ],
        );
      });
  }
}

test('directory sync success closes its own descriptor once', () => {
  const calls = [];
  syncDirectory('owned-dir', {
    platform: 'linux',
    io: {
      openSync() {
        return 23;
      },
      fsyncSync(fd) {
        calls.push(['sync', fd]);
      },
      closeSync(fd) {
        calls.push(['close', fd]);
      },
    },
  });
  assert.deepEqual(calls, [
    ['sync', 23],
    ['close', 23],
  ]);
});

test('Windows source mode checks do not invent bits or open a nonexistent path', () => {
  assert.equal(executableModeFingerprint('not-accessed', 'win32'), '');
  assert.equal(matchesGitExecutableMode('not-accessed', '100755', 'win32'), true);
});

test(
  'POSIX source fingerprints and Git comparisons use the same executable bits',
  { skip: process.platform === 'win32' },
  (t) => {
    const root = mkdtempSync(path.join(tmpdir(), 'freelog-mode-observation-'));
    t.after(() => rmSync(root, { recursive: true }));
    const file = path.join(root, 'input');
    writeFileSync(file, 'synthetic');
    for (const [mode, label, gitMode] of [
      [0o644, 'regular\0', '100644'],
      [0o755, 'executable\0', '100755'],
    ]) {
      chmodSync(file, mode);
      assert.equal(executableModeFingerprint(file), label);
      assert.equal(matchesGitExecutableMode(file, gitMode), true);
      assert.equal(matchesGitExecutableMode(file, gitMode === '100755' ? '100644' : '100755'), false);
    }
  },
);

test('target paths, actual executable names and PTY options are selected centrally', () => {
  assert.equal(pathsForPlatform('win32'), path.win32);
  for (const platform of ['darwin', 'linux']) {
    assert.equal(pathsForPlatform(platform), path.posix);
    assert.equal(nodeExecutableName(platform), 'node');
    assert.equal(npmLauncherName('freelog-cli', platform), 'freelog-cli');
    assert.deepEqual(ptyPlatformOptions(platform), {});
  }
  assert.equal(nodeExecutableName('win32'), 'node.exe');
  assert.equal(npmLauncherName('freelog-cli', 'win32'), 'freelog-cli.cmd');
  assert.deepEqual(ptyPlatformOptions('win32'), { useConptyDll: true });
});

test('Node performs file URL escaping without treating POSIX backslashes as separators', () => {
  assert.equal(fileUrlForPlatform('C:\\项目 #%\\a.js', 'win32'), 'file:///C:/%E9%A1%B9%E7%9B%AE%20%23%25/a.js');
  assert.equal(fileUrlForPlatform('\\\\server\\share\\a b.js', 'win32'), 'file://server/share/a%20b.js');
  assert.equal(fileUrlForPlatform('/tmp/a\\b#%.js', 'linux'), 'file:///tmp/a%5Cb%23%25.js');
});

test('a supplied child environment is not extended with host values', () => {
  const key = 'FREELOG_SYNTHETIC_HOST_ONLY';
  const previous = process.env[key];
  process.env[key] = 'synthetic-host-marker';
  try {
    const result = runCommandSync(
      process.execPath,
      [
        '-e',
        `process.stdout.write(JSON.stringify({leaked:Object.hasOwn(process.env,'${key}'),provided:process.env.SAFE_ONLY}))`,
      ],
      { env: { SAFE_ONLY: 'synthetic-child-marker' }, timeout: 10_000 },
    );
    assert.equal(result.status, 0, 'isolated child must complete');
    assert.equal(Boolean(result.error), false);
    assert.deepEqual(JSON.parse(result.stdout), { leaked: false, provided: 'synthetic-child-marker' });
  } finally {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
});

test('shared runner forwards stdin, preserves exact output, and marks timeout even after exit zero', () => {
  const input = runCommandSync(process.execPath, ['-e', 'process.stdin.pipe(process.stdout)'], {
    input: 'literal 中文\n',
    timeout: 10_000,
  });
  assert.equal(input.status, 0);
  assert.equal(input.stdout, 'literal 中文\n');
  const timeout = runCommandSync(
    process.execPath,
    ['-e', 'process.on("SIGTERM",()=>process.exit(0));setInterval(()=>{},1000)'],
    { timeout: 200 },
  );
  assert.equal(timeout.timedOut, true);
  assert.equal(timeout.error?.message, 'PROCESS_EXECUTION_FAILED');
  assert.equal(timeout.status, null, 'legacy status-only build callers must also reject an incomplete process');
  assert.equal(Object.hasOwn(timeout.error, 'cause'), false);
});

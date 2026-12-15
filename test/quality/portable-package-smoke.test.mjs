import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import test from 'node:test';
import {
  makePortableManifest,
  installedPackageFiles,
  portableCells,
  portableFailureMessage,
  readPortableInput,
  runPortableSmoke,
  validatePortableCell,
  validatePortableManifest,
  validatePortableMatrix,
} from '../acceptance/portable-package-smoke.mjs';

test('standalone failure output preserves validation codes and rejects arbitrary exception content', () => {
  const safe = 'TARBALL_BIN_READ: {"tool":"windows-system-tar","status":null,"signal":null,"errorCode":"ENOENT"}';
  assert.equal(portableFailureMessage(new Error(safe)), 'VALIDATION_FAILED');
  assert.equal(portableFailureMessage(new Error('INSTALL_FAILED')), 'INSTALL_FAILED');
  for (const value of [
    new Error('credential=synthetic-secret'),
    new Error(`${safe}\nextra`),
    new Error(safe.replace('ENOENT', 'synthetic-secret')),
    { message: safe },
  ]) {
    assert.equal(portableFailureMessage(value), 'VALIDATION_FAILED');
  }
});

const source = 'a'.repeat(40),
  hash = (text, algorithm = 'sha256') => createHash(algorithm).update(text).digest('hex');

test('the maintained portable matrix is exactly Windows/macOS/Linux by Node22/24', (t) => {
  assert.deepEqual(
    portableCells.map(({ runner, node }) => `${runner}/${node}`),
    [
      'ubuntu-latest/22',
      'ubuntu-latest/24',
      'windows-latest/22',
      'windows-latest/24',
      'macos-latest/22',
      'macos-latest/24',
    ],
  );
  const { manifest } = fixture(t);
  const old = cell(manifest);
  old.node = 20;
  old.nodeVersion = 'v20.19.0';
  assert.throws(() => validatePortableCell(old, manifest), /CELL_PLATFORM/u);
});
function archive(name = 'package/dist/bin/index.js', contents = 'installed-bin') {
  const body = Buffer.from(contents),
    header = Buffer.alloc(512);
  header.write(name, 0, 100);
  header.write('0000644\0', 100);
  header.write('0000000\0', 108);
  header.write('0000000\0', 116);
  header.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124);
  header.write('00000000000\0', 136);
  header.fill(32, 148, 156);
  header.write('0', 156);
  header.write('ustar\0', 257);
  header.write('00', 263);
  const checksum = [...header].reduce((sum, byte) => sum + byte, 0);
  header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148);
  return gzipSync(Buffer.concat([header, body, Buffer.alloc((512 - (body.length % 512)) % 512), Buffer.alloc(1024)]));
}
function fixture(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-portable-quality-')));
  t.after(() => {
    assert.equal(path.dirname(realpathSync(root)), realpathSync(tmpdir()));
    assert.ok(path.basename(root).startsWith('freelog-portable-quality-'));
    rmSync(root, { recursive: true });
  });
  const put = (relative, bytes) => {
    const file = path.join(root, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    return file;
  };
  put('packages/cli/package.json', JSON.stringify({ name: '@freelog/cli', version: '0.5.8' }));
  put('packages/cli/dist/bin/index.js', 'installed-bin');
  put('docs/README.md', '# Manuals');
  put('docs/合集/README.md', '# Collections');
  const archiveBytes = archive();
  put('input/test-package.tgz', archiveBytes);
  const input = path.join(root, 'input'),
    manifest = makePortableManifest(input, source, root);
  return { root, input, manifest, put, archiveBytes };
}
function cell(manifest, index = 0) {
  const measured = portableCells[index],
    windows = measured.platform === 'win32',
    fsPath = windows ? path.win32 : path.posix;
  const root = windows ? 'C:\\owned\\freelog-portable-smoke-test' : '/owned/freelog-portable-smoke-test';
  const cliBin = fsPath.join(root, 'install/node_modules/@freelog/cli/dist/bin/index.js');
  const nodeExecutable = windows ? 'C:\\node\\node.exe' : '/opt/node/bin/node';
  const npmCli = windows
    ? 'C:\\node\\node_modules\\npm\\bin\\npm-cli.js'
    : '/opt/node/lib/node_modules/npm/bin/npm-cli.js';
  const harnessRoot = windows ? 'C:\\checkout\\cli' : '/checkout/cli',
    inputRoot = fsPath.join(harnessRoot, '.artifacts/portable-input');
  const asUrl = (file) => {
    const url = new URL('file:///');
    url.pathname = `${windows ? '/' : ''}${file.replace(/\\/gu, '/')}`;
    return url.href;
  };
  const prefix = [
    '--no-warnings',
    '--experimental-loader',
    asUrl(fsPath.join(root, 'native-loader.mjs')),
    '--require',
    fsPath.join(root, 'native.cjs'),
    '--import',
    asUrl(fsPath.join(harnessRoot, 'test/acceptance/deny-network.mjs')),
  ];
  const done = { status: 0, signal: null, errorCode: null, timedOut: false, stdout: '', stderr: '' };
  const network = '{"event":"ready"}\n{"event":"finished","attempts":0}\n',
    native = '{"event":"ready"}\n{"event":"finished"}\n';
  const local = [
    { path: '.freelog', kind: 'directory' },
    { path: '.freelog/1.json', kind: 'file', size: 1, sha256: hash('x') },
    { path: '.freelog/1.version.json', kind: 'file', size: 1, sha256: hash('y') },
  ];
  return {
    schemaVersion: 2,
    status: 'PASS',
    manifest: structuredClone(manifest),
    runner: measured.runner,
    node: measured.node,
    platform: measured.platform,
    nodeVersion: measured.node === 22 ? 'v22.18.0' : 'v24.1.0',
    root,
    nodeExecutable,
    npmCli,
    harnessRoot,
    inputRoot,
    cliBin,
    packageName: manifest.packageName,
    version: manifest.version,
    binSha256: hash('installed-bin'),
    packageFiles: ['LICENSE', 'README.md', 'dist/bin/index.js', 'package.json'],
    beforeWork: local,
    afterWork: structuredClone(local),
    beforeHome: [],
    afterHome: [],
    cleanup: 'PASS',
    startedAt: '2026-10-25T01:00:00.000Z',
    finishedAt: '2026-10-25T01:01:00.000Z',
    commands: [
      {
        id: 'install',
        ...done,
        program: nodeExecutable,
        argv: [
          npmCli,
          'install',
          '--prefix',
          fsPath.join(root, 'install'),
          '--ignore-scripts',
          '--no-audit',
          '--no-fund',
          '--registry=https://registry.npmjs.org/',
          fsPath.join(inputRoot, manifest.tarball.file),
        ],
      },
      {
        id: 'version',
        ...done,
        program: nodeExecutable,
        argv: [...prefix, cliBin, '--cli-version'],
        stdout: `${manifest.version}\n`,
        network,
        native,
      },
      {
        id: 'help',
        ...done,
        program: nodeExecutable,
        argv: [...prefix, cliBin, '--help'],
        stdout: '用法： freelog-cli\n使用文档：https://widget-docs.freelog.cn/cli/\n',
        network,
        native,
      },
      {
        id: 'tty-flags',
        ...done,
        program: nodeExecutable,
        argv: [
          ...prefix,
          '-e',
          'console.log(JSON.stringify({stdin:process.stdin.isTTY,stdout:process.stdout.isTTY}));process.exit(0)',
        ],
        stdout: '{"stdin":true,"stdout":true}\r\n',
        completedSteps: 1,
        matchedPrompts: ['"stdin":true'],
        network,
        native,
      },
      {
        id: 'tty-discard-cancel',
        ...done,
        program: nodeExecutable,
        argv: [...prefix, cliBin, 'version', 'draft', 'discard', '--resource', 'file:1.json', '--env', 'dev'],
        stdout: '确认丢弃工作稿？\r\n已取消\r\n',
        completedSteps: 2,
        matchedPrompts: ['确认丢弃工作稿？', '已取消'],
        network,
        native,
      },
    ],
  };
}

test('cross-host reports preserve UNC authorities and POSIX literal backslashes in file URLs', (t) => {
  const { manifest } = fixture(t);
  for (const [index, harnessRoot, expectedUrl] of [
    [
      2,
      '\\\\server\\share\\中文 #%项目',
      'file://server/share/%E4%B8%AD%E6%96%87%20%23%25%E9%A1%B9%E7%9B%AE/test/acceptance/deny-network.mjs',
    ],
    [0, '/checkout/a\\b#%中文', 'file:///checkout/a%5Cb%23%25%E4%B8%AD%E6%96%87/test/acceptance/deny-network.mjs'],
  ]) {
    const report = cell(manifest, index);
    report.harnessRoot = harnessRoot;
    for (const command of report.commands.slice(1)) command.argv[command.argv.indexOf('--import') + 1] = expectedUrl;
    assert.doesNotThrow(() => validatePortableCell(report, manifest));
    report.commands[1].argv[report.commands[1].argv.indexOf('--import') + 1] += '?changed';
    assert.throws(() => validatePortableCell(report, manifest), /CELL_COMMAND_ARGV/u);
  }
});

test('portable reports enforce the Node22.14 minimum within the maintained matrix', (t) => {
  const { manifest } = fixture(t);
  for (const version of ['v22.0.0', 'v22.13.9']) {
    const report = cell(manifest);
    report.nodeVersion = version;
    assert.throws(() => validatePortableCell(report, manifest), /CELL_PLATFORM/u);
  }
  const minimum = cell(manifest);
  minimum.nodeVersion = 'v22.14.0';
  assert.doesNotThrow(() => validatePortableCell(minimum, manifest));
  assert.doesNotThrow(() => validatePortableCell(cell(manifest, 1), manifest));
});

test('portable host rejects an older minor version before opening the package input', (t) => {
  const { root } = fixture(t);
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key, value]) =>
        /^(?:PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|TEMP|TMP)$/iu.test(key) && typeof value === 'string',
    ),
  );
  Object.assign(env, { HOME: root, USERPROFILE: root, NODE_OPTIONS: '' });
  const helper = new URL('../acceptance/portable-package-smoke.mjs', import.meta.url).href;
  const code = `import assert from 'node:assert/strict'; import {runPortableSmoke} from ${JSON.stringify(helper)};
    Object.defineProperty(process.versions,'node',{value:'22.13.9'});
    Object.defineProperty(process,'version',{value:'v22.13.9'});
    const runner={win32:'windows-latest',linux:'ubuntu-latest',darwin:'macos-latest'}[process.platform];
    await assert.rejects(()=>runPortableSmoke({runner,node:22,input:'synthetic-missing-input',sourceCommit:'${source}',output:'synthetic-output'}),/HOST_CELL_MISMATCH/);`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: root,
    env,
    encoding: 'utf8',
    timeout: 10_000,
    maxBuffer: 100_000,
    windowsHide: true,
    shell: false,
  });
  assert.equal(result.error?.code ?? null, null);
  assert.equal(result.signal, null);
  assert.equal(result.status, 0, 'The host boundary must reject before package I/O');
});

test('one manifest binds exact archive bytes, source and the online documentation entry', (t) => {
  const { input, manifest, archiveBytes } = fixture(t);
  assert.equal(readPortableInput(input, source).manifest.tarball.sha512, hash(archiveBytes, 'sha512'));
  assert.equal(manifest.documentationUrl, 'https://widget-docs.freelog.cn/cli/');
  assert.equal(Object.hasOwn(manifest, 'manuals'), false);
  assert.equal(validatePortableManifest(manifest, source), manifest);
});

test('preflight failure writes a safe failed report instead of losing the matrix diagnostic', async (t) => {
  const { root, input, put } = fixture(t),
    output = path.join(root, 'failed.json');
  put('input/test-package.tgz', 'tampered');
  const runner = { win32: 'windows-latest', linux: 'ubuntu-latest', darwin: 'macos-latest' }[process.platform];
  await assert.rejects(
    runPortableSmoke({
      input,
      sourceCommit: source,
      runner,
      node: Number(process.versions.node.split('.')[0]),
      output,
    }),
    /TARBALL_BYTES/u,
  );
  const report = JSON.parse(readFileSync(output, 'utf8'));
  assert.equal(report.status, 'FAIL');
  assert.equal(report.failure, 'TARBALL_BYTES');
  assert.deepEqual(report.commands, []);
  assert.equal(report.cleanup, 'NOT_TESTED');
  assert.throws(() => validatePortableCell(report, fixture(t).manifest), /CELL_BINDING/u);
});

test('manifest derives the expected installed bin from the built source, independent of archive readers', (t) => {
  const { root, put } = fixture(t);
  put('different-input/fixed.tgz', archive('package/dist/bin/index.js', 'different-installed-bin'));
  const manifest = makePortableManifest(path.join(root, 'different-input'), source, root);
  assert.equal(manifest.binSha256, hash('installed-bin'));
});

test('manifest and byte preflight never invoke an external archive reader', (t) => {
  const { root, put, archiveBytes } = fixture(t);
  put('no-reader-input/fixed.tgz', archiveBytes);
  const helper = new URL('../acceptance/portable-package-smoke.mjs', import.meta.url).href;
  const code = `import cp from 'node:child_process'; import {syncBuiltinESMExports} from 'node:module';
    cp.spawnSync=()=>{throw new Error('EXTERNAL_ARCHIVE_READER_FORBIDDEN');};syncBuiltinESMExports();
    const {makePortableManifest,readPortableInput}=await import(${JSON.stringify(helper)});
    makePortableManifest(${JSON.stringify(path.join(root, 'no-reader-input'))},${JSON.stringify(source)},${JSON.stringify(root)});
    readPortableInput(${JSON.stringify(path.join(root, 'no-reader-input'))},${JSON.stringify(source)});`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    encoding: 'utf8',
    timeout: 10_000,
    windowsHide: true,
    shell: false,
  });
  assert.equal(result.status, 0);
  assert.equal(result.error?.code ?? null, null);
  assert.equal(result.stderr, '');
});

for (const missing of [false, true])
  test(`actual npm installs the fixed archive but rejects ${missing ? 'missing' : 'changed'} installed CLI bytes`, async (t) => {
    const { root, put } = fixture(t),
      nodeDirectory = path.dirname(process.execPath);
    const npmCli = [
      path.join(nodeDirectory, 'node_modules/npm/bin/npm-cli.js'),
      path.resolve(nodeDirectory, '../lib/node_modules/npm/bin/npm-cli.js'),
    ].find(existsSync);
    assert.ok(npmCli, 'npm accompanies the supported Node installation');
    put(
      'npm-package/package.json',
      JSON.stringify({ name: '@freelog/cli', version: '0.5.8', bin: { 'freelog-cli': 'dist/bin/index.js' } }),
    );
    if (!missing) put('npm-package/dist/bin/index.js', 'different-installed-bin');
    put('npm-package/README.md', '# Synthetic npm package');
    mkdirSync(path.join(root, 'npm-input'));
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        ([key, value]) =>
          /^(?:PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|LANG|LC_ALL|TZ)$/iu.test(key) &&
          typeof value === 'string',
      ),
    );
    const userConfig = put('user.npmrc', ''),
      globalConfig = put('global.npmrc', '');
    Object.assign(env, {
      HOME: root,
      USERPROFILE: root,
      TEMP: root,
      TMP: root,
      NODE_OPTIONS: '',
      NPM_CONFIG_USERCONFIG: userConfig,
      NPM_CONFIG_GLOBALCONFIG: globalConfig,
      NPM_CONFIG_CACHE: path.join(root, 'npm-cache'),
    });
    const packed = spawnSync(
      process.execPath,
      [npmCli, 'pack', '--ignore-scripts', '--json', '--pack-destination', path.join(root, 'npm-input')],
      {
        cwd: path.join(root, 'npm-package'),
        env,
        encoding: 'utf8',
        timeout: 20_000,
        maxBuffer: 100_000,
        windowsHide: true,
        shell: false,
      },
    );
    assert.equal(packed.status, 0, 'local synthetic npm package must pack successfully');
    const input = path.join(root, 'npm-input'),
      output = path.join(root, 'npm-failed.json');
    const manifest = makePortableManifest(input, source, root);
    const runner = { win32: 'windows-latest', linux: 'ubuntu-latest', darwin: 'macos-latest' }[process.platform];
    await assert.rejects(
      runPortableSmoke({
        input,
        sourceCommit: source,
        runner,
        node: Number(process.versions.node.split('.')[0]),
        output,
      }),
      missing ? /PORTABLE_SMOKE_FAILED/u : /CELL_BIN/u,
    );
    const report = JSON.parse(readFileSync(output, 'utf8'));
    assert.equal(report.status, 'FAIL');
    assert.equal(report.commands.length, 1);
    assert.equal(report.commands[0].id, 'install');
    assert.equal(report.commands[0].status, 0);
    assert.deepEqual(report.manifest, manifest);
    assert.throws(() => validatePortableCell(report, manifest), /CELL_BINDING/u);
    // A rejected installed fixture is still owned by this producer, never a user directory.
    assert.equal(path.dirname(realpathSync(report.root)), realpathSync(tmpdir()));
    assert.ok(path.basename(report.root).startsWith('freelog-portable-smoke-'));
    rmSync(report.root, { recursive: true });
  });

for (const index of [0, 1, 2, 3, 4]) {
  test(`command ${index} rejects a different program despite otherwise successful raw observations`, (t) => {
    const { manifest } = fixture(t),
      report = cell(manifest);
    report.commands[index].program = '/different-program';
    assert.throws(() => validatePortableCell(report, manifest), /CELL_COMMAND_ARGV/u);
  });
  test(`command ${index} rejects missing argv despite otherwise successful raw observations`, (t) => {
    const { manifest } = fixture(t),
      report = cell(manifest);
    report.commands[index].argv = [];
    assert.throws(() => validatePortableCell(report, manifest), /CELL_COMMAND_ARGV/u);
  });
}
test('install cannot substitute another tarball, registry or enabled lifecycle scripts', (t) => {
  const { manifest } = fixture(t);
  for (const [from, replacement] of [
    [8, '/other/archive.tgz'],
    [7, '--registry=https://other.example/'],
    [4, '--foreground-scripts'],
  ]) {
    const report = cell(manifest);
    report.commands[0].argv[from] = replacement;
    assert.throws(() => validatePortableCell(report, manifest), /CELL_COMMAND_ARGV/u);
  }
});
test('missing archive, tampered hash/bytes and extra input are rejected before install', (t) => {
  const { root, input, manifest, put, archiveBytes } = fixture(t);
  assert.throws(() => readPortableInput(path.join(root, 'missing'), source));
  assert.throws(() => readPortableInput(input, 'b'.repeat(40)), /MANIFEST_SOURCE/u);
  put('input/test-package.tgz', 'different-archive');
  assert.throws(() => readPortableInput(input, source), /TARBALL_BYTES/u);
  put('input/test-package.tgz', archiveBytes);
  put('input/unexpected.txt', 'extra');
  assert.throws(() => readPortableInput(input, source), /INPUT_FILE_SET/u);
  const changed = structuredClone(manifest);
  changed.tarball.sha512 = '0'.repeat(128);
  assert.notEqual(changed.tarball.sha512, manifest.tarball.sha512);
});
for (const [label, mutate, expected] of [
  [
    'path escape',
    (m) => {
      m.tarball.file = '../escape.tgz';
    },
    'MANIFEST_TARBALL',
  ],
  [
    'absolute path',
    (m) => {
      m.tarball.file = 'C:\\escape.tgz';
    },
    'MANIFEST_TARBALL',
  ],
  [
    'wrong package',
    (m) => {
      m.packageName = 'another';
    },
    'MANIFEST_PACKAGE',
  ],
  [
    'unknown field',
    (m) => {
      m.releaseApproved = true;
    },
    'MANIFEST_SHAPE',
  ],
  [
    'missing documentation URL',
    (m) => {
      m.documentationUrl = '';
    },
    'MANIFEST_DOCUMENTATION_URL',
  ],
  [
    'local documentation path',
    (m) => {
      m.documentationUrl = '/workspace/docs/README.md';
    },
    'MANIFEST_DOCUMENTATION_URL',
  ],
  [
    'obsolete manual manifest',
    (m) => {
      m.schemaVersion = 1;
    },
    'MANIFEST_SOURCE',
  ],
  [
    'unapproved documentation URL',
    (m) => {
      m.documentationUrl = 'https://example.invalid/docs/';
    },
    'MANIFEST_DOCUMENTATION_URL',
  ],
  [
    'bad digest',
    (m) => {
      m.tarball.sha512 = 'not-a-hash';
    },
    'MANIFEST_TARBALL',
  ],
  [
    'empty tarball',
    (m) => {
      m.tarball.size = 0;
    },
    'MANIFEST_TARBALL',
  ],
  [
    'stale manifest',
    (m) => {
      m.createdAt = '2000-01-01T00:00:00.000Z';
    },
    'MANIFEST_AGE',
  ],
])
  test(`manifest rejects ${label}`, (t) => {
    const { manifest } = fixture(t);
    mutate(manifest);
    assert.throws(() => validatePortableManifest(manifest, source), new RegExp(expected, 'u'));
  });

test('installed package scan rejects links and bundled docs but preserves the root README', (t) => {
  const { root, put } = fixture(t),
    target = put('linked-manual/README.md', 'not shipped'),
    installed = path.join(root, 'installed');
  put('installed/README.md', '# Package overview');
  assert.deepEqual(installedPackageFiles(installed), ['README.md']);
  symlinkSync(path.dirname(target), path.join(installed, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => installedPackageFiles(installed), /NON_REGULAR_PATH/u);
  put('bundled/dist/docs/nested/manual.md', 'must not ship');
  assert.throws(() => installedPackageFiles(path.join(root, 'bundled')), /PACKAGE_DIRECTORY/u);
});
test('six unique OS/Node cells accept identical tarball and exact successful raw observations', (t) => {
  const { manifest } = fixture(t),
    reports = portableCells.map((_, index) => cell(manifest, index));
  assert.equal(validatePortableMatrix(reports, manifest).cells.length, 6);
  assert.equal(validatePortableCell(reports[0], manifest), reports[0]);
});
test('a different valid-looking installed bundle digest cannot pass a cell or the six-cell matrix', (t) => {
  const { manifest } = fixture(t),
    reports = portableCells.map((_, index) => cell(manifest, index));
  reports[2].binSha256 = 'b'.repeat(64);
  assert.throws(() => validatePortableCell(reports[2], manifest), /CELL_BIN/u);
  assert.throws(() => validatePortableMatrix(reports, manifest), /CELL_BIN/u);
});
test('the manifest binds the independent source build, not a report-supplied digest', (t) => {
  const { manifest } = fixture(t);
  assert.equal(manifest.binSha256, hash('installed-bin'));
});
test('a substituted valid bundle digest is rejected against installed observations', (t) => {
  const { input, manifest } = fixture(t);
  manifest.binSha256 = 'b'.repeat(64);
  writeFileSync(path.join(input, 'manifest.json'), JSON.stringify(manifest));
  const { manifest: substituted } = readPortableInput(input, source);
  assert.throws(() => validatePortableCell(cell(substituted), substituted), /CELL_BIN/u);
  manifest.binSha256 = 'not-a-digest';
  assert.throws(() => validatePortableManifest(manifest, source), /MANIFEST_BIN/u);
});
test('manifest generation requires the exact built source CLI entry', (t) => {
  const { root, put } = fixture(t);
  put('missing-bin/other.tgz', archive('package/another.js'));
  rmSync(path.join(root, 'packages/cli/dist/bin/index.js'));
  assert.throws(() => makePortableManifest(path.join(root, 'missing-bin'), source, root), { code: 'ENOENT' });
});

test('manifest creation rejects an unsafe archive basename before npm reads it', (t) => {
  const { root, put } = fixture(t);
  put('unsafe-input/-unsafe.tgz', archive());
  assert.throws(() => makePortableManifest(path.join(root, 'unsafe-input'), source, root), /MANIFEST_TARBALL/u);
});
for (const [label, mutate, expected] of [
  [
    'boolean PASS with no observations',
    (r) => {
      r.commands = [];
    },
    'CELL_COMMAND_SET',
  ],
  [
    'wrong source',
    (r) => {
      r.manifest.sourceCommit = 'b'.repeat(40);
    },
    'CELL_BINDING',
  ],
  [
    'wrong tarball',
    (r) => {
      r.manifest.tarball.sha512 = 'b'.repeat(128);
    },
    'CELL_BINDING',
  ],
  [
    'wrong OS',
    (r) => {
      r.platform = 'win32';
    },
    'CELL_PLATFORM',
  ],
  [
    'wrong Node runtime',
    (r) => {
      r.nodeVersion = 'v24.0.0';
    },
    'CELL_PLATFORM',
  ],
  [
    'workspace dist',
    (r) => {
      r.cliBin = '/repo/packages/cli/dist/bin/index.js';
    },
    'CELL_BIN',
  ],
  [
    'wrong installed version',
    (r) => {
      r.version = '9.0.0';
    },
    'CELL_PACKAGE',
  ],
  [
    'missing package manifest',
    (r) => {
      r.packageFiles.pop();
    },
    'CELL_PACKAGE_FILES',
  ],
  [
    'bundled docs',
    (r) => {
      r.packageFiles.push('dist/docs/README.md');
      r.packageFiles.sort();
    },
    'Unapproved package file',
  ],
  [
    'help points elsewhere',
    (r) => {
      r.commands[2].stdout = 'Usage: freelog-cli /workspace/docs/README.md';
    },
    'CELL_HELP',
  ],
  [
    'wrong version stdout',
    (r) => {
      r.commands[1].stdout = '9.0.0\n';
    },
    'CELL_VERSION',
  ],
  [
    'nonzero child',
    (r) => {
      r.commands[1].status = 1;
    },
    'CELL_COMMAND_EXIT',
  ],
  [
    'signal child',
    (r) => {
      r.commands[1].signal = 'SIGTERM';
    },
    'CELL_COMMAND_EXIT',
  ],
  [
    'timeout child',
    (r) => {
      r.commands[1].timedOut = true;
    },
    'CELL_COMMAND_EXIT',
  ],
  [
    'buffer truncation',
    (r) => {
      r.commands[2].errorCode = 'ENOBUFS';
    },
    'CELL_COMMAND_EXIT',
  ],
  [
    'fake TTY flags',
    (r) => {
      r.commands[3].stdout = '{"stdin":false,"stdout":true}';
    },
    'CELL_TTY_FLAGS',
  ],
  [
    'incomplete TTY interaction',
    (r) => {
      r.commands[4].completedSteps = 1;
    },
    'CELL_TTY_CANCEL',
  ],
  [
    'cancelled draft changed',
    (r) => {
      r.afterWork.pop();
    },
    'CELL_LOCAL_BYTES',
  ],
  [
    'home changed',
    (r) => {
      r.afterHome.push({ path: 'auth' });
    },
    'CELL_LOCAL_BYTES',
  ],
  [
    'network attempt',
    (r) => {
      r.commands[1].network = '{"event":"ready"}\n{"event":"blocked"}\n{"event":"finished","attempts":1}\n';
    },
    'CELL_ISOLATION',
  ],
  [
    'missing network guard',
    (r) => {
      r.commands[1].network = '';
    },
    'CELL_ISOLATION',
  ],
  [
    'native access',
    (r) => {
      r.commands[4].native = '{"event":"ready"}\n{"event":"blocked"}\n{"event":"finished"}\n';
    },
    'CELL_ISOLATION',
  ],
  [
    'cleanup not done',
    (r) => {
      r.cleanup = 'NOT_TESTED';
    },
    'CELL_CLEANUP',
  ],
])
  test(`cell rejects ${label}`, (t) => {
    const { manifest } = fixture(t),
      report = cell(manifest);
    mutate(report);
    assert.throws(() => validatePortableCell(report, manifest), new RegExp(expected, 'u'));
  });

test('summary rejects missing, duplicate, failed and unknown cells rather than accepting the aggregate flag', (t) => {
  const { manifest } = fixture(t),
    reports = portableCells.map((_, index) => cell(manifest, index));
  assert.throws(() => validatePortableMatrix(reports.slice(1), manifest), /MATRIX_COUNT/u);
  const duplicate = structuredClone(reports);
  duplicate[1] = structuredClone(duplicate[0]);
  assert.throws(() => validatePortableMatrix(duplicate, manifest), /MATRIX_CELLS/u);
  const failed = structuredClone(reports);
  failed[2].status = 'FAIL';
  assert.throws(() => validatePortableMatrix(failed, manifest), /CELL_BINDING/u);
  const unknown = structuredClone(reports);
  unknown[2].runner = 'other-runner';
  assert.throws(() => validatePortableMatrix(unknown, manifest), /MATRIX_CELLS/u);
  assert.equal(JSON.parse(readFileSync(path.join(fixture(t).input, 'manifest.json'), 'utf8')).sourceCommit, source);
});

test('standalone success and rejection flush and exit despite an outstanding PTY-like native host handle', (t) => {
  const { root, put, archiveBytes } = fixture(t),
    repository = fileURLToPath(new URL('../..', import.meta.url));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key, value]) =>
        /^(?:PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|LANG|LC_ALL|TZ)$/iu.test(key) &&
        typeof value === 'string',
    ),
  );
  Object.assign(env, { HOME: root, USERPROFILE: root, APPDATA: root, LOCALAPPDATA: root, NODE_OPTIONS: '' });
  // The fixture also uses an isolated HOME and may run under a different OS account from the checkout owner.
  const git = spawnSync(
    'git',
    ['-c', 'safe.directory=', '-c', `safe.directory=${realpathSync(repository)}`, 'rev-parse', 'HEAD'],
    {
      cwd: repository,
      env,
      encoding: 'utf8',
      timeout: 10_000,
      maxBuffer: 20_000,
      windowsHide: true,
      shell: false,
    },
  );
  assert.equal(git.status, 0);
  assert.match(git.stdout.trim(), /^[a-f0-9]{40}$/u);
  put('timer-input/fixed.tgz', archiveBytes);
  const timerManifest = makePortableManifest(path.join(root, 'timer-input'), git.stdout.trim(), root);
  for (const [index, measured] of portableCells.entries()) {
    put(`timer-reports/${measured.runner}-node${measured.node}.json`, JSON.stringify(cell(timerManifest, index)));
  }
  const helper = fileURLToPath(new URL('../acceptance/portable-package-smoke.mjs', import.meta.url));
  const run = (args) =>
    spawnSync(process.execPath, ['--import', 'data:text/javascript,setInterval(()=>{},1000)', helper, ...args], {
      cwd: repository,
      env,
      encoding: 'utf8',
      timeout: 10_000,
      maxBuffer: 100_000,
      windowsHide: true,
      shell: false,
    });
  const success = run([
    'summarize',
    '--input',
    path.join(root, 'timer-input'),
    '--source',
    git.stdout.trim(),
    '--reports',
    path.join(root, 'timer-reports'),
    '--output',
    path.join(root, 'timer-summary.json'),
  ]);
  assert.equal(success.error?.code ?? null, null);
  assert.equal(success.signal, null);
  assert.equal(success.status, 0);
  assert.equal(success.stdout, 'Portable package checks completed.\n');
  assert.equal(success.stderr, '');
  const rejected = run(['unknown']);
  assert.equal(rejected.error?.code ?? null, null);
  assert.equal(rejected.signal, null);
  assert.equal(rejected.status, 1);
  assert.equal(rejected.stderr, 'PORTABLE_PACKAGE_FAILED: ARGUMENT_MODE\n');
  const output = path.join(root, 'wrong-source.json');
  const wrongSource = run([
    'run',
    '--input',
    path.join(root, 'timer-input'),
    '--source',
    source,
    '--runner',
    portableCells.find((item) => item.platform === process.platform).runner,
    '--node',
    '22',
    '--output',
    output,
  ]);
  assert.equal(wrongSource.status, 1);
  assert.equal(wrongSource.error?.code ?? null, null);
  assert.equal(wrongSource.stderr, 'PORTABLE_PACKAGE_FAILED: CHECKOUT_SOURCE\n');
  const diagnostic = JSON.parse(readFileSync(output, 'utf8'));
  assert.equal(diagnostic.status, 'FAIL');
  assert.equal(diagnostic.failure, 'CHECKOUT_SOURCE');
  assert.deepEqual(diagnostic.commands, []);
});

#!/usr/bin/env node
/** X03: one tarball, six independently measured installed-package cells. Not release approval. */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pathsForPlatform, nodeExecutableName, fileUrlForPlatform } from '../../packages/cli/src/platform/os/paths.mjs';
import { isDeepStrictEqual, stripVTControlCharacters } from 'node:util';
import { runTty } from '../tty-driver.mjs';
import { requireInstalledCli, snapshot } from '../verify-command-parameters.mjs';
import { isSupportedNodeVersion } from '../../packages/cli/src/core/nodeVersion.mjs';
import { assertPackageFileAllowed } from '../../scripts/release/core.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const packageName = '@freelog/cli';
const runnerPlatforms = Object.freeze({
  'ubuntu-latest': 'linux',
  'windows-latest': 'win32',
  'macos-latest': 'darwin',
});
export const portableCells = Object.freeze(
  Object.entries(runnerPlatforms).flatMap(([runner, platform]) =>
    [22, 24].map((node) => Object.freeze({ runner, platform, node })),
  ),
);
const hash = (bytes, algorithm = 'sha256') => createHash(algorithm).update(bytes).digest('hex');
const check = (condition, message) => {
  if (!condition) throw new Error(message);
};
const ordinary = (file, directory = false) => {
  const info = lstatSync(file);
  check(
    !info.isSymbolicLink() && realpathSync(file) === file && (directory ? info.isDirectory() : info.isFile()),
    'NON_REGULAR_PATH',
  );
  return info;
};
const readJson = (file) => {
  ordinary(file);
  check(lstatSync(file).size <= 2_000_000, 'JSON_TOO_LARGE');
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new Error('INVALID_JSON');
  }
};
const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' });
const sourceSha = (value) => typeof value === 'string' && /^[a-f0-9]{40}$/u.test(value);
/** Inspect the actual installed package, rejecting bundled docs, links and unexpected files. */
export function installedPackageFiles(root) {
  ordinary(root, true);
  const files = [];
  function walk(directory) {
    for (const name of readdirSync(directory).sort()) {
      const file = path.join(directory, name),
        info = lstatSync(file);
      ordinary(file, info.isDirectory());
      const relative = path.relative(root, file).split(path.sep).join('/');
      if (info.isDirectory()) {
        check(['dist', 'dist/bin'].includes(relative), 'PACKAGE_DIRECTORY');
        walk(file);
      } else {
        assertPackageFileAllowed(relative);
        files.push(relative);
      }
    }
  }
  walk(root);
  return files.sort();
}

export function validatePortableManifest(value, expectedSource) {
  check(
    value &&
      !Array.isArray(value) &&
      Object.keys(value).sort().join(',') ===
        'binSha256,createdAt,documentationUrl,packageName,schemaVersion,sourceCommit,tarball,version',
    'MANIFEST_SHAPE',
  );
  check(
    value.schemaVersion === 2 && sourceSha(expectedSource) && value.sourceCommit === expectedSource,
    'MANIFEST_SOURCE',
  );
  check(typeof value.binSha256 === 'string' && /^[a-f0-9]{64}$/u.test(value.binSha256), 'MANIFEST_BIN');
  check(
    value.packageName === packageName &&
      typeof value.version === 'string' &&
      /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/u.test(value.version),
    'MANIFEST_PACKAGE',
  );
  const created = Date.parse(value.createdAt);
  check(
    Number.isFinite(created) && created <= Date.now() + 60_000 && Date.now() - created <= 86_400_000,
    'MANIFEST_AGE',
  );
  const tar = value.tarball;
  check(
    tar &&
      Object.keys(tar).sort().join(',') === 'file,sha512,size' &&
      typeof tar.file === 'string' &&
      /^[A-Za-z0-9][A-Za-z0-9._-]*\.tgz$/u.test(tar.file) &&
      /^[a-f0-9]{128}$/u.test(tar.sha512) &&
      Number.isSafeInteger(tar.size) &&
      tar.size > 0,
    'MANIFEST_TARBALL',
  );
  check(value.documentationUrl === 'https://widget-docs.freelog.cn/cli/', 'MANIFEST_DOCUMENTATION_URL');
  return value;
}

export function readPortableInput(input, expectedSource) {
  const directory = path.resolve(input);
  ordinary(directory, true);
  const manifest = validatePortableManifest(readJson(path.join(directory, 'manifest.json')), expectedSource);
  check(
    isDeepStrictEqual(readdirSync(directory).sort(), ['manifest.json', manifest.tarball.file].sort()),
    'INPUT_FILE_SET',
  );
  const tarball = path.join(directory, manifest.tarball.file);
  ordinary(tarball);
  const bytes = readFileSync(tarball);
  check(bytes.length === manifest.tarball.size && hash(bytes, 'sha512') === manifest.tarball.sha512, 'TARBALL_BYTES');
  return { manifest, tarball };
}

export function makePortableManifest(input, sourceCommit, sourceRoot = repoRoot) {
  check(sourceSha(sourceCommit), 'MANIFEST_SOURCE');
  const directory = path.resolve(input);
  ordinary(directory, true);
  const entries = readdirSync(directory);
  check(entries.length === 1 && entries[0].endsWith('.tgz'), 'PACK_FILE_SET');
  check(/^[A-Za-z0-9][A-Za-z0-9._-]*\.tgz$/u.test(entries[0]), 'MANIFEST_TARBALL');
  const tarball = path.join(directory, entries[0]);
  ordinary(tarball);
  // npm is the archive reader used by users and every matrix cell. The source
  // build supplies the independent expected bytes, checked after npm installs.
  const builtBin = path.resolve(sourceRoot, 'packages/cli/dist/bin/index.js');
  ordinary(builtBin);
  const bytes = readFileSync(tarball),
    pkg = readJson(path.join(sourceRoot, 'packages/cli/package.json'));
  const manifest = {
    schemaVersion: 2,
    sourceCommit,
    createdAt: new Date().toISOString(),
    packageName: pkg.name,
    version: pkg.version,
    binSha256: hash(readFileSync(builtBin)),
    tarball: { file: entries[0], size: bytes.length, sha512: hash(bytes, 'sha512') },
    documentationUrl: 'https://widget-docs.freelog.cn/cli/',
  };
  validatePortableManifest(manifest, sourceCommit);
  writeJson(path.join(directory, 'manifest.json'), manifest);
  return manifest;
}

const completed = (result) =>
  result && result.status === 0 && result.signal === null && result.errorCode === null && result.timedOut === false;
const normalized = (text) => (typeof text === 'string' ? text.replace(/\r\n/gu, '\n') : '');
function guardEvents(text, native = false) {
  let events;
  try {
    events = text
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
  } catch {
    return false;
  }
  return (
    events.length === 2 &&
    events[0].event === 'ready' &&
    events[1].event === 'finished' &&
    (native || events[1].attempts === 0)
  );
}

function portableCommandArguments(report, manifest) {
  const fsPath = pathsForPlatform(report.platform);
  const absolute = (value) =>
    typeof value === 'string' && fsPath.isAbsolute(value) && fsPath.normalize(value) === value;
  check(
    [report.root, report.nodeExecutable, report.npmCli, report.harnessRoot, report.inputRoot].every(absolute) &&
      /^freelog-portable-smoke-/u.test(fsPath.basename(report.root)) &&
      fsPath.basename(report.nodeExecutable).toLowerCase() === nodeExecutableName(report.platform),
    'CELL_COMMAND_PATHS',
  );
  const nodeDirectory = fsPath.dirname(report.nodeExecutable);
  check(
    [
      fsPath.join(nodeDirectory, 'node_modules/npm/bin/npm-cli.js'),
      fsPath.resolve(nodeDirectory, '../lib/node_modules/npm/bin/npm-cli.js'),
    ].includes(report.npmCli),
    'CELL_NPM_ENTRY',
  );
  const bin = fsPath.join(report.root, 'install/node_modules/@freelog/cli/dist/bin/index.js');
  check(report.cliBin === bin, 'CELL_BIN');
  const asUrl = (file) => fileUrlForPlatform(file, report.platform);
  const prefix = [
    '--no-warnings',
    '--experimental-loader',
    asUrl(fsPath.join(report.root, 'native-loader.mjs')),
    '--require',
    fsPath.join(report.root, 'native.cjs'),
    '--import',
    asUrl(fsPath.join(report.harnessRoot, 'test/acceptance/deny-network.mjs')),
  ];
  return [
    [
      report.npmCli,
      'install',
      '--prefix',
      fsPath.join(report.root, 'install'),
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--registry=https://registry.npmjs.org/',
      fsPath.join(report.inputRoot, manifest.tarball.file),
    ],
    [...prefix, bin, '--cli-version'],
    [...prefix, bin, '--help'],
    [
      ...prefix,
      '-e',
      'console.log(JSON.stringify({stdin:process.stdin.isTTY,stdout:process.stdout.isTTY}));process.exit(0)',
    ],
    [...prefix, bin, 'version', 'draft', 'discard', '--resource', 'file:1.json', '--env', 'dev'],
  ];
}

/** Source-fixed success requirements, not a PASS flag or a caller-provided assertion list. */
export function validatePortableCell(report, manifest) {
  check(
    report?.schemaVersion === 2 && report.status === 'PASS' && isDeepStrictEqual(report.manifest, manifest),
    'CELL_BINDING',
  );
  const expected = portableCells.find((cell) => cell.runner === report.runner && cell.node === report.node);
  check(
    expected &&
      report.platform === expected.platform &&
      typeof report.nodeVersion === 'string' &&
      new RegExp(`^v${expected.node}\\.\\d+\\.\\d+$`, 'u').test(report.nodeVersion) &&
      isSupportedNodeVersion(report.nodeVersion),
    'CELL_PLATFORM',
  );
  check(
    typeof report.cliBin === 'string' &&
      report.cliBin.replace(/\\/gu, '/').endsWith('/node_modules/@freelog/cli/dist/bin/index.js') &&
      report.binSha256 === manifest.binSha256,
    'CELL_BIN',
  );
  check(report.packageName === manifest.packageName && report.version === manifest.version, 'CELL_PACKAGE');
  check(
    Array.isArray(report.packageFiles) &&
      report.packageFiles.includes('package.json') &&
      report.packageFiles.includes('dist/bin/index.js') &&
      new Set(report.packageFiles).size === report.packageFiles.length &&
      isDeepStrictEqual(report.packageFiles, [...report.packageFiles].sort()),
    'CELL_PACKAGE_FILES',
  );
  for (const file of report.packageFiles) assertPackageFileAllowed(file);
  const commands = report.commands;
  check(
    Array.isArray(commands) &&
      isDeepStrictEqual(
        commands.map((item) => item?.id),
        ['install', 'version', 'help', 'tty-flags', 'tty-discard-cancel'],
      ),
    'CELL_COMMAND_SET',
  );
  const expectedArgv = portableCommandArguments(report, manifest);
  check(
    commands.every(
      (command, index) =>
        command.program === report.nodeExecutable && isDeepStrictEqual(command.argv, expectedArgv[index]),
    ),
    'CELL_COMMAND_ARGV',
  );
  check(commands.every(completed), 'CELL_COMMAND_EXIT');
  check(normalized(commands[1].stdout) === `${manifest.version}\n` && commands[1].stderr === '', 'CELL_VERSION');
  check(
    typeof commands[2].stdout === 'string' &&
      commands[2].stdout.includes('用法： freelog-cli') &&
      commands[2].stdout.includes(`使用文档：${manifest.documentationUrl}`) &&
      commands[2].stderr === '',
    'CELL_HELP',
  );
  let flags;
  try {
    flags = JSON.parse(stripVTControlCharacters(commands[3].stdout).trim());
  } catch {
    throw new Error('CELL_TTY_FLAGS');
  }
  check(isDeepStrictEqual(flags, { stdin: true, stdout: true }), 'CELL_TTY_FLAGS');
  check(
    commands[3].completedSteps === 1 && isDeepStrictEqual(commands[3].matchedPrompts, ['"stdin":true']),
    'CELL_TTY_FLAG_STEP',
  );
  check(
    commands[4].completedSteps === 2 &&
      isDeepStrictEqual(commands[4].matchedPrompts, ['确认丢弃工作稿？', '已取消']) &&
      stripVTControlCharacters(commands[4].stdout).includes('已取消'),
    'CELL_TTY_CANCEL',
  );
  check(
    Array.isArray(report.beforeWork) &&
      report.beforeWork.length > 2 &&
      isDeepStrictEqual(report.beforeWork, report.afterWork) &&
      Array.isArray(report.beforeHome) &&
      isDeepStrictEqual(report.beforeHome, report.afterHome),
    'CELL_LOCAL_BYTES',
  );
  check(
    commands.slice(1).every((item) => guardEvents(item.network) && guardEvents(item.native, true)),
    'CELL_ISOLATION',
  );
  check(
    report.cleanup === 'PASS' &&
      typeof report.startedAt === 'string' &&
      typeof report.finishedAt === 'string' &&
      Date.parse(report.startedAt) <= Date.parse(report.finishedAt),
    'CELL_CLEANUP',
  );
  return report;
}

export function validatePortableMatrix(reports, manifest) {
  check(Array.isArray(reports) && reports.length === portableCells.length, 'MATRIX_COUNT');
  const keys = reports.map((report) => `${report?.runner}/${report?.node}`);
  check(
    new Set(keys).size === portableCells.length &&
      portableCells.every((cell) => keys.includes(`${cell.runner}/${cell.node}`)),
    'MATRIX_CELLS',
  );
  for (const report of reports) validatePortableCell(report, manifest);
  return {
    schemaVersion: 1,
    status: 'PASS',
    sourceCommit: manifest.sourceCommit,
    tarballSha512: manifest.tarball.sha512,
    cells: portableCells.map((cell) => ({ ...cell, status: 'PASS' })),
    scope: 'same-package installed smoke and representative local TTY only; not product or release approval',
  };
}

function isolatedEnvironment(home, root, extra = {}) {
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key, value]) =>
        /^(?:PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|LANG|LC_ALL|TZ)$/iu.test(key) &&
        typeof value === 'string',
    ),
  );
  return {
    ...inherited,
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    XDG_CONFIG_HOME: home,
    TEMP: root,
    TMP: root,
    TMPDIR: root,
    NODE_OPTIONS: '',
    FREELOG_ENV: 'dev',
    NO_COLOR: '1',
    ...extra,
  };
}
function execute(program, args, cwd, env, timeout = 20_000) {
  const result = spawnSync(program, args, {
    cwd,
    env,
    encoding: 'utf8',
    timeout,
    maxBuffer: 200_000,
    windowsHide: true,
    shell: false,
  });
  return {
    program,
    argv: args,
    status: result.status ?? null,
    signal: result.signal ?? null,
    errorCode: result.error?.code ?? null,
    timedOut: result.error?.code === 'ETIMEDOUT',
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}
function npmEntry(nodeExecutable = process.execPath) {
  const directory = path.dirname(nodeExecutable);
  const candidates = [
    path.join(directory, 'node_modules/npm/bin/npm-cli.js'),
    path.resolve(directory, '../lib/node_modules/npm/bin/npm-cli.js'),
  ];
  for (const file of candidates) if (existsSync(file)) return realpathSync(file);
  throw new Error('NPM_JS_ENTRY_MISSING');
}
function writeNativeGuards(root) {
  const preload = path.join(root, 'native.cjs'),
    loader = path.join(root, 'native-loader.mjs');
  writeFileSync(
    preload,
    `const fs=require('node:fs'),Module=require('node:module'),{isMainThread}=require('node:worker_threads');
const file=process.env.FREELOG_PORTABLE_NATIVE_TRACE;const record=event=>fs.appendFileSync(file,JSON.stringify({event})+'\\n');
class Entry{constructor(){record('blocked');throw new Error('Native keyring access forbidden');}}
const original=Module._load;Module._load=function(name,...args){if(name==='@napi-rs/keyring')return {Entry};if(typeof name==='string'&&/keyring.*\\.node/.test(name)){record('blocked');throw new Error('Native keyring access forbidden');}return original.call(this,name,...args);};
if(isMainThread){record('ready');process.once('exit',()=>record('finished'));}
`,
    { flag: 'wx' },
  );
  const replacement = `import fs from 'node:fs';export class Entry{constructor(){fs.appendFileSync(process.env.FREELOG_PORTABLE_NATIVE_TRACE,JSON.stringify({event:'blocked'})+'\\n');throw new Error('Native keyring access forbidden');}}`;
  writeFileSync(
    loader,
    `export function resolve(name,context,next){if(name==='@napi-rs/keyring')return {url:${JSON.stringify(`data:text/javascript;base64,${Buffer.from(replacement).toString('base64')}`)},shortCircuit:true};if(name.startsWith('@napi-rs/keyring'))throw new Error('Native keyring subpath forbidden');return next(name,context);}`,
    { flag: 'wx' },
  );
  return [
    '--no-warnings',
    '--experimental-loader',
    pathToFileURL(loader).href,
    '--require',
    preload,
    '--import',
    new URL('./deny-network.mjs', import.meta.url).href,
  ];
}

function initialReport({ sourceCommit, runner, node }) {
  return {
    schemaVersion: 2,
    status: 'FAIL',
    sourceCommit: sourceSha(sourceCommit) ? sourceCommit : null,
    runner: Object.hasOwn(runnerPlatforms, runner) ? runner : null,
    platform: process.platform,
    node: [22, 24].includes(Number(node)) ? Number(node) : null,
    nodeVersion: process.version,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    commands: [],
    cleanup: 'NOT_TESTED',
  };
}

export async function runPortableSmoke({ input, sourceCommit, runner, node, output }) {
  const report = initialReport({ sourceCommit, runner, node });
  try {
    check(
      runnerPlatforms[runner] === process.platform &&
        Number(node) === Number(process.versions.node.split('.')[0]) &&
        isSupportedNodeVersion(process.versions.node),
      'HOST_CELL_MISMATCH',
    );
    const { manifest, tarball } = readPortableInput(input, sourceCommit);
    Object.assign(report, {
      manifest,
      nodeExecutable: realpathSync(process.execPath),
      harnessRoot: realpathSync(repoRoot),
      inputRoot: path.dirname(tarball),
    });
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-portable-smoke-'))),
      home = path.join(root, 'home'),
      work = path.join(root, 'work'),
      install = path.join(root, 'install');
    report.root = root;
    for (const directory of [home, work, install]) mkdirSync(directory);
    const npmrc = path.join(root, 'user.npmrc'),
      globalNpmrc = path.join(root, 'global.npmrc');
    writeFileSync(npmrc, '');
    writeFileSync(globalNpmrc, '');
    report.npmCli = npmEntry(report.nodeExecutable);
    const installed = execute(
      report.nodeExecutable,
      [
        report.npmCli,
        'install',
        '--prefix',
        install,
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
        '--registry=https://registry.npmjs.org/',
        tarball,
      ],
      root,
      isolatedEnvironment(home, root, {
        NPM_CONFIG_USERCONFIG: npmrc,
        NPM_CONFIG_GLOBALCONFIG: globalNpmrc,
        NPM_CONFIG_CACHE: path.join(root, 'npm-cache'),
      }),
      120_000,
    );
    report.commands.push({ id: 'install', ...installed });
    check(completed(installed), 'INSTALL_FAILED');
    const cliBin = path.join(install, 'node_modules/@freelog/cli/dist/bin/index.js');
    const pkg = requireInstalledCli({ FREELOG_TEST_CLI_BIN: cliBin, FREELOG_TEST_CANDIDATE_MODE: '1' });
    Object.assign(report, pkg);
    check(report.binSha256 === manifest.binSha256, 'CELL_BIN');
    check(report.packageName === manifest.packageName && report.version === manifest.version, 'CELL_PACKAGE');
    report.packageFiles = installedPackageFiles(path.join(install, 'node_modules/@freelog/cli'));
    mkdirSync(path.join(work, '.freelog'));
    writeFileSync(path.join(work, 'artifact.bin'), 'portable-smoke');
    writeJson(path.join(work, '.freelog/1.json'), {
      schemaVersion: 1,
      subject: 'resource',
      resourceId: 'synthetic-resource',
      resourceName: 'synthetic/portable',
      name: 'portable',
      title: 'Portable',
      typeCode: 'VIDEO',
      filePath: 'artifact.bin',
      env: 'dev',
    });
    writeJson(path.join(work, '.freelog/1.version.json'), {
      schemaVersion: 1,
      draftKind: 'update',
      resourceId: 'synthetic-resource',
      resourceTypeCode: 'VIDEO',
      fromVersion: '1.0.0',
      fileSha1: null,
      filename: null,
      analyzedSha1: null,
      description: 'Preserve this draft',
      inputAttrs: [],
      orphanedInputAttrs: [],
      customPropertyDescriptors: [],
      dependencies: [],
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    report.beforeWork = snapshot(work);
    report.beforeHome = snapshot(home);
    const prefix = writeNativeGuards(root);
    async function command(id, args, ttySteps) {
      const network = path.join(root, `${id}.network.jsonl`),
        native = path.join(root, `${id}.native.jsonl`);
      writeFileSync(network, '');
      writeFileSync(native, '');
      const env = isolatedEnvironment(home, root, {
        FREELOG_TEST_NETWORK_LOG: network,
        FREELOG_PORTABLE_NATIVE_TRACE: native,
      });
      let result;
      if (ttySteps) {
        const observed = await runTty({
          cwd: work,
          program: report.nodeExecutable,
          args: [...prefix, ...args],
          env,
          steps: ttySteps,
          timeoutSeconds: 25,
          maxOutputBytes: 200_000,
        });
        result = {
          program: report.nodeExecutable,
          argv: [...prefix, ...args],
          status: observed.status,
          signal: observed.signal,
          errorCode: observed.completed ? null : 'TTY_INCOMPLETE',
          timedOut: !observed.completed && observed.stderr.includes('TTY 超时'),
          stdout: observed.stdout,
          stderr: observed.stderr,
          completedSteps: observed.completedSteps,
          matchedPrompts: observed.matchedPrompts,
        };
      } else result = execute(report.nodeExecutable, [...prefix, ...args], work, env);
      const entry = { id, ...result, network: readFileSync(network, 'utf8'), native: readFileSync(native, 'utf8') };
      report.commands.push(entry);
      check(completed(entry), `COMMAND_FAILED_${id}`);
    }
    await command('version', [cliBin, '--cli-version']);
    await command('help', [cliBin, '--help']);
    await command(
      'tty-flags',
      ['-e', 'console.log(JSON.stringify({stdin:process.stdin.isTTY,stdout:process.stdout.isTTY}));process.exit(0)'],
      [{ expect: '"stdin":true' }],
    );
    await command(
      'tty-discard-cancel',
      [cliBin, 'version', 'draft', 'discard', '--resource', 'file:1.json', '--env', 'dev'],
      [{ expect: '确认丢弃工作稿？', send: '\r' }, { expect: '已取消' }],
    );
    report.afterWork = snapshot(work);
    report.afterHome = snapshot(home);
    // Validate business observations before cleanup, but do not emit final PASS until owned cleanup succeeds.
    const prospective = { ...report, status: 'PASS', cleanup: 'PASS', finishedAt: new Date().toISOString() };
    validatePortableCell(prospective, manifest);
    check(
      path.dirname(realpathSync(root)) === realpathSync(tmpdir()) &&
        path.basename(root).startsWith('freelog-portable-smoke-'),
      'CLEANUP_OWNER',
    );
    rmSync(root, { recursive: true });
    report.cleanup = 'PASS';
    report.status = 'PASS';
  } catch (error) {
    report.failure =
      error instanceof Error && /^[A-Z0-9_-]+$/u.test(error.message) ? error.message : 'PORTABLE_SMOKE_FAILED';
  }
  report.finishedAt = new Date().toISOString();
  writeJson(path.resolve(output), report);
  check(report.status === 'PASS', report.failure ?? 'PORTABLE_SMOKE_FAILED');
  return report;
}

function argumentsFor(argv) {
  const [mode, ...args] = argv;
  check(['make-manifest', 'run', 'summarize'].includes(mode), 'ARGUMENT_MODE');
  const allowed =
    mode === 'make-manifest'
      ? ['input', 'source']
      : mode === 'run'
        ? ['input', 'source', 'runner', 'node', 'output']
        : ['input', 'source', 'reports', 'output'];
  const options = {};
  check(args.length === allowed.length * 2, 'ARGUMENT_COUNT');
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index]?.slice(2),
      value = args[index + 1];
    check(
      args[index]?.startsWith('--') &&
        allowed.includes(key) &&
        !Object.hasOwn(options, key) &&
        typeof value === 'string' &&
        value &&
        !value.startsWith('--'),
      'ARGUMENT_VALUE',
    );
    options[key] = value;
  }
  return { mode, options };
}
export async function main(argv = process.argv.slice(2)) {
  const { mode, options } = argumentsFor(argv);
  // Isolated HOME drops host trust settings; trust only this checkout for this read, never persist it.
  const head = execute(
    'git',
    ['-c', 'safe.directory=', '-c', `safe.directory=${realpathSync(repoRoot)}`, 'rev-parse', 'HEAD'],
    repoRoot,
    isolatedEnvironment(tmpdir(), tmpdir()),
  );
  if (!completed(head) || head.stdout.trim() !== options.source) {
    if (mode === 'run') {
      const report = initialReport({ ...options, sourceCommit: options.source });
      Object.assign(report, { failure: 'CHECKOUT_SOURCE', finishedAt: new Date().toISOString() });
      writeJson(path.resolve(options.output), report);
    }
    throw new Error('CHECKOUT_SOURCE');
  }
  if (mode === 'make-manifest') {
    makePortableManifest(options.input, options.source);
    return;
  }
  if (mode === 'run') {
    await runPortableSmoke({ ...options, sourceCommit: options.source });
    return;
  }
  const { manifest } = readPortableInput(options.input, options.source);
  const directory = path.resolve(options.reports);
  ordinary(directory, true);
  const files = readdirSync(directory).sort();
  check(
    files.length === portableCells.length && files.every((file) => /^[a-z]+-latest-node(?:22|24)\.json$/u.test(file)),
    'MATRIX_FILES',
  );
  const reports = files.map((file) => {
    const report = readJson(path.join(directory, file));
    check(file === `${report.runner}-node${report.node}.json`, 'MATRIX_REPORT_NAME');
    return report;
  });
  writeJson(path.resolve(options.output), validatePortableMatrix(reports, manifest));
}

/** Only bounded validation codes may cross the CLI boundary. */
export function portableFailureMessage(error) {
  if (!(error instanceof Error)) return 'VALIDATION_FAILED';
  if (/^[A-Z0-9_-]+$/u.test(error.message)) return error.message;
  return 'VALIDATION_FAILED';
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Completed node-pty sessions may leave native host handles alive. Match the existing
  // standalone producers: evidence and owned cleanup finish first, then flush and exit.
  main()
    .then(() => process.stdout.write('Portable package checks completed.\n', () => process.exit(0)))
    .catch((error) =>
      process.stderr.write(`PORTABLE_PACKAGE_FAILED: ${portableFailureMessage(error)}\n`, () => process.exit(1)),
    );
}

/** Synthetic-only execution of public producer source; no host credentials, SDK or command execution. */
import * as crypto from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import * as url from 'node:url';
import { format, isDeepStrictEqual, stripVTControlCharacters } from 'node:util';
import vm from 'node:vm';
import * as zlib from 'node:zlib';
import { releaseVersion } from '../../../scripts/release/version.mjs';
import { matchesCommandResult, processResult, writeSuiteCases } from '../../acceptance/protocol.mjs';
import { fixedTemplateSamples, SampleUnavailableError } from '../../acceptance/template-samples.mjs';

const testRoot = url.fileURLToPath(new URL('../../', import.meta.url));
const repoRoot = path.dirname(testRoot);
const fakePassword = `SYNTHETIC_PRIVATE_${'x'.repeat(1_300)}_END`;
const diagnostic = `unlabelled ${fakePassword}\nAPI query failed: Authorization: Bearer SYNTHETIC_AUTH; Cookie: sid=SYNTHETIC_COOKIE; refresh=SYNTHETIC_REFRESH\npassword marker\n`;
const malformed = '{"primary":{"loginName":"qa","password":                  PW839}}';

/** Execute a producer with synthetic side-effect ports, optionally stopping at its build call. */
export async function exerciseProducer(
  file,
  mode,
  { reportPath, skipBuild = true, argv = [], sourceTransform = (source) => source } = {},
) {
  const state = {
    logs: [],
    files: new Map(),
    calls: [],
    builds: [],
    reports: [],
    network: 0,
    tty: [],
    exitCode: null,
    error: null,
  };
  class Exit extends Error {
    constructor(code) {
      super(`Synthetic process exit ${code}`);
      this.code = code;
    }
  }
  const cliResult = () => ({
    status: 1,
    signal: null,
    stdout: '{"code":"SYNTHETIC_FAILURE","message":"failure retained"}',
    stderr: diagnostic,
  });
  const fs = {
    existsSync: () => true,
    statSync: () => ({ isFile: () => true, isDirectory: () => false }),
    readFileSync(file) {
      if (path.basename(String(file)) === '.freelog-test-credentials.local.json') {
        if (mode === 'parse') return malformed;
        if (mode === 'read') throw new Error('Synthetic read failure PW839');
        return JSON.stringify({
          primary: { loginName: mode === 'build' ? 'freelog-synthetic' : 'qa', password: fakePassword },
        });
      }
      if (String(file).includes('optional-config'))
        return JSON.stringify({ typeCode: 'RT005001', artifact: 'fixtures/media/sample-image.png' });
      if (path.basename(String(file)) === '1.json') return '{"resourceId":"synthetic-source"}';
      return state.files.get(String(file)) ?? 'synthetic fixture';
    },
    writeFileSync(file, value) {
      state.files.set(String(file), String(value));
    },
    appendFileSync(file, value) {
      state.files.set(String(file), (state.files.get(String(file)) ?? '') + String(value));
    },
    mkdirSync() {},
    copyFileSync() {},
    cpSync() {},
    rmSync() {},
    openSync() {
      throw new Error('Synthetic build tests must not open real descriptors');
    },
    closeSync() {},
    fsyncSync() {},
    realpathSync: (file) => String(file),
    lstatSync: () => ({ isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false }),
    mkdtempSync: (prefix) => `${prefix}synthetic`,
    readdirSync: () => [],
    createWriteStream: () => {
      throw new Error('Synthetic failure test must not create archives');
    },
  };
  const spawn = (_command, args, options) => {
    state.calls.push({ args, input: options?.input });
    if (mode === 'throw') throw new Error(diagnostic);
    if (mode === 'pty') {
      const words = args.slice(1);
      let stdout = 'synthetic unchanged policy list';
      if (words.includes('template'))
        stdout = JSON.stringify({ templates: Array.from({ length: 21 }, (_, n) => ({ id: `t${n}`, parameters: [] })) });
      return { status: 0, signal: null, stdout, stderr: '' };
    }
    return cliResult();
  };
  const proc = {
    argv: ['node', path.join(testRoot, file), '--env', 'dev', ...(skipBuild ? ['--skip-build'] : []), ...argv],
    env: {},
    platform: process.platform,
    version: process.version,
    stdout: {
      write(value, callback) {
        state.logs.push(String(value));
        callback?.();
        return true;
      },
    },
    stderr: {
      write(value, callback) {
        state.logs.push(String(value));
        callback?.();
        return true;
      },
    },
    execPath: process.execPath,
    cwd: () => path.dirname(testRoot),
    exit(code) {
      state.exitCode = code;
      throw new Exit(code);
    },
    get exitCode() {
      return state.exitCode;
    },
    set exitCode(code) {
      state.exitCode = code;
    },
  };
  const context = vm.createContext({
    Buffer,
    URL,
    Error,
    process: proc,
    console: {
      log: (...args) => state.logs.push(format(...args)),
      error: (...args) => state.logs.push(format(...args)),
    },
    AbortController,
    setTimeout,
    clearTimeout,
    fetch: async () => {
      state.network += 1;
      throw new Error('Synthetic VM forbids network');
    },
  });
  const modules = new Map();
  const synthetic = (key, values) => {
    if (!modules.has(key))
      modules.set(
        key,
        new vm.SyntheticModule(
          Object.keys(values),
          function () {
            for (const [name, value] of Object.entries(values)) this.setExport(name, value);
          },
          { context, identifier: key },
        ),
      );
    return modules.get(key);
  };
  const builtins = {
    'node:fs': { ...fs, default: fs },
    'node:path': { ...path, default: path },
    'node:os': {
      tmpdir: () => path.join(path.dirname(testRoot), '.synthetic-unused'),
      default: { tmpdir: () => path.join(path.dirname(testRoot), '.synthetic-unused') },
    },
    'node:url': url,
    'node:crypto': crypto,
    'node:zlib': zlib,
    'node:util': { isDeepStrictEqual, stripVTControlCharacters },
    'node:child_process': {
      spawnSync: spawn,
      spawn() {
        throw new Error('Synthetic VM forbids asynchronous process launch');
      },
    },
    'node:module': {
      createRequire: () => () => () => {
        throw new Error('Synthetic failure test must not create archives');
      },
    },
  };
  const linker = async (specifier, parent) => {
    if (builtins[specifier]) return synthetic(specifier, builtins[specifier]);
    const resolved = new URL(specifier, parent.identifier);
    const isPort = (relative) => resolved.href === url.pathToFileURL(path.join(repoRoot, relative)).href;
    if (isPort('packages/cli/src/platform/os/process.mjs'))
      return synthetic('platform-process', {
        runCommandSync(program, args, options) {
          if (skipBuild) throw new Error('Synthetic skip-build test must not launch a build');
          state.builds.push({ program, args: Array.from(args), cwd: options?.cwd, timeout: options?.timeout });
          return { status: 1, signal: null, timedOut: false, stdout: '', stderr: '' };
        },
      });
    if (isPort('test/acceptance/cli-bin.mjs'))
      return synthetic('cli-bin', { resolveCliBin: () => '/synthetic-cli.mjs', skipWorkspaceBuild: () => skipBuild });
    if (isPort('test/acceptance/cleanup.mjs')) return synthetic('cleanup', { cleanupWorkspace: () => undefined });
    if (isPort('test/acceptance/template-samples.mjs'))
      return synthetic('samples', { fixedTemplateSamples, SampleUnavailableError });
    if (isPort('test/acceptance/protocol.mjs'))
      return synthetic('protocol', {
        matchesCommandResult,
        processResult,
        consoleProducer: 'verify-console-roundtrip.mjs',
        validateCandidateReport() {
          throw new Error('Synthetic build test must not validate release evidence');
        },
        validateCompletedConsoleSuite() {
          throw new Error('Synthetic build test must not accept producer evidence');
        },
        validateScopedProductTrace() {
          throw new Error('Synthetic build test must not accept scoped evidence');
        },
        validateSuiteCases() {
          throw new Error('Synthetic build test must not accept producer evidence');
        },
        writeSuiteCases(cases) {
          state.reports.push(JSON.parse(JSON.stringify(cases)));
          if (reportPath) writeSuiteCases(cases, reportPath);
        },
      });
    if (isPort('test/tty-driver.mjs'))
      return synthetic('tty', {
        probeTty: async () => ({ available: true }),
        runTty: async () => {
          const result = {
            completed: false,
            signal: null,
            status: 1,
            stdout: diagnostic,
            stderr: diagnostic,
            completedSteps: 0,
            matchedPrompts: [],
          };
          state.tty.push(result);
          return result;
        },
      });
    if (isPort('packages/tools-lib/dist/node.mjs'))
      return synthetic('sdk', { FServiceAPI: {}, FUtil: { configurePlatform() {} } });
    if (resolved.href === new URL('../../../scripts/release/core.mjs', import.meta.url).href)
      return synthetic('release', {
        readCandidate() {
          throw new Error('Synthetic build test forbids candidates');
        },
      });
    if (resolved.href === new URL('../../../scripts/release/source-revision.mjs', import.meta.url).href)
      return synthetic('revision', {
        readSourceState: () => ({
          sourceFingerprint: 'synthetic',
          sourceRevision: { commit: null, tree: null, clean: false },
        }),
      });
    if (resolved.href === new URL('../../../scripts/release/version.mjs', import.meta.url).href)
      return synthetic('release-version', { releaseVersion });
    if (resolved.href === new URL('../../acceptance/catalog.mjs', import.meta.url).href) {
      const item = {
        id: 'SYNTHETIC.BUILD',
        script: 'verify-type-init.mjs',
        kind: 'legacy-suite',
        assertionIds: ['process-completed'],
      };
      return synthetic('catalog', {
        acceptanceCatalog: [item],
        acceptanceScripts: () => [item.script],
        initialCases: () => [{ ...item, status: 'NOT_TESTED' }],
        manifestSha256: () => 'synthetic',
      });
    }
    return load(resolved);
  };
  const load = async (location) => {
    if (modules.has(location.href)) return modules.get(location.href);
    if (location.protocol !== 'file:') throw new Error('Synthetic source import must be a local file');
    const filePath = url.fileURLToPath(location);
    const permitted = (relative) =>
      relative === file || relative.startsWith('acceptance/') || relative === 'scenario-helpers.mjs';
    const lexical = path.relative(testRoot, filePath).split(path.sep).join('/');
    if (!permitted(lexical) || !lexical.endsWith('.mjs'))
      throw new Error('Synthetic source import is outside the allowed test modules');
    const physical = realpathSync(filePath);
    const relative = path.relative(testRoot, physical).split(path.sep).join('/');
    if (!permitted(relative) || !relative.endsWith('.mjs') || lstatSync(filePath).isSymbolicLink())
      throw new Error('Synthetic source import is outside the allowed test modules');
    let source = readFileSync(physical, 'utf8');
    if (relative === file) source = sourceTransform(source);
    // Await an existing entry promise only so VM failures cannot escape as unhandled rejections.
    if (location.href.endsWith(`/${file}`)) source = source.replace(/\bmain\(\)\.catch\(/u, 'await main().catch(');
    const module = new vm.SourceTextModule(source, {
      context,
      identifier: location.href,
      initializeImportMeta(meta) {
        meta.url = location.href;
      },
    });
    modules.set(location.href, module);
    await module.link(linker);
    return module;
  };
  try {
    await (await load(new URL(`../../${file}`, import.meta.url))).evaluate({ timeout: 3_000 });
  } catch (error) {
    if (error instanceof Exit) state.exitCode = error.code;
    else {
      state.error = error;
      state.exitCode ??= 1;
      state.logs.push(String(error.stack ?? error));
    }
  }
  return state;
}

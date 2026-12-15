#!/usr/bin/env node
/** Design-bound local input/selector leaves, always executed through the installed candidate. */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateCommandCase } from './acceptance/command-parameter-evidence.mjs';
export { evaluateCommandCase } from './acceptance/command-parameter-evidence.mjs';
import {
  bindingSelectorBytes,
  commandParameterCases,
  logoutSelectorContents,
} from './acceptance/command-parameter-cases.mjs';
import { resolveCliBin } from './acceptance/cli-bin.mjs';
import { cleanupWorkspace } from './acceptance/cleanup.mjs';
import { validateSuiteCases, writeSuiteCases } from './acceptance/protocol.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const guard = new URL('./acceptance/deny-network.mjs', import.meta.url).href;
const accountGuard = new URL('./acceptance/account-preload.mjs', import.meta.url).href;
const accountLoader = new URL('./acceptance/account-loader.mjs', import.meta.url).href;
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function requireInstalledCli(env = process.env) {
  if (!Object.hasOwn(env, 'FREELOG_TEST_CLI_BIN'))
    throw new Error('FREELOG_TEST_CLI_BIN is required; workspace fallback is forbidden.');
  const cliBin = resolveCliBin(repoRoot, env);
  const packageRoot = path.resolve(path.dirname(cliBin), '../..');
  if (
    path.resolve(cliBin) !== cliBin ||
    realpathSync(cliBin) !== cliBin ||
    lstatSync(cliBin).isSymbolicLink() ||
    cliBin !== path.join(packageRoot, 'dist/bin/index.js') ||
    path.basename(packageRoot) !== 'cli' ||
    path.basename(path.dirname(packageRoot)) !== '@freelog' ||
    path.basename(path.dirname(path.dirname(packageRoot))) !== 'node_modules'
  ) {
    throw new Error('The parameter producer requires an installed @freelog/cli bin, never workspace dist.');
  }
  const packageFile = path.join(packageRoot, 'package.json');
  if (
    !lstatSync(packageFile).isFile() ||
    lstatSync(packageFile).isSymbolicLink() ||
    realpathSync(packageFile) !== packageFile
  ) {
    throw new Error('The installed package identity is not a regular file.');
  }
  const pkg = JSON.parse(readFileSync(packageFile, 'utf8'));
  if (
    pkg.name !== '@freelog/cli' ||
    typeof pkg.version !== 'string' ||
    !pkg.bin ||
    Object.keys(pkg.bin).length !== 1 ||
    !['dist/bin/index.js', './dist/bin/index.js'].includes(pkg.bin['freelog-cli'])
  ) {
    throw new Error('The installed package executable identity differs.');
  }
  return { cliBin, packageName: pkg.name, version: pkg.version, binSha256: digest(readFileSync(cliBin)) };
}

/** Includes empty directories and exact file bytes, not just known state filenames. */
export function snapshot(root) {
  const entries = [];
  function walk(directory) {
    for (const name of readdirSync(directory).sort()) {
      const file = path.join(directory, name);
      const relative = path.relative(root, file).split(path.sep).join('/');
      const stat = lstatSync(file);
      if (stat.isSymbolicLink()) throw new Error('Unexpected symlink in the isolated parameter workspace.');
      if (stat.isDirectory()) {
        entries.push({ path: relative, kind: 'directory' });
        walk(file);
      } else if (stat.isFile())
        entries.push({ path: relative, kind: 'file', size: stat.size, sha256: digest(readFileSync(file)) });
      else throw new Error('Unexpected special file in the isolated parameter workspace.');
    }
  }
  walk(root);
  return entries;
}

export function validateCommandResults(cases) {
  return validateSuiteCases({ schemaVersion: 1, cases }, 'verify-command-parameters.mjs', commandParameterCases);
}

function childEnvironment(env, controls, logFile) {
  const inherited = Object.fromEntries(
    Object.entries(env).filter(
      ([key, value]) =>
        /^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|LANG|LC_ALL|TZ)$/iu.test(key) && typeof value === 'string',
    ),
  );
  const home = path.join(controls, 'home');
  mkdirSync(home);
  return {
    ...inherited,
    TEMP: realpathSync(tmpdir()),
    TMP: realpathSync(tmpdir()),
    TMPDIR: realpathSync(tmpdir()),
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    XDG_CONFIG_HOME: home,
    NODE_OPTIONS: '',
    FREELOG_ENV: 'dev',
    NO_COLOR: '1',
    FREELOG_TEST_NETWORK_LOG: logFile,
  };
}

/** Synthetic selector bytes need not parse: logout must never read/decrypt them. */
export function prepareLogoutFixture(leaf, work, home) {
  const fixture = leaf.logout.fixture;
  const put = (root, name, bytes) => {
    const file = path.join(root, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  };
  mkdirSync(path.join(work, 'project/nested/deep'), { recursive: true });
  mkdirSync(path.join(home, '.freelog'), { recursive: true });
  for (const [name, bytes] of [
    ['.freelog/1.json', '{"schemaVersion":1,"subject":"resource","resourceId":"synthetic-resource"}\n'],
    ['.freelog/1.version.json', '{"version":"1.0.0","description":"保留工作稿"}\n'],
    ['.freelog/2.json', '{"schemaVersion":1,"subject":"collection","resourceId":"synthetic-collection"}\n'],
    ['.freelog/collection-forms/dev/synthetic-collection.json', '{"description":"保留合集稿"}\n'],
  ])
    put(work, `project/${name}`, bytes);
  put(home, 'keep.txt', 'Keep the entire isolated home unchanged except the selected selector.\n');
  if (!['fallback', 'none'].includes(fixture)) {
    for (const name of ['.freelog/auth', 'project/.freelog/auth', 'other/.freelog/auth'])
      put(work, name, logoutSelectorContents.workspace);
  }
  if (!['none', 'global-missing'].includes(fixture))
    put(home, '.freelog/auth-default.json', logoutSelectorContents.global);
  if (fixture === 'legacy') put(work, 'project/.freelog/auth', logoutSelectorContents.legacy);
  return fixture === 'cwd' ? work : path.join(work, 'project/nested/deep');
}

function executeLeaf(leaf, installed, env) {
  const work = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-command-parameters-')));
  const controls = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-command-controls-')));
  const observed = {
    ...installed,
    cwd: work,
    controls,
    nodeVersion: process.version,
    platform: process.platform,
    argv: [...leaf.action.argv],
    stdin: leaf.action.stdin,
    inputClass: leaf.inputClass,
    startedAt: new Date().toISOString(),
  };
  try {
    mkdirSync(path.join(work, '.freelog'));
    mkdirSync(path.join(work, 'keep-empty'));
    writeFileSync(path.join(work, 'artifact.txt'), 'Local parameter rejection artifact.\n');
    writeFileSync(
      path.join(work, '.freelog/1.json'),
      `${JSON.stringify({ schemaVersion: 1, subject: 'resource', typeCode: 'RT006003', filePath: 'artifact.txt' }, null, 2)}\n`,
    );
    // Credential lookup walks every ancestor independently of HOME. This non-secret invalid
    // selector makes an accidental auth-first regression stop before any system keyring read.
    if (!leaf.logout && !leaf.authBinding)
      writeFileSync(path.join(work, '.freelog/auth'), 'LOCAL_PARAMETER_AUTH_MUST_NOT_BE_READ\n');
    const logFile = path.join(controls, 'network.jsonl');
    writeFileSync(logFile, '', { flag: 'wx' });
    const childEnv = childEnvironment(env, controls, logFile);
    if (leaf.parser) {
      observed.workRoot = work;
      observed.home = childEnv.HOME;
      writeFileSync(path.join(observed.home, 'keep.txt'), 'Preserve the parser fixture home.\n', { flag: 'wx' });
      observed.homeBefore = snapshot(observed.home);
    }
    let nodeFlags = ['--import', guard];
    if (leaf.logout || leaf.authBinding) {
      observed.workRoot = work;
      observed.home = childEnv.HOME;
      if (leaf.logout) observed.cwd = prepareLogoutFixture(leaf, work, observed.home);
      else {
        mkdirSync(path.join(observed.home, '.freelog'), { recursive: true });
        writeFileSync(path.join(observed.home, 'keep.txt'), 'Preserve isolated home.\n');
        writeFileSync(
          path.join(observed.home, '.freelog/auth-default.json'),
          bindingSelectorBytes(leaf.authBinding.scope === 'home' ? leaf.authBinding.key : 'v1/dev/8', 8),
        );
        if (leaf.authBinding.scope === 'work')
          writeFileSync(path.join(work, '.freelog/auth'), bindingSelectorBytes(leaf.authBinding.key));
        writeFileSync(path.join(work, '.freelog/1.version.json'), '{"keep":"resource draft"}\n');
        writeFileSync(path.join(work, '.freelog/2.json'), '{"subject":"collection","keep":"identity"}\n');
      }
      observed.homeBefore = snapshot(observed.home);
      const trace = path.join(controls, 'logout.jsonl');
      writeFileSync(trace, '', { flag: 'wx' });
      childEnv.FREELOG_TEST_ACCOUNT_TRACE = trace;
      childEnv.FREELOG_TEST_ACCOUNT_WORK = work;
      childEnv.FREELOG_TEST_ACCOUNT_MODE = leaf.authBinding ? 'selector' : 'logout';
      nodeFlags = ['--no-warnings', '--experimental-loader', accountLoader, '--import', accountGuard];
    }
    observed.before = snapshot(work);
    observed.result = spawnSync(process.execPath, [...nodeFlags, installed.cliBin, ...leaf.action.argv], {
      cwd: observed.cwd,
      env: childEnv,
      input: leaf.action.stdin,
      encoding: 'utf8',
      timeout: 30_000,
      maxBuffer: 1_000_000,
    });
    // Keep the raw child streams and guard bytes, including unexpected outcomes.
    observed.result = {
      status: observed.result.status,
      signal: observed.result.signal,
      error: observed.result.error ?? null,
      stdout: observed.result.stdout ?? '',
      stderr: observed.result.stderr ?? '',
    };
    observed.after = snapshot(work);
    if (leaf.logout || leaf.authBinding || leaf.parser) {
      observed.homeAfter = snapshot(observed.home);
      if (leaf.logout) observed.logoutLog = readFileSync(childEnv.FREELOG_TEST_ACCOUNT_TRACE, 'utf8');
      else if (leaf.authBinding) observed.accountLog = readFileSync(childEnv.FREELOG_TEST_ACCOUNT_TRACE, 'utf8');
    }
    observed.networkLog = readFileSync(logFile, 'utf8');
    observed.finishedAt = new Date().toISOString();
    return { result: evaluateCommandCase(leaf, observed), work, controls };
  } catch (error) {
    observed.finishedAt = new Date().toISOString();
    return {
      result: {
        id: leaf.id,
        status: 'FAIL',
        assertions: [],
        reason: `Local parameter apparatus failed: ${error.message}`,
        observations: observed,
      },
      work,
      controls,
    };
  }
}

export function runCommandParameterCases({ env = process.env, output = env.FREELOG_TEST_SUITE_REPORT } = {}) {
  let installed;
  let setupError;
  try {
    if (typeof output !== 'string' || !path.isAbsolute(output))
      throw new Error('An absolute FREELOG_TEST_SUITE_REPORT is required for raw case evidence.');
    if (!/^[A-Za-z0-9-]{1,80}$/u.test(env.FREELOG_TEST_RUN_ID ?? ''))
      throw new Error('FREELOG_TEST_RUN_ID is required for run-bound case evidence.');
    if (env.FREELOG_TEST_RUN_ID !== process.env.FREELOG_TEST_RUN_ID)
      throw new Error('The run ID must match the actual evidence writer process.');
    installed = requireInstalledCli(env);
  } catch (error) {
    setupError = error.message;
  }
  const runs = setupError
    ? commandParameterCases.map((leaf) => ({
        result: {
          id: leaf.id,
          status: 'BLOCKED',
          assertions: [],
          reason: setupError,
          observations: { setupError, executed: false },
        },
      }))
    : commandParameterCases.map((leaf) => executeLeaf(leaf, installed, env));
  const cases = validateCommandResults(runs.map((run) => run.result));
  // Persist evidence before deleting any proven successful workspace. Incomplete/failed runs
  // remain available; a report-write failure cannot silently discard the only observations.
  if (typeof output === 'string' && path.isAbsolute(output)) writeSuiteCases(cases, output);
  for (const run of runs) {
    if (!run.work) continue;
    if (run.result.status !== 'PASS') {
      console.log(`RETAIN local parameter workspace: ${run.work}; controls: ${run.controls}`);
      continue;
    }
    try {
      cleanupWorkspace(run.work, { success: true, prefixes: ['freelog-command-parameters-'] });
      cleanupWorkspace(run.controls, { success: true, prefixes: ['freelog-command-controls-'] });
    } catch (error) {
      run.result.status = 'FAIL';
      run.result.reason = `Successful assertions could not complete owned-workspace cleanup: ${error.message}`;
      if (typeof output === 'string' && path.isAbsolute(output)) writeSuiteCases(cases, output);
    }
  }
  return {
    cases,
    exitCode: cases.some((item) => item.status === 'FAIL') ? 1 : cases.some((item) => item.status !== 'PASS') ? 3 : 0,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2).filter((arg) => arg !== '--skip-build');
    if (args.length && (args.length !== 2 || args[0] !== '--env' || args[1] !== 'dev'))
      throw new Error('Local parameter acceptance permits only --env dev and no workspace build.');
    const result = runCommandParameterCases();
    console.log(
      JSON.stringify({
        producer: 'verify-command-parameters.mjs',
        counts: Object.fromEntries(
          ['PASS', 'FAIL', 'BLOCKED'].map((status) => [
            status,
            result.cases.filter((item) => item.status === status).length,
          ]),
        ),
      }),
    );
    process.exitCode = result.exitCode;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

/** Small shared apparatus for the storage/exhibit slices; no work on import. */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCandidate } from '../../scripts/release/core.mjs';
import { requireInstalledCli } from '../verify-command-parameters.mjs';
import { consoleSdkRead, createConsoleRoundtripBudget } from '../verify-console-roundtrip.mjs';
import { expectedCliError, expectedCliExit } from './cli-failure-expectations.mjs';
import { redactEvidence } from './evidence-redaction.mjs';
import { readPrivateJson } from './read-private-json.mjs';

export const lifecycleRepo = fileURLToPath(new URL('../..', import.meta.url));
export const digest = (value, algorithm = 'sha256') => createHash(algorithm).update(value).digest('hex');
export class LifecycleStop extends Error {
  constructor(message, status = 'FAIL') {
    super(message);
    this.status = status;
  }
}
export function requireFact(condition, message, status) {
  if (!condition) throw new LifecycleStop(message, status);
}
export const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new LifecycleStop('Owned JSON observation unavailable; parser excerpts withheld.');
  }
};
export const inside = (root, file) => {
  const relative = path.relative(root, file);
  return relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};
export function assertLifecycleRead(request) {
  requireFact((request.method ?? 'get').toUpperCase() === 'GET', 'Lifecycle SDK is read-only.');
  return request;
}
function projectSdkData(value) {
  if (Array.isArray(value)) return value.map(projectSdkData);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .filter(
          ([key]) =>
            ![
              'compileResult',
              'policyInfoResult',
              'resolveResourceContracts',
              'policyInfo',
              'token',
              'password',
              'cookie',
              'authorization',
            ].includes(key),
        )
        .map(([key, item]) => [key, projectSdkData(item)]),
    );
  return value;
}
export function lifecycleEnvironment(parent, home) {
  const result = Object.fromEntries(
    Object.entries(parent).filter(
      ([key, value]) =>
        /^(PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|TEMP|TMP|LANG|LC_ALL|TZ)$/iu.test(key) &&
        typeof value === 'string',
    ),
  );
  return {
    ...result,
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    NODE_OPTIONS: '',
    NO_COLOR: '1',
    FREELOG_ENV: 'dev',
  };
}
/** Fail before secrets/SDK access; reusing an existing output is never a resume/replay. */
export function lifecyclePreflight(name, env, args) {
  const flags = new Set();
  let validArgs = true;
  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    if (flags.has(flag) || !['--env', '--skip-build'].includes(flag)) {
      validArgs = false;
      break;
    }
    flags.add(flag);
    if (flag === '--env' && args[++index] !== 'dev') {
      validArgs = false;
      break;
    }
  }
  requireFact(validArgs, 'Only --env dev and --skip-build are supported.', 'BLOCKED');
  requireFact(
    /^[A-Za-z0-9-]{1,80}$/u.test(env.FREELOG_TEST_RUN_ID ?? ''),
    'A same-run orchestrator ID is required.',
    'BLOCKED',
  );
  const output = env.FREELOG_TEST_SUITE_REPORT;
  requireFact(
    output && path.isAbsolute(output) && !existsSync(output) && !existsSync(`${output}.progress.json`),
    'Fresh absolute suite output required; unknown writes are not replayed.',
    'BLOCKED',
  );
  let installed, candidate, candidateFile;
  try {
    installed = requireInstalledCli(env);
    candidateFile = path.resolve(path.dirname(installed.cliBin), '../../../../../../candidate.json');
    ({ candidate } = readCandidate(candidateFile, { repoRoot: lifecycleRepo }));
  } catch {
    throw new LifecycleStop('Pinned installed candidate is missing or changed; credentials were not read.', 'BLOCKED');
  }
  requireFact(
    ['development', 'release'].includes(candidate.purpose) && candidate.cliBin === installed.cliBin,
    'A verified pinned candidate is required.',
    'BLOCKED',
  );
  const evidenceDir = path.dirname(output);
  requireFact(
    lstatSync(evidenceDir).isDirectory() &&
      !lstatSync(evidenceDir).isSymbolicLink() &&
      realpathSync(evidenceDir) === evidenceDir,
    'Ordinary run evidence directory required.',
    'BLOCKED',
  );
  const budget = createConsoleRoundtripBudget();
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), `freelog-${name}-lifecycle-`)));
  const home = path.join(root, 'home');
  mkdirSync(home);
  const observations = {
    schemaVersion: 1,
    ...installed,
    runId: env.FREELOG_TEST_RUN_ID,
    evidenceDir,
    tarballSha512: candidate.tarballSha512,
    sourceFingerprint: candidate.sourceFingerprint,
    startedAt: budget.startedAt,
    deadlineAt: budget.deadlineAt,
    root,
    home,
    actions: [],
    facts: {},
    reads: [],
  };
  return { output, budget, observations, candidate, candidateFile, env: lifecycleEnvironment(env, home) };
}
/** Retain a failed read's bounded diagnostic without serializing HTTP errors or credential-bearing configuration. */
export function installLifecycleReader(context, sdk, secrets = []) {
  const o = context.observations;
  let activeRead;
  sdk.FUtil.Axios.interceptors.request.use((request) => {
    assertLifecycleRead(request);
    requireFact(activeRead && /^\/v2\/[^?#\s]+$/u.test(request.url ?? ''), 'Unscoped SDK read.');
    activeRead.request = { method: 'GET', url: request.url, params: projectSdkData(request.params ?? {}) };
    return request;
  });
  const envelope = (response) => ({
    ret: Number.isFinite(response?.ret) ? response.ret : null,
    errCode: Number.isFinite(response?.errCode) ? response.errCode : null,
    ...(typeof response?.msg === 'string' ? { msg: redactEvidence(response.msg, secrets).slice(0, 240) } : {}),
  });
  context.read = async (label, run) => {
    requireFact(
      !o.reads.some((item) => item.label === label) && o.reads.length < 140,
      'SDK read label/call budget exhausted.',
    );
    const item = { label, startedAt: new Date().toISOString(), state: 'SENDING' };
    o.reads.push(item);
    context.persist();
    activeRead = item;
    let stage = 'request';
    try {
      const response = await consoleSdkRead(context.budget, sdk, run);
      stage = 'envelope';
      item.envelope = envelope(response);
      item.dataShape = {
        kind: response?.data === null ? 'null' : Array.isArray(response?.data) ? 'array' : typeof response?.data,
      };
      requireFact(
        response?.ret === 0 && response.errCode === 0 && Object.hasOwn(response, 'data'),
        'SDK did not return a trusted success envelope.',
      );
      stage = 'projection';
      item.data =
        label === 'primary-owner'
          ? { userId: response.data.userId, username: response.data.username }
          : projectSdkData(response.data);
      item.state = 'COMPLETED';
      item.finishedAt = new Date().toISOString();
      context.persist();
      return item.data;
    } catch (error) {
      const httpStatus =
        Number.isInteger(error?.response?.status) && error.response.status >= 100 && error.response.status <= 599
          ? error.response.status
          : null;
      if (!item.envelope && error?.response?.data && typeof error.response.data === 'object')
        item.envelope = envelope(error.response.data);
      item.failure = {
        kind: httpStatus
          ? 'http'
          : stage === 'envelope'
            ? 'api-envelope'
            : stage === 'projection'
              ? 'data-projection'
              : 'transport-or-apparatus',
        stage,
        httpStatus,
        errorClass: ['Error', 'AxiosError', 'TypeError', 'AbortError', 'LifecycleStop'].includes(error?.name)
          ? error.name
          : null,
        code: [
          'ERR_BAD_REQUEST',
          'ERR_BAD_RESPONSE',
          'ECONNABORTED',
          'ECONNREFUSED',
          'ECONNRESET',
          'ETIMEDOUT',
          'ENOTFOUND',
          'ERR_CANCELED',
        ].includes(error?.code)
          ? error.code
          : null,
      };
      item.state = 'FAILED';
      item.finishedAt = new Date().toISOString();
      context.persist();
      throw new LifecycleStop(`Independent SDK read failed at ${label}; underlying exception withheld.`);
    } finally {
      activeRead = undefined;
    }
  };
}
/** Credential state stays in the isolated HOME; SDK requests after login are GET-only. */
export async function openLifecycle(name, env = process.env, args = process.argv.slice(2), beforeLogin = () => {}) {
  const context = lifecyclePreflight(name, env, args),
    o = context.observations;
  beforeLogin(context);
  let primary;
  try {
    primary = readPrivateJson(path.join(lifecycleRepo, 'test/.freelog-test-credentials.local.json')).primary;
  } catch {
    throw new LifecycleStop('Private primary credential unavailable; contents withheld.', 'BLOCKED');
  }
  requireFact(
    primary?.loginName?.startsWith('freelog') && typeof primary.password === 'string' && primary.password,
    'Authorized primary credential unavailable.',
    'BLOCKED',
  );
  const secrets = [primary.password],
    persist = () => writeFileSync(`${context.output}.progress.json`, `${JSON.stringify(o, null, 2)}\n`);
  context.persist = persist;
  context.work = (name) => {
    requireFact(/^[a-z0-9-]+$/u.test(name), 'Invalid owned workspace name.');
    const work = path.join(o.root, name);
    mkdirSync(work, { recursive: true });
    return work;
  };
  context.cli = (label, argv, cwd, { errorCode, format = 'json', login = false } = {}) => {
    requireFact(!o.actions.some((a) => a.label === label), 'A command label cannot be retried.');
    requireFact(
      inside(o.root, cwd) &&
        realpathSync(cwd) === cwd &&
        lstatSync(cwd).isDirectory() &&
        !lstatSync(cwd).isSymbolicLink() &&
        !argv.includes('--env') &&
        !argv.includes('--cwd') &&
        !argv.includes('--password') &&
        !argv.includes('--confirm-create') &&
        !(argv[0] === 'node' && argv[1] === 'create' && !errorCode),
      'Unsafe lifecycle command.',
    );
    requireFact(o.actions.length < 320, 'Lifecycle CLI call budget exhausted.', 'BLOCKED');
    const action = {
      label,
      argv: [...argv, '--env', 'dev', '--json', '--cwd', cwd],
      cwd,
      startedAt: new Date().toISOString(),
      state: 'SENDING',
      expectedError: errorCode ?? null,
      format,
    };
    o.actions.push(action);
    persist();
    let result;
    try {
      result = spawnSync(process.execPath, [o.cliBin, ...action.argv], {
        cwd,
        env: context.env,
        input: login ? `${primary.password}\n` : '',
        encoding: 'utf8',
        timeout: context.budget.timeout(120000),
        maxBuffer: 4_000_000,
      });
    } catch {
      result = { status: null, signal: null, error: { code: 'SPAWN_FAILED' } };
    }
    action.result = {
      status: result.status ?? null,
      signal: result.signal ?? null,
      error: result.error ? 'CHILD_PROCESS_FAILED' : null,
      timedOut: result.error?.code === 'ETIMEDOUT',
      stdout: redactEvidence(result.stdout, secrets),
      stderr: redactEvidence(result.stderr, secrets),
    };
    action.finishedAt = new Date().toISOString();
    action.state = 'COMPLETED';
    persist();
    requireFact(
      result.status === (errorCode ? expectedCliExit(errorCode) : 0) && !result.signal && !result.error,
      `Installed CLI failed at ${label}; evidence retained, no successor write.`,
    );
    let value;
    try {
      value = JSON.parse(action.result.stdout);
    } catch {
      if (format !== 'text') throw new LifecycleStop(`Expected JSON at ${label}.`);
    }
    if (errorCode) {
      const expected = expectedCliError(errorCode, '');
      requireFact(
        value &&
          Object.keys(value).sort().join(',') === 'category,code,message,outcome' &&
          value.code === errorCode &&
          value.category === expected.category &&
          value.outcome === expected.outcome &&
          typeof value.message === 'string' &&
          value.message.length > 0,
        `Expected error differs at ${label}.`,
      );
    }
    return value ?? action.result.stdout;
  };
  context.login = (cwd, label) =>
    context.cli(label, ['login', '--login-name', primary.loginName, '--password-stdin', '--yes'], cwd, {
      login: true,
      format: 'text',
    });
  persist();
  const helpers = await import('../scenario-helpers.mjs');
  const sdk = await import('../../packages/tools-lib/dist/node.mjs');
  await context.budget.call(() => helpers.loginForApi(primary));
  context.sdk = sdk.FServiceAPI;
  installLifecycleReader(context, sdk, secrets);
  const owner = await context.read('primary-owner', () => context.sdk.User.currentUserInfo({}));
  requireFact(
    Number.isSafeInteger(owner.userId) && owner.username === primary.loginName,
    'Independent primary identity mismatch.',
    'BLOCKED',
  );
  o.owner = { userId: owner.userId, username: owner.username };
  persist();
  return context;
}
export function lifecycleFailure(cases, error, observations) {
  return cases.map(({ id }) => ({
    id,
    status: error instanceof LifecycleStop ? error.status : 'FAIL',
    assertions: [],
    reason:
      error instanceof LifecycleStop ? error.message : 'Lifecycle apparatus failed; unknown diagnostics withheld.',
    ...(observations ? { observations } : {}),
  }));
}

/** Design-derived local command leaves. This slice does not satisfy the parent command matrix. */
import { expectedCliError, expectedCliExit, expectedParserError } from './cli-failure-expectations.mjs';
import { commandCompletenessCases } from './command-parameter-completeness.mjs';

const design = 'packages/cli/engineering/产品设计';
export const logoutSelectorContents = Object.freeze({
  workspace: 'SYNTHETIC_SELECTOR_MUST_NOT_BE_READ\n',
  global: 'SYNTHETIC_GLOBAL_MUST_NOT_BE_READ\n',
  legacy: '{"token":"synthetic-legacy-only","iv":"synthetic-iv"}\n',
});
/** Fixed non-secret selectors, including an independent global account as a fallback trap. */
export function bindingSelectorBytes(key, userId = 7) {
  return `${JSON.stringify(
    {
      schemaVersion: 1,
      credentialKey: key,
      env: 'dev',
      userId,
      username: 'synthetic-binding-user',
      createdAt: '2026-10-24T00:00:00.000Z',
    },
    null,
    2,
  )}\n`;
}
const commonAssertions = Object.freeze([
  'command-input',
  'normal-rejection',
  'exact-error-json',
  'stderr-empty',
  'local-unchanged',
  'network-unused',
]);
const prerequisites = Object.freeze([
  'Execute the fixed installed FREELOG_TEST_CLI_BIN with ordinary non-TTY stdin; never build or use workspace dist.',
  'Create a new owned temporary project with one valid unbound resource identity, an existing artifact and a sentinel empty directory.',
  'No credentials, pending operation or transaction exists. A deliberately invalid non-secret .freelog/auth sentinel blocks ancestor/global credential inheritance; each command must reject before reading it. Use an isolated HOME/USERPROFILE.',
  'Load the deny-network preload before the installed CLI; require its ready/finished record and zero attempts.',
]);
const forbidden = Object.freeze([
  'remote request or socket attempt',
  'credential lookup or mutation',
  'persistent local file or directory changes',
]);

const leaves = [
  ...[
    ['KEY_ENV_MISMATCH', 'work', 'v1/test/7'],
    ['KEY_USER_MISMATCH', 'work', 'v1/dev/8'],
    ['KEY_FORMAT_INVALID', 'work', 'legacy-key'],
    ['GLOBAL_KEY_MISMATCH', 'home', 'v1/test/8'],
  ].map(([suffix, scope, key]) => ({
    id: `COMMAND.PARAMETER.AUTH_${suffix}`,
    title: `Reject inconsistent credential selector: ${suffix}`,
    inputClass: `valid selector fields but inconsistent key; ${suffix}`,
    authBinding: Object.freeze({ scope, key }),
    args: ['type', 'list', '--env', 'dev', '--yes', '--json'],
    designs: [{ path: `${design}/ARCHITECTURE/01-账号.md`, section: '2.2 非秘密选择器：决定本次用谁' }],
    error: { code: 'AUTH_INVALID', message: '凭据选择器损坏：{selector}' },
    mapping: { path: 'packages/cli/src/local/auth.ts', symbol: 'parseSelector' },
  })),
  ...[
    ['NEAREST', 'nearest', [], 'work', 'project/.freelog/auth'],
    ['GLOBAL', 'global', ['--global'], 'home', '.freelog/auth-default.json'],
    ['FALLBACK', 'fallback', [], 'home', '.freelog/auth-default.json'],
    ['NONE', 'none', [], null, null],
    ['GLOBAL_MISSING', 'global-missing', ['--global'], null, null],
    ['LEGACY', 'legacy', [], 'work', 'project/.freelog/auth'],
    ['CWD', 'cwd', ['--cwd', 'project/nested/deep'], 'work', 'project/.freelog/auth'],
  ].map(([suffix, fixture, flags, root, removed]) => ({
    id: `COMMAND.PARAMETER.LOGOUT_${suffix}`,
    title: `Logout selector boundary: ${fixture}`,
    inputClass: `non-TTY logout; ${fixture}`,
    logout: Object.freeze({ fixture, root, removed }),
    args: ['logout', ...flags, '--env', 'dev', '--json'],
    designs: [{ path: `${design}/ARCHITECTURE/01-账号.md`, section: '1. 用户可见命令 / 2.2 非秘密选择器 / 5. 禁止' }],
    error: removed
      ? undefined
      : { code: 'LOGOUT_NOTHING', message: fixture === 'global-missing' ? '没有可删除的全局凭据' : '没有可删除的凭据' },
    mapping: { path: 'packages/cli/src/commands/account/logout.ts', symbol: 'createLogoutCommand' },
  })),
  ...[
    ['YES_FIELDS_REQUIRED', ['--yes'], 'LOGIN_YES_FLAGS', '--yes 登录必须同时提供 --login-name 与 --password-stdin'],
    [
      'YES_NAME_REQUIRED',
      ['--password-stdin', '--yes'],
      'LOGIN_YES_FLAGS',
      '--yes 登录必须同时提供 --login-name 与 --password-stdin',
    ],
    [
      'YES_STDIN_REQUIRED',
      ['--login-name', 'synthetic-user', '--yes'],
      'LOGIN_YES_FLAGS',
      '--yes 登录必须同时提供 --login-name 与 --password-stdin',
    ],
    ['NON_TTY_FIELDS_REQUIRED', [], 'LOGIN_NON_TTY_FLAGS', '非交互登录请使用 --login-name --password-stdin --yes'],
    [
      'NON_TTY_NAME_REQUIRED',
      ['--password-stdin'],
      'LOGIN_NON_TTY_FLAGS',
      '非交互登录请使用 --login-name --password-stdin --yes',
    ],
    [
      'NON_TTY_STDIN_REQUIRED',
      ['--login-name', 'synthetic-user'],
      'LOGIN_NON_TTY_FLAGS',
      '非交互登录请使用 --login-name --password-stdin --yes',
    ],
  ].map(([suffix, flags, code, message]) => ({
    id: `COMMAND.PARAMETER.LOGIN_${suffix}`,
    title: `Incomplete non-TTY login: ${suffix}`,
    inputClass: `ordinary non-TTY stdin; ${suffix}`,
    args: ['login', ...flags, '--env', 'dev', '--json'],
    designs: [{ path: `${design}/ARCHITECTURE/01-账号.md`, section: '1. 用户可见命令' }],
    error: { code, message },
    mapping: { path: 'packages/cli/src/commands/account/login.ts', symbol: 'createLoginCommand' },
  })),
  {
    id: 'COMMAND.PARAMETER.ENV_STAGING_REJECTED',
    title: 'Unknown staging environment fails before any request or local mutation',
    inputClass: 'unknown environment token: staging',
    args: ['status', '--env', 'staging', '--yes', '--json'],
    designs: [{ path: `${design}/ARCHITECTURE/07-环境.md`, section: '1. 三个环境' }],
    error: { code: 'ENV_INVALID', message: '环境只能是 prod、test 或 dev' },
    mapping: { path: 'packages/cli/src/domain/env.ts', symbol: 'normalizeEnvToken' },
  },
  {
    id: 'COMMAND.PARAMETER.ENV_LOCAL_REJECTED',
    title: 'Unknown local environment fails before any request or local mutation',
    inputClass: 'unknown environment token: local',
    args: ['status', '--env', 'local', '--yes', '--json'],
    designs: [{ path: `${design}/ARCHITECTURE/07-环境.md`, section: '1. 三个环境' }],
    error: { code: 'ENV_INVALID', message: '环境只能是 prod、test 或 dev' },
    mapping: { path: 'packages/cli/src/domain/env.ts', symbol: 'normalizeEnvToken' },
  },
  {
    id: 'COMMAND.PARAMETER.SHOW_LOCAL_VERSION_CONFLICT',
    title: 'Local draft view cannot be combined with a published version number',
    inputClass: 'mutually exclusive local/published view flags',
    args: ['version', 'show', '--local', '--version', '1.0.0', '--env', 'dev', '--yes', '--json'],
    designs: [
      { path: `${design}/COMMANDS.md`, section: '3.1 看（不写盘）' },
      { path: `${design}/PHASE/单资源/管理/01-版本信息.md`, section: '版本信息' },
    ],
    error: { code: 'SHOW_LOCAL_CONFLICT', message: '--local 不能与 --version 一起用' },
    mapping: { path: 'packages/cli/src/commands/version/show.ts', symbol: 'createVersionShowCommand' },
  },
  {
    id: 'COMMAND.PARAMETER.POLICY_DIRECTION_CONFLICT',
    title: 'Policy direction must not request on and off together',
    inputClass: 'two mutually exclusive policy directions',
    args: ['policy', 'set', '--id', 'test', '--on', '--off', '--env', 'dev', '--yes', '--json'],
    designs: [{ path: `${design}/COMMANDS.md`, section: '4. listing · 策略 · 上下架' }],
    error: { code: 'POLICY_SET_DIRECTION', message: '必须且只能提供 --on 或 --off' },
    mapping: { path: 'packages/cli/src/commands/policy/set.ts', symbol: 'createPolicySetCommand' },
  },
  {
    id: 'COMMAND.PARAMETER.POLICY_DIRECTION_REQUIRED',
    title: 'Policy direction must be explicit even with yes',
    inputClass: 'missing policy direction with explicit id and yes',
    args: ['policy', 'set', '--id', 'test', '--env', 'dev', '--yes', '--json'],
    designs: [{ path: `${design}/COMMANDS.md`, section: '4. listing · 策略 · 上下架' }],
    error: { code: 'POLICY_SET_DIRECTION', message: '必须且只能提供 --on 或 --off' },
    mapping: { path: 'packages/cli/src/commands/policy/set.ts', symbol: 'createPolicySetCommand' },
  },
  ...[
    ['LEGACY_FILE_FLAG', ['status', '--file', '1.json', '--env', 'dev', '--json'], 'commander.unknownOption'],
    ['LEGACY_SESSION_FLAG', ['status', '--session', 'old', '--env', 'dev', '--json'], 'commander.unknownOption'],
    ['UPDATE_STATUS_FLAG', ['update', '--status', '1', '--env', 'dev', '--json'], 'commander.unknownOption'],
    ['UPDATE_PREPARE_FLAG', ['update-version', '--prepare', '--env', 'dev', '--json'], 'commander.unknownOption'],
    ['ENV_VALUE_MISSING', ['status', '--env'], 'commander.optionMissingArgument'],
    ['CWD_VALUE_MISSING', ['status', '--cwd'], 'commander.optionMissingArgument'],
    ['RESOURCE_VALUE_MISSING', ['status', '--resource'], 'commander.optionMissingArgument'],
    ['BIND_TARGET_MISSING', ['bind', '--env', 'dev', '--json'], 'commander.missingArgument'],
    ['TEMPLATE_ID_MISSING', ['policy', 'template', 'info', '--env', 'dev', '--json'], 'commander.missingArgument'],
  ].map(([suffix, args, code]) => ({
    id: `COMMAND.PARAMETER.PARSER_${suffix}`,
    title: `Parser rejects fixed input: ${suffix}`,
    inputClass: `non-TTY Commander parser; ${suffix}`,
    args,
    parser: Object.freeze({ code, stderr: args.includes('--json') ? '' : `${expectedParserError(code).message}\n` }),
    designs: [
      {
        path: `${design}/COMMANDS.md`,
        section: '1. 账号 · 工程 / 2. 建壳 / 3. 版本 / 4. listing · 策略 · 上下架 / 6. 禁止',
      },
    ],
    mapping: { path: 'packages/cli/src/bin/program.ts', symbol: 'runCli / CommanderError' },
  })),
  ...commandCompletenessCases
    .filter((spec) => !spec.existingCaseId)
    .map((spec) => ({
      id: spec.id,
      title: `Parser requires ${spec.missing.name}: ${spec.command}`,
      inputClass: `non-TTY Commander ${spec.missing.kind} omission; ${spec.command}; ${spec.missing.name}`,
      args: [...spec.action.argv],
      parser: Object.freeze({ code: spec.expected.commanderCode, stderr: spec.expected.stderr }),
      designs: spec.designRefs,
      mapping: { path: 'packages/cli/src/bin/program.ts', symbol: 'createProgram / CommanderError' },
    })),
];

export const commandParameterCases = Object.freeze(
  leaves.map(({ error, mapping, args, designs, ...leaf }) =>
    Object.freeze({
      ...leaf,
      parentRule: 'COMMAND.PARAMETER_CONTRACT',
      kind: 'product-case',
      required: true,
      script: 'verify-command-parameters.mjs',
      layer: 'installed-package/local-no-network',
      assertionIds: leaf.parser
        ? Object.freeze([
            'command-input',
            'normal-rejection',
            'exact-parser-stdout',
            'exact-parser-stderr',
            'local-unchanged',
            'home-unchanged',
            'network-unused',
          ])
        : leaf.authBinding
          ? Object.freeze([...commonAssertions, 'home-unchanged', 'binding-fixture', 'account-guard'])
          : leaf.logout
            ? Object.freeze([
                'command-input',
                'normal-exit',
                'exact-output',
                'stderr-empty',
                'workspace-state',
                'home-state',
                'network-unused',
                'logout-guard',
              ])
            : commonAssertions,
      preconditions: leaf.authBinding
        ? Object.freeze([
            'Use fixed synthetic selector bytes with schema-valid env/userId but the inconsistent key; preserve full project/home snapshots.',
            'Replace native credentials before CLI loading, allow only the two owned string-path readFileSync selector paths, deny every credential operation and every unlink.',
            'Require exactly one selected selector read, zero fallback/credential/network attempts and no local changes.',
          ])
        : leaf.logout
          ? Object.freeze([
              'Execute the installed bin in an owned temporary workspace and HOME with the fixed logout fixture; ordinary non-TTY stdin.',
              'Replace native keyring before CLI loading; guard its current string-path readFileSync/unlinkSync calls and retain events. Not a general filesystem sandbox.',
              'Keep resource and collection identities/drafts, ancestor and sibling selectors as applicable. No real credentials or platform requests.',
            ])
          : prerequisites,
      forbiddenSideEffects: leaf.logout
        ? Object.freeze([
            'network access',
            'native credential operations',
            'selector-content reads',
            'any change other than the exact selected selector removal',
          ])
        : forbidden,
      action: Object.freeze({ argv: Object.freeze(args), stdin: '' }),
      designRefs: Object.freeze(
        [
          ...designs,
          {
            path: `${design}/ARCHITECTURE/08-多资源本地状态、选择与产物路径.md`,
            section: '3. 命令路由与选择规则 / 5. 实现与验证边界',
          },
        ].map(Object.freeze),
      ),
      // Channels and precise failures follow ARCHITECTURE/14; business success DTOs remain unchanged.
      technicalMapping: Object.freeze({
        ...mapping,
        errorOutlet: leaf.parser
          ? 'packages/cli/src/bin/program.ts#runCli'
          : 'packages/cli/src/core/errors.ts#formatCliError',
      }),
      expected: Object.freeze({
        exitCode: leaf.logout?.removed ? 0 : leaf.parser ? 2 : expectedCliExit(error?.code),
        ...(error ? { errorJson: Object.freeze(expectedCliError(error.code, error.message)) } : {}),
        ...(leaf.parser
          ? {
              stdout: args.includes('--json') ? `${JSON.stringify(expectedParserError(leaf.parser.code))}\n` : '',
            }
          : {}),
        stderr: leaf.parser?.stderr ?? '',
        networkAttempts: 0,
        localChanges: Object.freeze(
          leaf.logout?.removed
            ? [Object.freeze({ operation: 'unlink', root: leaf.logout.root, path: leaf.logout.removed })]
            : [],
        ),
      }),
    }),
  ),
);

/** Follow-up inputs only; none is silently included in or satisfied by these rejection leaves. */
export const deferredCommandParameterClasses = Object.freeze([
  Object.freeze({
    inputClass: 'update-version target/version/bump conflicts and missing/invalid target',
    reason:
      'Current command reaches requireAuth and Resource.info before resolveNextVersion; needs isolated real-dev evidence or a separately authorized ordering fix.',
  }),
  Object.freeze({
    inputClass: 'remaining unsupported flags, explicit empty values, valid values and semantic parameter conflicts',
    reason:
      'All fixed registered value/positional omissions have parser leaves; this does not define flag applicability or prove the complete business parameter matrix.',
  }),
  Object.freeze({
    inputClass: 'valid flags, environment aliases/precedence and resource-selection equivalence classes',
    reason:
      'Require their own design-derived local/remote preconditions and producers; no accepted-input or full matrix claim is made here.',
  }),
]);

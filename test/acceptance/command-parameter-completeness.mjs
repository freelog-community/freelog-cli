/** Frozen parser inputs only; registration of a shared flag does not approve its business meaning. */
import { readFileSync } from 'node:fs';
import { expectedParserError } from './cli-failure-expectations.mjs';
const row = (command, valueOptions = [], requiredArgs = [], requiredOptions = []) =>
  Object.freeze({
    command,
    path: Object.freeze(command.split(' ')),
    valueOptions: Object.freeze(valueOptions),
    requiredArgs: Object.freeze(requiredArgs),
    requiredOptions: Object.freeze(requiredOptions),
  });

export const commandCompletenessSurface = Object.freeze([
  row('login', ['--login-name <name>', '--method <method>'], [], []),
  row('logout', [], [], []),
  row(
    'init',
    ['--type <leaf-code>', '--storage-object <id>', '--artifact <path>', '--resource-type <leaf-code>'],
    [],
    [],
  ),
  row('init theme', ['--template <id>'], [], []),
  row('init widget', ['--template <id>'], [], []),
  row('template list', [], [], []),
  row('type list', [], [], []),
  row('type search', [], [], []),
  row('type pick', ['--type <code>'], [], []),
  row('type info', [], [], []),
  row('resource show', [], [], []),
  row('resource list', [], [], []),
  row('resource sync', [], [], []),
  row('resource recover', [], [], []),
  row('bind', ['--storage-object <id>', '--artifact <path>'], ['target'], []),
  row('status', [], [], []),
  row(
    'create',
    ['--title <title>', '--type <type>', '--name <name>', '--storage-object <id>', '--artifact <path>'],
    [],
    [],
  ),
  row('collection create', ['--type <type>', '--title <title>', '--name <name>'], [], []),
  row('collection bind', [], ['target'], []),
  row('collection item list', ['--search <text>'], [], []),
  row('collection item add', ['--sign-policy <mapping>'], [], []),
  row('collection item rename', ['--title <text>'], ['item-id'], ['--title <text>']),
  row('collection item remove', [], ['item-id'], []),
  row('collection item move', ['--before <item-id>', '--after <item-id>'], ['item-id'], []),
  row('collection item sort', ['--by <field>'], [], ['--by <field>']),
  row('collection item auth status', [], ['item-id'], []),
  row('collection item auth resolve', ['--sign-policy <mapping>'], ['item-id'], []),
  row('collection update', ['--title <text>', '--intro <text>', '--cover <path>', '--tag <text>'], [], []),
  row('collection collect-rules get', [], [], []),
  row('collection collect-rules set', ['--serialize <state>', '--auto <mode>', '--rules <path>'], [], []),
  row('collection form schema', [], [], []),
  row('collection form pull', ['--out <path>'], [], ['--out <path>']),
  row('collection form edit', ['--from <path>'], [], ['--from <path>']),
  row('collection form show', [], [], []),
  row('collection publish', ['--include-items <mode>'], [], []),
  row('collection publish resume', [], [], []),
  row(
    'collection display set',
    [
      '--sort <mode>',
      '--title <mode>',
      '--number <true|false>',
      '--image <true|false>',
      '--description <true|false>',
      '--view <mode>',
    ],
    [],
    [],
  ),
  row('collection policy template list', [], [], []),
  row('collection policy template info', [], ['templateId'], []),
  row(
    'collection policy template apply',
    ['--name <name>', '--template-fingerprint <fingerprint>', '--param <slot=value>'],
    ['templateId'],
    [],
  ),
  row('collection policy list', [], [], []),
  row('collection policy set', ['--id <policyId>'], [], ['--id <policyId>']),
  row('collection online', ['--visibility <scope>'], [], []),
  row('collection offline', [], [], []),
  row('collection log list', ['--limit <n>', '--order <order>'], [], []),
  row('collection contract list', ['--status <status>', '--search <text>', '--limit <n>', '--order <order>'], [], []),
  row('collection contract show', [], ['contract-id'], []),
  row('market search', ['--subject <subject>', '--page <n>'], [], []),
  row('market show', [], ['source'], []),
  row('node create', ['--title <title>', '--name <name>', '--domain <prefix>', '--confirm-create <name>'], [], []),
  row('node recover', [], [], []),
  row('node show', [], ['nodeId'], []),
  row(
    'node update',
    ['--title <text>', '--intro <text>', '--logo <path>', '--cover <path>', '--filter-tag <text>'],
    ['nodeId'],
    [],
  ),
  row('node access set', ['--mode <mode>', '--message <text>'], ['nodeId'], ['--mode <mode>']),
  row('node delete', ['--confirm-delete <nodeName>'], ['nodeId'], []),
  row('node theme list', ['--node <id>', '--page <n>'], [], []),
  row('node theme current', ['--node <id>'], [], []),
  row('node theme use', [], ['exhibitId'], []),
  row('node list', ['--page <n>'], [], []),
  row('exhibit collection type list', [], [], []),
  row(
    'exhibit collection create',
    [
      '--node <id>',
      '--title <text>',
      '--name <text>',
      '--type <code>',
      '--cover <path>',
      '--intro <text>',
      '--tag <text>',
    ],
    [],
    [],
  ),
  row('exhibit collection list', ['--node <id>', '--page <n>'], [], []),
  row('exhibit collection show', [], ['collectionId'], []),
  row('exhibit collection item list', ['--page <n>', '--keywords <text>'], ['collectionId'], []),
  row('exhibit collection item add', ['--exhibit <id>'], ['collectionId'], ['--exhibit <id>']),
  row('exhibit collection item remove', ['--item <id>'], ['collectionId'], ['--item <id>']),
  row(
    'exhibit collection sort move',
    ['--item <id>', '--position <n>'],
    ['collectionId'],
    ['--item <id>', '--position <n>'],
  ),
  row('exhibit collection sort quick', ['--by <field>'], ['collectionId'], ['--by <field>']),
  row('exhibit collection sort direction', [], ['collectionId'], []),
  row('exhibit collection auto show', [], ['collectionId'], []),
  row('exhibit collection auto set', ['--file <path>'], ['collectionId'], ['--file <path>']),
  row('exhibit collection auto on', [], ['collectionId'], []),
  row('exhibit collection auto off', [], ['collectionId'], []),
  row('exhibit update', ['--title <text>', '--intro <text>', '--tag <text>', '--cover <path>'], ['exhibitId'], []),
  row('exhibit properties show', [], ['exhibitId'], []),
  row('exhibit properties set', ['--file <path>'], ['exhibitId'], ['--file <path>']),
  row('exhibit version set', ['--version <version>'], ['exhibitId'], []),
  row('exhibit version auto', [], ['exhibitId'], []),
  row(
    'exhibit add',
    ['--node <id>', '--name <name>', '--title <title>', '--version <version>', '--sign-policy <resourceId=policyId>'],
    ['source'],
    [],
  ),
  row('exhibit list', ['--node <id>', '--page <n>', '--status <status>'], [], []),
  row('exhibit show', [], ['exhibitId'], []),
  row('exhibit online', [], ['exhibitId'], []),
  row('exhibit offline', [], ['exhibitId'], []),
  row('exhibit recover', [], [], []),
  row('exhibit policy list', [], ['exhibitId'], []),
  row('exhibit policy set', ['--policy-id <id>'], ['exhibitId'], ['--policy-id <id>']),
  row('exhibit policy template list', [], ['exhibitId'], []),
  row(
    'exhibit policy template apply',
    ['--name <name>', '--fingerprint <fingerprint>', '--param <slot=value>'],
    ['exhibitId', 'templateId'],
    ['--name <name>', '--fingerprint <fingerprint>'],
  ),
  row('storage usage', [], [], []),
  row('storage bucket list', [], [], []),
  row('storage bucket show', [], ['name'], []),
  row('storage bucket create', [], ['name'], []),
  row('storage bucket remove', [], ['name'], []),
  row('storage list', ['--bucket <name>', '--page <n>', '--search <text>'], [], ['--bucket <name>']),
  row('storage show', [], ['objectId'], []),
  row('storage upload', ['--bucket <name>', '--name <name>'], ['path'], ['--bucket <name>']),
  row('storage remove', [], ['objectId'], []),
  row('storage recover', [], [], []),
  row('version show', ['--version <ver>'], [], []),
  row('version set', ['--artifact <path>', '--storage-object <id>'], [], []),
  row('version draft pull', ['--version <ver>'], [], []),
  row('version draft discard', [], [], []),
  row('version draft import-storage', ['--groups <groups>'], ['objectId'], ['--groups <groups>']),
  row('version draft description', ['--description <text>'], [], []),
  row('version description', ['--version <ver>', '--description <text>'], [], []),
  row('version attr add', [], [], []),
  row('version attr set', [], [], []),
  row('version attr rm', [], ['key'], []),
  row('version attr list', [], [], []),
  row('version attr review', [], [], []),
  row('version attr review discard', [], ['key'], []),
  row('version option add', [], [], []),
  row('version option set', [], [], []),
  row('version option rm', [], ['key'], []),
  row('version option list', [], [], []),
  row('create-version', ['--artifact <path>', '--storage-object <id>'], [], []),
  row(
    'update-version',
    ['--reuse-version <ver>', '--version <ver>', '--bump <level>', '--artifact <path>', '--storage-object <id>'],
    [],
    [],
  ),
  row('update', ['--title <title>', '--intro <intro>', '--cover <path>', '--tags <tags>'], [], []),
  row('policy list', [], [], []),
  row('policy template list', [], [], []),
  row('policy template info', [], ['templateId'], []),
  row(
    'policy template apply',
    ['--name <name>', '--template-fingerprint <fingerprint>', '--param <slot=value>'],
    ['templateId'],
    [],
  ),
  row('policy set', ['--id <policyId>'], [], ['--id <policyId>']),
  row('validate', ['--for <target>'], [], []),
  row('online', ['--visibility <scope>'], [], []),
  row('offline', [], [], []),
]);

const sharedValueOptions = Object.freeze(['--env <env>', '--cwd <dir>', '--resource <selector>']);
const reused = Object.freeze({
  'status|--env': { id: 'COMMAND.PARAMETER.PARSER_ENV_VALUE_MISSING', argv: ['status', '--env'] },
  'status|--cwd': { id: 'COMMAND.PARAMETER.PARSER_CWD_VALUE_MISSING', argv: ['status', '--cwd'] },
  'status|--resource': { id: 'COMMAND.PARAMETER.PARSER_RESOURCE_VALUE_MISSING', argv: ['status', '--resource'] },
  'bind|target': { id: 'COMMAND.PARAMETER.PARSER_BIND_TARGET_MISSING', argv: ['bind', '--env', 'dev', '--json'] },
  'policy template info|templateId': {
    id: 'COMMAND.PARAMETER.PARSER_TEMPLATE_ID_MISSING',
    argv: ['policy', 'template', 'info', '--env', 'dev', '--json'],
  },
});
const designRefs = Object.freeze([
  Object.freeze({
    path: 'packages/cli/engineering/产品设计/COMMANDS.md',
    section: '1. 账号 · 工程 / 2. 建壳 / 3. 版本 / 4. listing · 策略 · 上下架 / 合集命令 / 7. 依赖签约与节点展品',
  }),
]);

/** Each stimulus omits one parser input; the five original cases retain their exact argv. */
function missingCase(surface, kind, name, flags) {
  const existing = reused[`${surface.command}|${name}`];
  const existingCaseId = existing?.id;
  const idPart = `${surface.command} ${name}`
    .replaceAll('--', '')
    .replaceAll('-', '_')
    .replaceAll(' ', '__')
    .toUpperCase();
  // Commander checks mandatory options before missing positionals; supply only those
  // required option values so an argument case reaches its intended parser branch.
  const argv = existing
    ? [...existing.argv]
    : [
        ...surface.path,
        ...(kind === 'argument'
          ? [
              ...surface.requiredArgs.slice(0, surface.requiredArgs.indexOf(name)).map(() => 'synthetic-position'),
              ...surface.requiredOptions.flatMap((option) => [
                option.split(' ')[0],
                surface.command === 'node access set' && option === '--mode <mode>'
                  ? 'public'
                  : surface.command === 'exhibit collection sort quick' && option === '--by <field>'
                    ? 'added'
                    : 'synthetic-value',
              ]),
            ]
          : [name]),
      ];
  const commanderCode = kind === 'argument' ? 'commander.missingArgument' : 'commander.optionMissingArgument';
  const errorBody = expectedParserError(commanderCode);
  const json = argv.includes('--json');
  return Object.freeze({
    id: existingCaseId ?? `COMMAND.PARAMETER.PARSER_REQUIRED_${idPart}`,
    existingCaseId: existingCaseId ?? null,
    command: surface.command,
    commandPath: surface.path,
    requiredArgs: surface.requiredArgs,
    requiredOptions: surface.requiredOptions,
    missing: Object.freeze({ kind, name, ...(flags ? { flags } : {}) }),
    action: Object.freeze({ argv: Object.freeze(argv), stdin: '' }),
    expected: Object.freeze({
      exitCode: 2,
      stdout: json ? `${JSON.stringify(errorBody)}\n` : '',
      stderr: json ? '' : `${errorBody.message}\n`,
      commanderCode,
    }),
    designRefs,
    layer: 'parser-input-manifest/not-executed/not-business-approval',
  });
}

/** Frozen parser surface: 447 shared-value + 146 local-option + 70 required-position omissions. */
export const commandCompletenessCases = Object.freeze(
  commandCompletenessSurface.flatMap((surface) => [
    ...sharedValueOptions.map((flags) => missingCase(surface, 'shared-option', flags.split(' ')[0], flags)),
    ...surface.valueOptions.map((flags) => missingCase(surface, 'option', flags.split(' ')[0], flags)),
    ...surface.requiredArgs.map((name) => missingCase(surface, 'argument', name)),
  ]),
);

const sharedFacts = JSON.parse(readFileSync(new URL('./command-shared-contracts.json', import.meta.url), 'utf8'));
const factsByCommand = new Map(sharedFacts.commands.map((fact) => [fact.command, fact]));
if (
  sharedFacts.schemaVersion !== 1 ||
  sharedFacts.commandCount !== commandCompletenessSurface.length ||
  sharedFacts.commands.length !== commandCompletenessSurface.length ||
  factsByCommand.size !== commandCompletenessSurface.length ||
  sharedFacts.recordCount !== commandCompletenessSurface.length * 5
) {
  throw new Error('Shared command fact inventory differs from the fixed executable surface.');
}

/** Static source/design mapping, not test PASS: only status success JSON remains undecided. */
export const sharedParameterApplicability = Object.freeze(
  commandCompletenessSurface.flatMap((surface) => {
    const facts = factsByCommand.get(surface.command);
    if (!facts) throw new Error('Missing shared command facts.');
    return ['--env', '--cwd', '--resource', '--yes', '--json'].map((flag) => {
      const meaning = sharedFacts.common[flag] ?? facts.semantics[flag];
      if (typeof meaning !== 'string' || !meaning.trim()) throw new Error('Missing shared parameter meaning.');
      const status =
        flag === '--env' || flag === '--cwd'
          ? 'confirmed-context'
          : flag === '--resource' &&
              (['collection create', 'collection bind'].includes(surface.command) ||
                /^(market|node|exhibit|storage)( |$)/u.test(surface.command))
            ? 'confirmed-rejected'
            : flag === '--json' && surface.command === 'status'
              ? 'unresolved'
              : 'confirmed';
      return Object.freeze({
        command: surface.command,
        flag,
        status,
        meaning,
        successOutput: facts.successOutput,
        designRefs: Object.freeze([...facts.designRefs]),
        sourceRefs: Object.freeze([...facts.sourceRefs]),
      });
    });
  }),
);

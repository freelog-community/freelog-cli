/** C05 fixed stimuli and independent wire/state oracle; no production-domain imports. */
import { isDeepStrictEqual as equal } from 'node:util';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { expectedCliError, expectedCliExit } from './cli-failure-expectations.mjs';
import { isSupportedNodeVersion } from '../../packages/cli/src/core/nodeVersion.mjs';
import { itemHash, itemInitialEntries } from './collection-items-evidence.mjs';
export { itemHash as rulesHash };

const originalRulesNames = [
  'get-null',
  'get-manual',
  'get-auto',
  'get-failed',
  'get-invalid',
  'get-serialize-invalid',
  'serialize-completed',
  'serialize-serial',
  'off-preserve',
  'auto-all',
  'auto-any',
  'auto-existing',
  'missing-rules',
  'empty-rules',
  'invalid-field',
  'invalid-operator',
  'invalid-value',
  'invalid-type',
  'dirty-101',
  'bad-catalogue',
  'bad-ack',
  'missing-ack',
  'string-ack',
  'disconnect',
  'readback-mismatch',
  'readback-invalid',
  'no-yes',
  'frozen',
  'rss',
  'gate-add',
  'gate-remove',
  'gate-rename',
  'gate-move',
  'gate-sort',
];
const extra = (id, name, flags, rules, details = {}) =>
  Object.freeze({
    id,
    name,
    flags: Object.freeze(flags),
    rules: rules && Object.freeze(rules.map(Object.freeze)),
    ...details,
  });
export const rulesExtraScenarios = Object.freeze([
  ...[
    ['serialize-completed', { serialize: 'completed' }],
    ['serialize-serial', { serialize: 'serial' }],
    ['auto-off', { auto: 'off' }],
    ['auto-all', { auto: 'all' }],
    ['auto-any', { auto: 'any' }],
  ].map(([name, flags], i) =>
    extra(
      `T.T${String(i + 1).padStart(2, '0')}`,
      `tty-cancel-${name}`,
      flags,
      flags.auto === 'all' || flags.auto === 'any' ? [{ field: 'title', operator: 'INCLUDES', value: '旅行' }] : null,
      {
        tty: true,
        errorCode: 'FORM_CANCELLED',
        initialAuto: flags.auto === 'off' || flags.serialize ? 1 : 0,
        initialSerialize: flags.serialize === 'serial' || flags.auto === 'off' ? 1 : 0,
      },
    ),
  ),
  ...[
    ['title-100', 'title', 'INCLUDES', '标'.repeat(100)],
    ['title-101', 'title', 'INCLUDES', '标'.repeat(101)],
    ['auth-60', 'authIdentity', 'STARTS_WITH', 'a'.repeat(60)],
    ['auth-61', 'authIdentity', 'STARTS_WITH', 'a'.repeat(61)],
  ].map(([name, field, operator, value], i) =>
    extra(`T.B${String(i + 1).padStart(2, '0')}`, `boundary-${name}`, { auto: 'all' }, [{ field, operator, value }], {
      errorCode: i === 1 ? 'COLLECTION_RULE_TITLE_INVALID' : i === 3 ? 'COLLECTION_RULE_AUTH_IDENTITY_INVALID' : null,
    }),
  ),
  ...[
    ['title-not-includes', 'title', 'NOT_INCLUDES', '旅行'],
    ['title-starts', 'title', 'STARTS_WITH', '旅行'],
    ['title-ends', 'title', 'ENDS_WITH', '旅行'],
    ['auth-not-includes', 'authIdentity', 'NOT_INCLUDES', 'other/restricted'],
    ['auth-ends', 'authIdentity', 'ENDS_WITH', 'suffix'],
  ].map(([name, field, operator, value], i) =>
    extra(`T.O${String(i + 1).padStart(2, '0')}`, `operator-${name}`, { auto: 'all' }, [{ field, operator, value }]),
  ),
  extra('T.L01', 'type-disabled', { auto: 'all' }, [{ field: 'type', operator: 'EQUAL', value: 'RT003011' }], {
    errorCode: 'TYPE_NOT_LEAF',
  }),
  extra('T.L02', 'type-missing', { auto: 'all' }, [{ field: 'type', operator: 'EQUAL', value: 'RT003011' }], {
    errorCode: 'TYPE_NOT_FOUND',
  }),
  extra('T.E01', 'auth-blank', { auto: 'all' }, [{ field: 'authIdentity', operator: 'INCLUDES', value: '  ' }], {
    errorCode: 'COLLECTION_RULE_VALUE_REQUIRED',
  }),
]);
const extraSpec = (name) => rulesExtraScenarios.find((row) => row.name === name);
export const rulesIsTty = (name) => extraSpec(name)?.tty === true;
export const rulesTtySteps = (name) => (rulesIsTty(name) ? [{ expect: '确认写入？', send: 'n\r' }] : []);
export const rulesNames = Object.freeze([...originalRulesNames, ...rulesExtraScenarios.map((row) => row.name)]);
const design = 'packages/cli/engineering/产品设计/PHASE/合集';
export const collectionRulesCases = Object.freeze([
  {
    id: 'COLLECTION.RULES.INSTALLED_MATRIX',
    kind: 'product-case',
    required: true,
    parentRule: 'COLLECTION.MANAGEMENT_MATRIX',
    title: 'Installed collection rule reads, explicit updates, uncertain writes and manual-write gates',
    script: 'verify-collection-rules.mjs',
    assertionIds: ['installed-rules-binding', ...rulesNames.map((name) => `rules-${name}`)],
    layer: 'installed-candidate/local-loopback/5-actual-TTY/not-real-dev',
    inputClass: 'C05.I01–I34, T.T01–05/B01–04/O01–05/L01–02/E01 and C05.W01–W04',
    designRefs: [
      { path: `${design}/单品/02-自动收录与手动目录.md`, sections: ['1', '2', '3', '4'] },
      { path: `${design}/测试/00-功能拓扑与证据驱动测试门禁.md`, sections: ['8.15', '8.16'] },
    ],
    scenarioRules: rulesNames.map((scenario, index) => ({
      scenario,
      ruleId: extraSpec(scenario)?.id ?? `C05.I${String(index + 1).padStart(2, '0')}`,
    })),
    preconditions: ['Exact installed candidate; isolated synthetic owner/keyring and closed local transport.'],
    action: [
      'Execute fixed argv; retain exact process, requests/responses, all local/home bytes and remote model states.',
    ],
    forbiddenSideEffects: [
      'real network',
      'signing/payment',
      'native keyring',
      'automatic retry',
      'publication',
      'local draft mutation',
    ],
  },
]);
export const rulesPath = '/v2/resources/catalogue/local_collection/items/collectRules';
export const rulesPublished = '/v2/resources/catalogue/local_collection/items';
export const rulesDraft = '/v2/resources/catalogues/drafts/local_collection/items';
export const rulesOk = (data) => ({ ret: 0, errCode: 0, data });
const copy = (value) => structuredClone(value);
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const baseConditions = [
  { key: 'resourceTitle', limitOperatorType: 'ENDS_WITH', value: 'old' },
  { key: 'authIdentity', limitOperatorType: 'NOT_INCLUDES', value: 'alice/skip' },
];
const enabling = (name) =>
  ['auto-all', 'auto-any', 'auto-existing', 'dirty-101', 'bad-catalogue'].includes(name) ||
  ['all', 'any'].includes(extraSpec(name)?.flags.auto);
const fileInput = (name) =>
  extraSpec(name)
    ? !!extraSpec(name).rules
    : enabling(name) ||
      ['empty-rules', 'invalid-field', 'invalid-operator', 'invalid-value', 'invalid-type'].includes(name);
const writes = new Set([
  'serialize-completed',
  'serialize-serial',
  'off-preserve',
  'auto-all',
  'auto-any',
  'auto-existing',
  'bad-ack',
  'missing-ack',
  'string-ack',
  'disconnect',
  'readback-mismatch',
  'readback-invalid',
]);
for (const row of rulesExtraScenarios) if (!row.errorCode) writes.add(row.name);
const ackFailure = (name) => ['bad-ack', 'missing-ack', 'string-ack', 'disconnect'].includes(name);
export const rulesType = { code: 'RT003011', name: '图片', isTerminate: true, status: 1, subjectType: [1] };
export function rulesInput(name) {
  if (extraSpec(name)?.rules) return copy(extraSpec(name).rules);
  if (name === 'empty-rules') return [];
  if (name === 'invalid-field') return [{ field: 'unknown', operator: 'INCLUDES', value: 'x' }];
  if (name === 'invalid-operator') return [{ field: 'title', operator: 'EQUAL', value: 'x' }];
  if (name === 'invalid-value') return [{ field: 'title', operator: 'INCLUDES', value: '  ' }];
  if (name === 'invalid-type') return [{ field: 'type', operator: 'EQUAL', value: 'RT003011' }];
  return [
    { field: 'title', operator: 'INCLUDES', value: '旅行' },
    { field: 'authIdentity', operator: 'STARTS_WITH', value: 'author' },
    { field: 'authIdentity', operator: 'INCLUDES', value: 'other/prefix' },
    { field: 'type', operator: 'EQUAL', value: 'RT003011' },
  ];
}
export function rulesEntries(name) {
  const entries = itemInitialEntries();
  if (fileInput(name))
    entries.push({ path: 'rules.json', kind: 'file', bytes: Buffer.from(json(rulesInput(name))).toString('base64') });
  return entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
export function rulesCommand(name) {
  let args;
  const spec = extraSpec(name);
  if (spec) {
    args = ['collection', 'collect-rules', 'set'];
    if (spec.flags.serialize) args.push('--serialize', spec.flags.serialize);
    if (spec.flags.auto) args.push('--auto', spec.flags.auto);
    if (spec.rules) args.push('--rules', 'rules.json');
  } else if (name.startsWith('gate-')) {
    const operation = name.slice(5);
    const specific = {
      add: ['add', 'id:source_image'],
      remove: ['remove', 'item_one'],
      rename: ['rename', 'item_one', '--title', 'new'],
      move: ['move', 'item_one', '--before', 'item_two'],
      sort: ['sort', '--by', 'title', '--asc'],
    };
    args = ['collection', 'item', ...specific[operation]];
  } else {
    args = ['collection', 'collect-rules', name.startsWith('get-') ? 'get' : 'set'];
    if (!name.startsWith('get-')) {
      if (name.startsWith('serialize-'))
        args.push('--serialize', name === 'serialize-completed' ? 'completed' : 'serial');
      else
        args.push(
          '--auto',
          fileInput(name) || name === 'missing-rules' ? (name === 'auto-any' ? 'any' : 'all') : 'off',
        );
      if (fileInput(name)) args.push('--rules', 'rules.json');
    }
  }
  args.push('--resource', 'id:local_collection', '--env', 'dev');
  if (!rulesIsTty(name)) args.push('--json');
  if (name !== 'no-yes' && !rulesIsTty(name)) args.push('--yes');
  return args;
}
export function rulesModel(name, after = false) {
  const spec = extraSpec(name);
  const target = {
    resourceId: 'local_collection',
    resourceName: 'alice/collection',
    resourceTitle: 'Rules matrix',
    userId: 7,
    subjectType: 4,
    resourceTypeCode: 'CT001',
    status: name === 'frozen' ? 2 : 0,
    // Automatic-entry scenarios need a serial initial state to reach their own rule/type/catalogue gate.
    // Read-only scenarios retain their original remote state, including completed+auto-on inconsistency.
    serializeStatus:
      spec?.initialSerialize ??
      (name === 'get-serialize-invalid' ? '1' : name === 'serialize-completed' || fileInput(name) ? 0 : 1),
  };
  if (name === 'rss') target.rssSource = 'yes';
  let rules =
    name === 'get-null'
      ? null
      : {
          status:
            spec?.initialAuto ??
            (name === 'get-auto' ||
            name.startsWith('serialize-') ||
            name === 'off-preserve' ||
            name === 'auto-existing' ||
            name.startsWith('gate-')
              ? 1
              : 0),
          conditionType: 2,
          filterConditions: copy(baseConditions),
        };
  if (name === 'get-invalid') rules.status = '0';
  const published = Array.from({ length: name === 'dirty-101' ? 101 : 1 }, (_, index) => ({
    itemId: `item_${index}`,
    itemTitle: `Title ${index}`,
    sortId: index + 1,
    mountResourceInfo: { resourceId: `source_${index}` },
  }));
  const draft = copy(published);
  if (name === 'dirty-101') draft[100].itemTitle = 'unpublished';
  if (after && writes.has(name)) {
    const payload = rulesPayload(name);
    target.serializeStatus = payload.serializeStatus;
    rules = {
      status: name === 'readback-mismatch' ? 1 : payload.status,
      conditionType: payload.conditionType,
      filterConditions: copy(payload.filterConditions),
    };
  }
  return { target, rules, published, draft };
}
export function rulesPayload(name) {
  const spec = extraSpec(name);
  if (spec) {
    const initial = rulesModel(name);
    return {
      serializeStatus:
        spec.flags.serialize === 'serial'
          ? 0
          : spec.flags.serialize === 'completed'
            ? 1
            : initial.target.serializeStatus,
      status:
        spec.flags.serialize === 'completed'
          ? 0
          : spec.flags.auto === undefined
            ? initial.target.serializeStatus === 1
              ? 0
              : initial.rules.status
            : spec.flags.auto === 'off'
              ? 0
              : 1,
      conditionType: spec.flags.auto === 'all' ? 1 : spec.flags.auto === 'any' ? 2 : initial.rules.conditionType,
      filterConditions: spec.rules
        ? spec.rules.map(({ field, operator, value }) => ({
            key: field === 'title' ? 'resourceTitle' : field === 'type' ? 'resourceTypeCode' : 'authIdentity',
            limitOperatorType: operator,
            value: field === 'authIdentity' && operator === 'STARTS_WITH' ? `alice/${value.trim()}` : value.trim(),
          }))
        : copy(initial.rules.filterConditions),
    };
  }
  return {
    serializeStatus:
      name === 'serialize-completed' ? 1 : name === 'serialize-serial' ? 0 : rulesModel(name).target.serializeStatus,
    status: enabling(name) ? 1 : 0,
    conditionType: enabling(name) ? (name === 'auto-any' ? 2 : 1) : 2,
    filterConditions: enabling(name)
      ? [
          { key: 'resourceTitle', limitOperatorType: 'INCLUDES', value: '旅行' },
          { key: 'authIdentity', limitOperatorType: 'STARTS_WITH', value: 'alice/author' },
          { key: 'authIdentity', limitOperatorType: 'INCLUDES', value: 'other/prefix' },
          { key: 'resourceTypeCode', limitOperatorType: 'EQUAL', value: 'RT003011' },
        ]
      : copy(baseConditions),
  };
}
export function rulesPage(rows, skip) {
  return rulesOk({ skip, limit: 100, totalItem: rows.length, dataList: copy(rows.slice(skip, skip + 100)) });
}
const errors = {
  'get-failed': ['COLLECTION_RULES_RESPONSE_INVALID', '平台收录规则不是完整的成功响应'],
  'get-invalid': ['COLLECTION_RULES_RESPONSE_INVALID', '平台收录规则缺少有效状态或完整条件数组'],
  'get-serialize-invalid': ['COLLECTION_RULES_RESPONSE_INVALID', '平台未明确返回有效完结状态，不能猜测或覆盖'],
  'missing-rules': ['COLLECTION_AUTO_RULES_REQUIRED', '开启自动收录必须同时提供非空 --rules'],
  'empty-rules': ['COLLECTION_AUTO_RULES_REQUIRED', '自动收录必须至少有一条规则'],
  'invalid-field': ['COLLECTION_RULES_JSON_INVALID', '规则仅支持 title/authIdentity/type、合法操作符和字符串 value'],
  'invalid-operator': [
    'COLLECTION_RULE_TITLE_INVALID',
    '标题规则仅支持 includes/not-includes/starts-with/ends-with，且不超过100字符',
  ],
  'invalid-value': ['COLLECTION_RULE_VALUE_REQUIRED', '收录规则 value 不能为空'],
  'invalid-type': ['TYPE_NOT_LEAF', '必须是启用中的普通资源最终叶子类型'],
  'dirty-101': ['COLLECTION_AUTO_DRAFT_DIRTY', '目录草稿与已发布目录不同；请先发布手工目录后再开启自动收录'],
  'bad-catalogue': ['COLLECTION_ITEMS_RESPONSE_INVALID', '平台目录响应不完整或格式无效，无法核验完整目录。'],
  'readback-mismatch': ['COLLECTION_RULES_VERIFY_FAILED', '收录规则写入后复核不一致；请重新读取后再继续'],
  'readback-invalid': ['COLLECTION_RULES_RESPONSE_INVALID', '平台收录规则不是完整的成功响应'],
  'no-yes': ['FORM_NEED_YES', '请加 --yes 确认预览'],
  frozen: ['COLLECTION_FROZEN', '冻结合集不能修改收录规则'],
  rss: ['COLLECTION_RSS_READONLY', 'RSS 合集当前不支持 CLI 收录规则维护'],
};
export function rulesExpectedResult(name) {
  let failure = errors[name];
  const spec = extraSpec(name);
  if (spec?.errorCode) {
    const messages = {
      FORM_CANCELLED: '已取消',
      COLLECTION_RULE_TITLE_INVALID: '标题规则仅支持 includes/not-includes/starts-with/ends-with，且不超过100字符',
      COLLECTION_RULE_AUTH_IDENTITY_INVALID:
        '授权标识规则仅支持 includes/not-includes/starts-with/ends-with，且不超过60字符',
      TYPE_NOT_LEAF: '必须是启用中的普通资源最终叶子类型',
      TYPE_NOT_FOUND: '找不到类型 RT003011',
      COLLECTION_RULE_VALUE_REQUIRED: '收录规则 value 不能为空',
    };
    failure = [spec.errorCode, messages[spec.errorCode]];
  }
  if (ackFailure(name))
    failure = [
      'COLLECTION_RULES_WRITE_UNCONFIRMED',
      '收录规则写入未获明确成功确认；请先运行 collection collect-rules get 核对实际结果，勿直接重发。',
    ];
  if (name.startsWith('gate-')) failure = ['COLLECTION_AUTO_COLLECTING', '自动收录开启时不能手工修改目录'];
  const model = rulesModel(name, writes.has(name));
  const value = failure
    ? expectedCliError(failure[0], failure[1])
    : {
        serializeStatus: model.target.serializeStatus,
        ...(model.rules ?? { status: 0, conditionType: 1, filterConditions: [] }),
      };
  return {
    status: failure ? expectedCliExit(failure[0]) : 0,
    signal: null,
    error: null,
    timedOut: false,
    stdout: rulesIsTty(name) ? '' : failure ? `${JSON.stringify(value)}\n` : json(value),
    stderr: '',
  };
}
export function rulesTypeResponse(name) {
  return rulesOk(
    name === 'type-missing'
      ? null
      : { ...rulesType, isTerminate: name !== 'invalid-type', status: name === 'type-disabled' ? 0 : 1 },
  );
}
export function rulesExpectedRequests(name) {
  if (name === 'missing-rules') return [];
  const before = rulesModel(name),
    after = rulesModel(name, true),
    result = [];
  const get = (url, response) => result.push({ method: 'GET', path: url, body: null, response: copy(response) });
  const info = (model) =>
    get('/v2/resources/local_collection?isLoadLatestVersionInfo=1&isLoadPolicyInfo=1', rulesOk(model.target));
  info(before);
  if (name === 'frozen' || name === 'rss') return result;
  get(rulesPath, name === 'get-failed' ? { ret: 1, errCode: 0, data: before.rules } : rulesOk(before.rules));
  if (rulesInput(name).some((row) => row.field === 'type') && (enabling(name) || name === 'invalid-type'))
    get('/v2/resources/types/getInfoByCode?code=RT003011', rulesTypeResponse(name));
  const extraFailure = extraSpec(name)?.errorCode;
  if (extraFailure && !rulesIsTty(name)) return result;
  const readsCatalogue = enabling(name) && before.rules?.status === 0;
  const catalogue = () => {
    for (const [url, rows] of [
      [rulesPublished, before.published],
      [rulesDraft, before.draft],
    ]) {
      for (let skip = 0; skip < rows.length; skip += 100)
        get(
          `${url}?skip=${skip}&limit=100&sortField=sortId&sortType=1`,
          name === 'bad-catalogue'
            ? rulesOk({ skip: 0, limit: 100, totalItem: 1, dataList: [] })
            : rulesPage(rows, skip),
        );
    }
  };
  if (readsCatalogue) catalogue();
  if (!writes.has(name)) return result;
  info(before);
  get(rulesPath, rulesOk(before.rules));
  if (readsCatalogue) catalogue();
  info(before);
  const response =
    name === 'bad-ack'
      ? { ret: 1, errCode: 0, data: null }
      : name === 'missing-ack'
        ? { data: null }
        : name === 'string-ack'
          ? { ret: '0', errCode: 0, data: null }
          : name === 'disconnect'
            ? { disconnected: true }
            : rulesOk(null);
  result.push({ method: 'POST', path: rulesPath, body: rulesPayload(name), response });
  if (ackFailure(name)) return result;
  info(after);
  get(rulesPath, name === 'readback-invalid' ? { ret: 1, errCode: 0, data: after.rules } : rulesOk(after.rules));
  return result;
}
function check(value, reason) {
  if (!value) throw new Error(reason);
}
const absolute = (value) => typeof value === 'string' && path.isAbsolute(value) && path.resolve(value) === value;
const iso = (value) =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
function requests(values) {
  const normalized = values.map(({ method, path: raw, body, response }) => {
    check(typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//'), 'Invalid rules request path.');
    const url = new URL(raw, 'https://api.devfreelog.com');
    check(url.origin === 'https://api.devfreelog.com' && !url.hash, 'Invalid rules request origin.');
    return {
      method,
      path: url.pathname,
      query: [...url.searchParams].sort(([a], [b]) => a.localeCompare(b)),
      body,
      response,
    };
  });
  // Only adjacent independent catalogue reads can interleave; never move one across POST or identity reads.
  for (let i = 0; i < normalized.length;) {
    const start = i;
    while (
      i < normalized.length &&
      normalized[i].method === 'GET' &&
      [rulesPublished, rulesDraft].includes(normalized[i].path)
    )
      i++;
    if (i > start)
      normalized.splice(
        start,
        i - start,
        ...normalized.slice(start, i).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
      );
    else i++;
  }
  return normalized;
}
export function evaluateCollectionRules(observed) {
  const assertions = [],
    add = (id, run) => {
      try {
        run();
        assertions.push({ id, passed: true, expected: true, actual: true });
      } catch (error) {
        assertions.push({ id, passed: false, expected: true, actual: false, reason: error.message });
      }
    };
  add('installed-rules-binding', () =>
    check(
      observed &&
        /^[A-Za-z0-9-]{1,80}$/u.test(observed.runId ?? '') &&
        absolute(observed.evidenceDir) &&
        absolute(observed.cliBin) &&
        observed.cliBin.endsWith(path.join('node_modules', '@freelog', 'cli', 'dist', 'bin', 'index.js')) &&
        observed.packageName === '@freelog/cli' &&
        typeof observed.version === 'string' &&
        observed.version.length > 0 &&
        /^[a-f0-9]{64}$/u.test(observed.binSha256 ?? '') &&
        ['win32', 'darwin', 'linux'].includes(observed.platform) &&
        /^v(22|24)\./u.test(observed.nodeVersion ?? '') &&
        isSupportedNodeVersion(observed.nodeVersion) &&
        iso(observed.startedAt) &&
        iso(observed.finishedAt) &&
        Date.parse(observed.startedAt) <= Date.parse(observed.finishedAt) &&
        Date.parse(observed.finishedAt) <= Date.now() &&
        equal(observed.apparatusErrors, []) &&
        equal(
          observed.scenarios?.map((scene) => scene.name),
          rulesNames,
        ),
      'Rules installed binding or complete scene set differs.',
    ),
  );
  for (const [index, name] of rulesNames.entries())
    add(`rules-${name}`, () => {
      const scene = observed?.scenarios?.[index],
        previous = index === 0 ? observed.startedAt : observed.scenarios[index - 1].finishedAt;
      check(scene && scene.name === name && equal(scene.argv, rulesCommand(name)), 'Fixed rules argv differs.');
      check(
        equal(scene.candidate, { runId: observed.runId, cliBin: observed.cliBin, binSha256: observed.binSha256 }),
        'Rules raw candidate/run binding differs.',
      );
      check(
        iso(scene.startedAt) &&
          iso(scene.finishedAt) &&
          Date.parse(previous) <= Date.parse(scene.startedAt) &&
          Date.parse(scene.startedAt) <= Date.parse(scene.finishedAt) &&
          Date.parse(scene.finishedAt) <= Date.parse(observed.finishedAt) &&
          Number.isSafeInteger(scene.childPid) &&
          scene.childPid > 0,
        'Actual rules process/window missing.',
      );
      const expectedResult = rulesExpectedResult(name),
        { stdout, ...process } = scene.result;
      const { stdout: expectedStdout, ...expectedProcess } = expectedResult;
      check(equal(process, expectedProcess), 'Exact rules process differs.');
      if (!rulesIsTty(name)) check(equal(JSON.parse(stdout), JSON.parse(expectedStdout)), 'Exact rules JSON differs.');
      check(
        equal(scene.before, rulesEntries(name)) &&
          equal(scene.after, scene.before) &&
          equal(scene.homeBefore, []) &&
          equal(scene.homeAfter, []),
        'Local/home bytes differ.',
      );
      check(
        equal(scene.remoteBefore, rulesModel(name)) && equal(scene.remoteAfter, rulesModel(name, true)),
        'Full rules model state differs.',
      );
      check(
        equal(requests(scene.requests), requests(rulesExpectedRequests(name))) && equal(scene.apparatusErrors, []),
        'Exact rules SDK request/response differs.',
      );
      const trace = scene.trace.trim().split('\n').map(JSON.parse);
      check(
        trace.every(
          (entry) =>
            entry.schemaVersion === 1 &&
            ['keyring-replaced', 'keyring-get', 'ready', 'finished', 'request', 'stream'].includes(entry.event),
        ) &&
          trace.filter((entry) => entry.event === 'ready' && entry.guard === 'collection-rules-local-v1').length ===
            1 &&
          trace.at(-1).event === 'finished' &&
          equal(
            trace.filter((entry) => entry.event === 'request').map(({ method, path }) => ({ method, path })),
            scene.requests.map(({ method, path }) => ({ method, path })),
          ),
        'Rules transport trace missing/blocked.',
      );
      const streams = trace.filter((row) => row.event === 'stream');
      let size = 0;
      for (const entry of streams) {
        check(
          ['stdout', 'stderr'].includes(entry.kind) &&
            typeof entry.bytes === 'string' &&
            Buffer.from(entry.bytes, 'base64').toString('base64') === entry.bytes,
          'Invalid rules stream.',
        );
        size += Buffer.from(entry.bytes, 'base64').length;
      }
      check(size <= 1_000_000, 'Rules stream limit exceeded.');
      if (rulesIsTty(name)) {
        const ready = trace.find((row) => row.event === 'ready'),
          steps = rulesTtySteps(name),
          tty = scene.tty;
        check(
          ready.tty?.stdin === true && ready.tty?.stdout === true && ready.tty?.stderr === true,
          'Rules native TTY flags missing.',
        );
        check(
          equal(scene.ttySteps, steps) &&
            tty?.completed === true &&
            tty.status === 1 &&
            tty.signal === null &&
            tty.stderr === '' &&
            tty.stdout === stdout &&
            tty.completedSteps === steps.length &&
            equal(
              tty.matchedPrompts,
              steps.map((row) => row.expect),
            ),
          'Rules explicit-no TTY completion differs.',
        );
        const stream = (kind) =>
          Buffer.concat(
            streams.filter((row) => row.kind === kind).map((row) => Buffer.from(row.bytes, 'base64')),
          ).toString('utf8');
        check(
          stream('stderr') === '已取消\n' &&
            stream('stdout').includes('确认写入？') &&
            stdout.includes('确认写入？') &&
            stdout.includes('已取消'),
          'Rules cancellation streams missing.',
        );
        const next = rulesPayload(name);
        for (const text of [
          `更新状态：${next.serializeStatus === 1 ? '已完结' : '连载中'}`,
          `自动收录：${next.status === 1 ? (next.conditionType === 1 ? '全部条件' : '任一条件') : '关闭'}`,
          `规则数：${next.filterConditions.length}`,
        ])
          check(stream('stdout').includes(text), 'Rules actual confirmation preview differs.');
      }
    });
  const status = assertions.every((assertion) => assertion.passed) ? 'PASS' : 'FAIL';
  return {
    id: collectionRulesCases[0].id,
    status,
    assertions,
    observations: observed,
    ...(status === 'FAIL'
      ? {
          reason: assertions
            .filter((assertion) => !assertion.passed)
            .map((assertion) => `${assertion.id}: ${assertion.reason}`)
            .join('; '),
        }
      : {}),
  };
}
export function validateCollectionRulesFiles(observed) {
  check(absolute(observed?.evidenceDir), 'Missing rules evidence root.');
  const seen = new Set();
  for (const scene of observed.scenarios) {
    const { evidenceRef, ...raw } = scene,
      file = evidenceRef?.path,
      relative = typeof file === 'string' ? path.relative(observed.evidenceDir, file) : '';
    check(
      absolute(file) &&
        relative &&
        relative !== '..' &&
        !relative.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(relative) &&
        !seen.has(file) &&
        lstatSync(file).isFile() &&
        !lstatSync(file).isSymbolicLink() &&
        realpathSync(file) === file &&
        lstatSync(file).size <= 2_000_000,
      'Missing/unsafe rules raw file.',
    );
    seen.add(file);
    const bytes = readFileSync(file);
    check(
      itemHash(bytes) === evidenceRef.sha256 && equal(JSON.parse(bytes.toString('utf8')), raw),
      'Rules raw hash/content differs.',
    );
  }
  check(seen.size === rulesNames.length, 'Missing rules raw scene.');
}

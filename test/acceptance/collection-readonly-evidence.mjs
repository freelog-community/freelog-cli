/** Fixed read-only contract/log scenarios and independent public-output oracle. */
import { isDeepStrictEqual as equal } from 'node:util';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { expectedCliError, expectedCliExit } from './cli-failure-expectations.mjs';
import { isSupportedNodeVersion } from '../../packages/cli/src/core/nodeVersion.mjs';
import { itemHash, itemInitialEntries } from './collection-items-evidence.mjs';
export { itemHash as readonlyHash };
const copy = (value) => structuredClone(value);
export const readonlyOk = (data) => ({ ret: 0, errCode: 0, data });
export const readonlyLogPath = '/v2/resources/catalogue/local_collection/updateLogs';
const specs = [],
  put = (name, kind, fields = {}) => specs.push({ name, kind, limit: 2, order: 'desc', json: true, ...fields });
for (const kind of ['log', 'contract']) {
  for (const fault of [
    'bare',
    'failed',
    'string-ret',
    'skip',
    'limit',
    'total',
    'short',
    'null-row',
    'other-target',
    'duplicate',
  ])
    put(`${kind}-page-${fault}`, kind, { fault });
  for (const limit of ['0', '101', '-1', '1.5', 'abc'])
    put(`${kind}-limit-${limit}`, kind, { limit, early: 'COLLECTION_READ_LIMIT_INVALID' });
  put(`${kind}-order-invalid`, kind, { order: 'invalid', early: 'COLLECTION_READ_ORDER_INVALID' });
  for (const [suffix, fields] of [
    ['one', { limit: 1 }],
    ['hundred', { limit: 100 }],
    ['ascending', { order: 'asc' }],
  ])
    put(`${kind}-valid-${suffix}`, kind, fields);
  for (const [suffix, fields] of [
    ['no-yes', { yes: false, early: 'COLLECTION_READ_ALL_NEED_YES' }],
    ['100-pages', { limit: 1, total: 100 }],
    ['101-pages', { limit: 1, total: 101, large: true }],
    ['10001-rows', { limit: 100, total: 10001, large: true }],
    ['two-pages', { total: 3 }],
  ])
    put(`${kind}-all-${suffix}`, kind, { all: true, yes: true, ...fields });
  for (const [suffix, fields] of [
    ['stop', { total: 5, pageCount: 1 }],
    ['next-stop', { total: 5, pageCount: 2 }],
    ['all-cancel', { all: true, cancelled: true, pageCount: 0 }],
    ['all-confirm', { all: true, total: 3, pageCount: 2 }],
  ])
    put(`${kind}-tty-${suffix}`, kind, { tty: true, json: false, ...fields });
  for (const state of ['frozen', 'rss', 'unpublished']) put(`${kind}-readonly-${state}`, kind, { targetState: state });
  for (const fault of ['second-malformed', 'cross-duplicate'])
    put(`${kind}-json-${fault}`, kind, { fault, all: true, yes: true, total: 3 });
}
for (const [name, kind, fault] of [
  ['log-operations', 'log', 'operations'],
  ['log-id', 'log', 'log-id'],
  ['log-same-version', 'log', null],
  ['contract-subject', 'contract', 'subject-type'],
  ['contract-policy', 'contract', 'policy'],
])
  put(name, kind, { ...(fault ? { fault } : {}) });
for (const detail of [
  'type-1',
  'type-4',
  'second-page',
  'not-found',
  'id',
  'licensor',
  'subject',
  'type-changed',
  'failed',
  'invalid-id',
]) {
  put(`detail-${detail}`, 'contract', {
    detail,
    limit: 100,
    ...(detail === 'invalid-id' ? { early: 'COLLECTION_CONTRACT_ID_INVALID' } : {}),
  });
}
put('log-unknown-operation', 'log', { unknown: 'operation', json: false });
put('contract-unknown-status', 'contract', { unknown: 'status', json: false });
put('contract-unknown-auth', 'contract', { unknown: 'auth', json: false });
for (const status of ['active', 'terminated', 'abnormal']) put(`contract-filter-${status}`, 'contract', { status });
put('contract-search-trim', 'contract', { search: '  buyer text  ' });
put('contract-search-blank', 'contract', { search: '  ' });
export const readonlySpecs = Object.freeze(specs.map(Object.freeze));
export const readonlyNames = Object.freeze(readonlySpecs.map((spec) => spec.name));
export function readonlySpec(name) {
  const spec = readonlySpecs.find((item) => item.name === name);
  if (!spec) throw new Error('Unknown read-only scene.');
  return spec;
}
export const collectionReadonlyCases = Object.freeze([
  {
    id: 'COLLECTION.READONLY.INSTALLED_MATRIX',
    kind: 'product-case',
    required: true,
    parentRule: 'COLLECTION.MANAGEMENT_MATRIX',
    title: 'Installed collection logs/contracts pagination, identity, bounds, unknown values and real menus',
    script: 'verify-collection-readonly.mjs',
    assertionIds: ['installed-readonly-binding', ...readonlyNames.map((name) => `readonly-${name}`)],
    layer: 'installed-candidate/local-loopback/physical-TTY-and-non-TTY/not-real-dev',
    inputClass: 'R89 fixed inputs; includes 8 physical terminal scenes',
    scenarioRules: readonlyNames.map((scenario, index) => ({
      scenario,
      ruleId: `R${String(index + 1).padStart(2, '0')}`,
    })),
    designRefs: [
      {
        path: 'packages/cli/engineering/产品设计/PHASE/合集/维护/01-只读日志与授权合约.md',
        sections: ['日志', '合同'],
      },
    ],
    preconditions: [
      'Exact installed candidate and synthetic owner; closed read-only SDK routes and untouched full local/home bytes.',
    ],
    action: [
      'Read fixed page inputs through actual SDK and independently compare exact requests, output and termination.',
    ],
    forbiddenSideEffects: [
      'real network',
      'contract signing/payment',
      'publication',
      'local/home writes',
      'partial successful JSON after malformed page',
    ],
  },
]);
export function readonlyEntries() {
  return itemInitialEntries();
}
export function readonlyTarget(name) {
  const spec = readonlySpec(name);
  return {
    resourceId: 'local_collection',
    resourceName: 'alice/collection',
    resourceTitle: 'Read-only matrix',
    userId: 7,
    subjectType: 4,
    resourceTypeCode: 'CT001',
    status: spec.targetState === 'frozen' ? 2 : 0,
    latestVersion: spec.targetState === 'unpublished' ? '' : 'snapshot_0',
    rssSource: spec.targetState === 'rss' ? 'yes' : 'no',
  };
}
function logRow(index) {
  return {
    resourceId: 'local_collection',
    resourceVersionId: 'same_version',
    createDate: `2026-10-${String(index + 1).padStart(2, '0')}`,
    operations: [{ operationType: 'CREATE', operationItems: [] }],
  };
}
function contractRow(index, subjectType = 1) {
  return {
    contractId: `contract_${index}`,
    licensorId: 'local_collection',
    subjectId: 'local_collection',
    subjectType,
    policyId: 'policy_one',
    licenseeId: 'buyer',
    licenseeName: 'Buyer',
    contractName: 'Terms',
    status: 0,
    authStatus: 128,
    createDate: '2026-10-01',
    updateDate: '2026-10-02',
  };
}
export function readonlyRows(name) {
  const spec = readonlySpec(name),
    total = spec.detail === 'second-page' ? 101 : spec.detail ? 1 : (spec.total ?? 2);
  const rows = Array.from({ length: total }, (_, index) =>
    spec.kind === 'log' ? logRow(index) : contractRow(index, spec.detail === 'type-4' ? 4 : 1),
  );
  if (spec.detail === 'not-found') rows[0].contractId = 'other_contract';
  if (spec.unknown === 'operation')
    rows[0].operations[0] = { operationType: 'FUTURE\u001b[31m', operationItems: [{ note: 'control\u202e' }] };
  if (spec.unknown === 'status') rows[0].status = 99;
  if (spec.unknown === 'auth') rows[0].authStatus = 999;
  return rows;
}
export function readonlyPageResponse(name, skip, limit) {
  const spec = readonlySpec(name),
    rows = readonlyRows(name),
    page = { skip, limit, totalItem: rows.length, dataList: copy(rows.slice(skip, skip + limit)) };
  const response = readonlyOk(page),
    fault = spec.fault;
  if (fault === 'bare') return page.dataList;
  if (fault === 'failed') response.ret = 1;
  if (fault === 'string-ret') response.ret = '0';
  if (fault === 'skip') page.skip += 1;
  if (fault === 'limit') page.limit += 1;
  if (fault === 'total') page.totalItem = String(rows.length);
  if (fault === 'short') ((page.totalItem = limit + 1), (page.dataList = page.dataList.slice(0, 1)));
  if (fault === 'null-row') page.dataList[0] = null;
  if (fault === 'other-target')
    page.dataList[0][spec.kind === 'log' ? 'resourceId' : 'licensorId'] = 'another_collection';
  if (fault === 'duplicate') {
    if (spec.kind === 'log') for (const row of page.dataList) row.logId = 'same_log';
    else for (const row of page.dataList) row.contractId = 'same_contract';
  }
  if (fault === 'operations') page.dataList[0].operations = null;
  if (fault === 'log-id') page.dataList[0].logId = 'bad\u202e';
  if (fault === 'subject-type') page.dataList[0].subjectType = '1';
  if (fault === 'policy') page.dataList[0].policyId = null;
  if (fault === 'second-malformed' && skip > 0) response.data = { ...page, dataList: null };
  if (fault === 'cross-duplicate') {
    if (spec.kind === 'log')
      for (const [index, row] of page.dataList.entries()) row.logId = skip > 0 ? 'log_0' : `log_${index}`;
    else if (skip > 0) page.dataList[0].contractId = 'contract_0';
  }
  return response;
}
export function readonlyDetailResponse(name) {
  const spec = readonlySpec(name),
    row = contractRow(spec.detail === 'second-page' ? 100 : 0, spec.detail === 'type-4' ? 4 : 1);
  if (spec.detail === 'id') row.contractId = 'different';
  if (spec.detail === 'licensor') row.licensorId = 'different';
  if (spec.detail === 'subject') row.subjectId = 'different';
  if (spec.detail === 'type-changed') row.subjectType = 4;
  return { ret: spec.detail === 'failed' ? 1 : 0, errCode: 0, data: row };
}
export function readonlyCommand(name) {
  const spec = readonlySpec(name),
    argv = ['collection', spec.kind, spec.detail ? 'show' : 'list'];
  if (spec.detail)
    argv.push(spec.detail === 'invalid-id' ? 'bad id' : spec.detail === 'second-page' ? 'contract_100' : 'contract_0');
  else {
    argv.push('--limit', String(spec.limit), '--order', spec.order);
    if (spec.all) argv.push('--all');
    if (spec.yes) argv.push('--yes');
    if (spec.status) argv.push('--status', spec.status);
    if (spec.search !== undefined) argv.push('--search', spec.search);
  }
  return [...argv, '--resource', 'id:local_collection', '--env', 'dev', ...(spec.json ? ['--json'] : [])];
}
export function readonlyTtySteps(name) {
  const spec = readonlySpec(name);
  if (!spec.tty) return [];
  if (spec.all) return [{ expect: '全部分页', send: spec.cancelled ? 'n\r' : 'y\r' }];
  return [
    { expect: '已显示2/5条', send: spec.pageCount === 2 ? '\u001b[B\r' : '\r' },
    ...(spec.pageCount === 2 ? [{ expect: '已显示4/5条', send: '\r' }] : []),
  ];
}
export function readonlyError(name) {
  const spec = readonlySpec(name);
  if (spec.early) return spec.early;
  if (spec.cancelled) return 'COLLECTION_READ_CANCELLED';
  if (spec.large) return 'COLLECTION_READ_TOO_LARGE';
  if (spec.detail === 'not-found') return 'COLLECTION_CONTRACT_NOT_FOUND';
  if (['id', 'licensor', 'subject', 'type-changed', 'failed'].includes(spec.detail))
    return 'COLLECTION_CONTRACT_RESPONSE_INVALID';
  if (spec.fault)
    return spec.kind === 'log' ? 'COLLECTION_LOG_RESPONSE_INVALID' : 'COLLECTION_CONTRACT_LIST_RESPONSE_INVALID';
  return undefined;
}
export function readonlyExpectedRequests(name) {
  const spec = readonlySpec(name),
    requests = [];
  const get = (route, params, response) =>
    requests.push({
      method: 'GET',
      path: route + (Object.keys(params).length ? `?${new URLSearchParams(params)}` : ''),
      body: null,
      response,
    });
  if (spec.early) return requests;
  get(
    '/v2/resources/local_collection',
    { isLoadLatestVersionInfo: 1, isLoadPolicyInfo: 1 },
    readonlyOk(readonlyTarget(name)),
  );
  if (spec.cancelled) return requests;
  const limit = Number(spec.limit),
    rows = readonlyRows(name);
  const pageCount = spec.large
    ? 1
    : spec.detail === 'second-page'
      ? 2
      : spec.detail
        ? 1
        : spec.all
          ? Math.ceil(rows.length / limit)
          : (spec.pageCount ?? 1);
  for (let page = 0; page < Math.max(1, pageCount); page++) {
    const skip = page * limit,
      params =
        spec.kind === 'log'
          ? { skip, limit, sortType: spec.order === 'asc' ? 1 : -1 }
          : {
              identityType: 1,
              licensorId: 'local_collection',
              skip,
              limit,
              order: spec.order,
              ...(spec.status ? { status: { active: 0, terminated: 1, abnormal: 2 }[spec.status] } : {}),
              ...(spec.search?.trim() ? { keywords: spec.search.trim() } : {}),
            };
    get(spec.kind === 'log' ? readonlyLogPath : '/v2/contracts', params, readonlyPageResponse(name, skip, limit));
  }
  if (spec.detail && spec.detail !== 'not-found')
    get(
      `/v2/contracts/contract_${spec.detail === 'second-page' ? 100 : 0}`,
      { isLoadPolicyInfo: 1 },
      readonlyDetailResponse(name),
    );
  return requests;
}
export function readonlyRouteAllowed(method, raw) {
  if (
    method !== 'GET' ||
    typeof raw !== 'string' ||
    !raw.startsWith('/') ||
    raw.startsWith('//') ||
    /[\p{Cc}\p{Cf}\\]/u.test(raw)
  )
    return false;
  const url = new URL(raw, 'https://api.devfreelog.com');
  if (
    url.origin !== 'https://api.devfreelog.com' ||
    url.hash ||
    [...url.searchParams.keys()].some((key) => url.searchParams.getAll(key).length !== 1)
  )
    return false;
  const exact = (object) =>
    equal(
      [...url.searchParams].sort(),
      Object.entries(object)
        .map(([key, value]) => [key, String(value)])
        .sort(),
    );
  if (url.pathname === '/v2/resources/local_collection')
    return exact({ isLoadLatestVersionInfo: 1, isLoadPolicyInfo: 1 });
  if (/^\/v2\/contracts\/contract_(0|100)$/u.test(url.pathname)) return exact({ isLoadPolicyInfo: 1 });
  const skip = url.searchParams.get('skip'),
    limit = url.searchParams.get('limit');
  if (
    !/^\d+$/u.test(skip ?? '') ||
    !/^\d+$/u.test(limit ?? '') ||
    Number(skip) > 10000 ||
    Number(limit) < 1 ||
    Number(limit) > 100
  )
    return false;
  if (url.pathname === readonlyLogPath)
    return (
      exact({ skip, limit, sortType: url.searchParams.get('sortType') }) &&
      ['1', '-1'].includes(url.searchParams.get('sortType'))
    );
  if (url.pathname !== '/v2/contracts' || !['asc', 'desc'].includes(url.searchParams.get('order'))) return false;
  const params = { identityType: 1, licensorId: 'local_collection', skip, limit, order: url.searchParams.get('order') };
  if (url.searchParams.has('status')) {
    if (!['0', '1', '2'].includes(url.searchParams.get('status'))) return false;
    params.status = url.searchParams.get('status');
  }
  if (url.searchParams.has('keywords')) {
    if (url.searchParams.get('keywords') !== 'buyer text') return false;
    params.keywords = 'buyer text';
  }
  return exact(params);
}
function check(value, reason) {
  if (!value) throw new Error(reason);
}
const iso = (value) =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const normalized = (values) =>
  values.map(({ method, path: raw, body, response }) => {
    const url = new URL(raw, 'https://api.devfreelog.com');
    check(url.origin === 'https://api.devfreelog.com' && !url.hash, 'Unapproved read-only origin.');
    return {
      method,
      path: url.pathname,
      query: [...url.searchParams].sort(([a], [b]) => a.localeCompare(b)),
      body,
      response,
    };
  });
export function evaluateCollectionReadonly(observed) {
  const assertions = [],
    add = (id, run) => {
      try {
        run();
        assertions.push({ id, passed: true, expected: true, actual: true });
      } catch (error) {
        assertions.push({ id, passed: false, expected: true, actual: false, reason: error.message });
      }
    };
  add('installed-readonly-binding', () =>
    check(
      observed &&
        /^[A-Za-z0-9-]{1,80}$/u.test(observed.runId ?? '') &&
        path.isAbsolute(observed.evidenceDir) &&
        path.isAbsolute(observed.cliBin) &&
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
          readonlyNames,
        ) &&
        new Set(observed.scenarios.flatMap((scene) => [scene.cwd, scene.controls])).size === readonlyNames.length * 2,
      'Read-only installed binding or scene set differs.',
    ),
  );
  for (const [index, name] of readonlyNames.entries())
    add(`readonly-${name}`, () => {
      const spec = readonlySpec(name),
        scene = observed.scenarios[index],
        previous = index ? observed.scenarios[index - 1].finishedAt : observed.startedAt;
      check(
        scene?.name === name &&
          equal(scene.argv, readonlyCommand(name)) &&
          Number.isSafeInteger(scene.childPid) &&
          scene.childPid > 0 &&
          iso(scene.startedAt) &&
          iso(scene.finishedAt) &&
          Date.parse(previous) <= Date.parse(scene.startedAt) &&
          Date.parse(scene.startedAt) <= Date.parse(scene.finishedAt) &&
          Date.parse(scene.finishedAt) <= Date.parse(observed.finishedAt),
        'Fixed read-only command/process/window differs.',
      );
      check(
        equal(scene.candidate, { runId: observed.runId, cliBin: observed.cliBin, binSha256: observed.binSha256 }) &&
          path.isAbsolute(scene.cwd) &&
          path.isAbsolute(scene.controls) &&
          path.dirname(scene.cwd) === path.dirname(scene.controls) &&
          /^freelog-collection-recovery-work-[A-Za-z0-9-]+$/u.test(path.basename(scene.cwd)) &&
          /^freelog-collection-recovery-controls-[A-Za-z0-9-]+$/u.test(path.basename(scene.controls)),
        'Read-only scene candidate/owned workspace binding differs.',
      );
      const error = readonlyError(name),
        result = scene.result;
      check(
        result &&
          result.status === (error ? expectedCliExit(error) : 0) &&
          result.signal === null &&
          result.error === null &&
          result.timedOut === false,
        'Read-only command did not finish as required.',
      );
      check(
        equal(scene.before, readonlyEntries()) &&
          equal(scene.after, scene.before) &&
          equal(scene.homeBefore, []) &&
          equal(scene.homeAfter, []) &&
          equal(scene.remoteBefore, { target: readonlyTarget(name) }) &&
          equal(scene.remoteAfter, scene.remoteBefore) &&
          equal(scene.apparatusErrors, []),
        'Read-only command changed local/home/remote state.',
      );
      check(
        equal(normalized(scene.requests), normalized(readonlyExpectedRequests(name))),
        'Exact read-only SDK request/response differs.',
      );
      if (spec.tty) {
        const steps = readonlyTtySteps(name);
        check(
          equal(scene.ttySteps, steps) &&
            scene.tty?.completed === true &&
            scene.tty.completedSteps === steps.length &&
            equal(
              scene.tty.matchedPrompts,
              steps.map((step) => step.expect),
            ) &&
            scene.tty.status === result.status &&
            scene.tty.signal === null &&
            scene.tty.stderr === '' &&
            scene.tty.stdout === result.stdout,
          'Physical read-only terminal interaction missing/incomplete.',
        );
        if (error) check(result.stdout.includes('已取消读取全部分页'), 'TTY cancellation explanation missing.');
        else {
          const clean = result.stdout.replace(/\r\n/gu, '\n');
          const selected = readonlyRows(name).slice(
            0,
            spec.all ? readonlyRows(name).length : spec.pageCount * Number(spec.limit),
          );
          for (const [rowIndex, row] of selected.entries()) {
            const fields =
              spec.kind === 'log'
                ? [
                    `本页第${spec.all ? rowIndex + 1 : (rowIndex % Number(spec.limit)) + 1}条（非ID）`,
                    `时间：${JSON.stringify(row.createDate)}`,
                    '操作者：平台未提供',
                    '影响对象："local_collection"',
                    '操作：首次发布；对象/服务端记录：[]',
                  ]
                : [
                    `合同：${JSON.stringify(row.contractId)}`,
                    '被授权方："buyer" "Buyer"',
                    '标的："local_collection"；策略："policy_one" "Terms"',
                    '合同状态：生效中',
                    '授权状态：未获得授权（如需支付请在浏览器处理）',
                    '创建："2026-10-01"；更新："2026-10-02"',
                  ];
            check(
              fields.every((field) => clean.includes(field)),
              'TTY selected row fields or authorization explanation missing.',
            );
          }
        }
      } else if (error) {
        const value = JSON.parse(result.stdout);
        const expected = expectedCliError(error, '');
        check(
          value.code === error &&
            typeof value.message === 'string' &&
            value.message.length > 0 &&
            equal(Object.keys(value).sort(), ['category', 'code', 'message', 'outcome']) &&
            value.category === expected.category &&
            value.outcome === expected.outcome &&
            result.stderr === '',
          'Read-only error/atomic JSON protocol differs.',
        );
      } else if (spec.json) {
        const expected = spec.detail
          ? readonlyDetailResponse(name).data
          : readonlyRows(name).slice(0, spec.all ? readonlyRows(name).length : Number(spec.limit));
        check(equal(JSON.parse(result.stdout), expected) && result.stderr === '', 'Complete read-only JSON differs.');
      } else {
        check(
          result.stderr === '' &&
            result.stdout.includes('未识别') &&
            !result.stdout.includes(String.fromCodePoint(27)) &&
            !result.stdout.includes(String.fromCodePoint(0x202e)),
          'Unknown value presentation is unsafe/missing.',
        );
        if (spec.unknown === 'status') check(result.stdout.includes('未识别 99'), 'Unknown status not retained.');
        if (spec.unknown === 'auth') check(result.stdout.includes('未识别 999'), 'Unknown auth not retained.');
        if (spec.unknown === 'operation')
          check(
            result.stdout.includes('FUTURE\\u001b[31m') && result.stdout.includes('control\\u202e'),
            'Unknown operation/control not retained safely.',
          );
      }
      const trace = scene.trace.trim().split('\n').map(JSON.parse);
      check(
        trace.every(
          (entry) =>
            entry.schemaVersion === 1 &&
            ['keyring-replaced', 'keyring-get', 'ready', 'finished', 'request'].includes(entry.event),
        ) &&
          trace.filter((entry) => entry.event === 'ready' && entry.guard === 'collection-readonly-local-v1').length ===
            1 &&
          trace.at(-1)?.event === 'finished' &&
          equal(
            trace.filter((entry) => entry.event === 'request').map(({ method, path }) => ({ method, path })),
            scene.requests.map(({ method, path }) => ({ method, path })),
          ),
        'Read-only isolation trace missing/blocked.',
      );
      check(
        equal(trace.find((entry) => entry.event === 'ready').terminal, {
          stdin: Boolean(spec.tty),
          stdout: Boolean(spec.tty),
          stderr: Boolean(spec.tty),
        }),
        'Physical terminal/pipe state differs.',
      );
    });
  const status = assertions.every((item) => item.passed) ? 'PASS' : 'FAIL';
  return {
    id: collectionReadonlyCases[0].id,
    status,
    assertions,
    observations: observed,
    ...(status === 'FAIL'
      ? {
          reason: assertions
            .filter((item) => !item.passed)
            .map((item) => `${item.id}: ${item.reason}`)
            .join('; '),
        }
      : {}),
  };
}
export function validateCollectionReadonlyFiles(observed) {
  check(
    typeof observed?.evidenceDir === 'string' && path.isAbsolute(observed.evidenceDir),
    'Read-only evidence root missing.',
  );
  const seen = new Set();
  for (const scene of observed.scenarios) {
    const { evidenceRef, ...raw } = scene,
      file = evidenceRef?.path,
      relative = typeof file === 'string' ? path.relative(observed.evidenceDir, file) : '';
    check(
      typeof file === 'string' &&
        path.isAbsolute(file) &&
        relative &&
        relative !== '..' &&
        !relative.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(relative) &&
        !seen.has(file) &&
        lstatSync(file).isFile() &&
        !lstatSync(file).isSymbolicLink() &&
        realpathSync(file) === file &&
        lstatSync(file).size <= 2_000_000,
      'Unsafe/missing read-only raw evidence.',
    );
    seen.add(file);
    const bytes = readFileSync(file);
    check(
      itemHash(bytes) === evidenceRef.sha256 && equal(JSON.parse(bytes.toString('utf8')), raw),
      'Read-only raw hash/content differs.',
    );
  }
  check(seen.size === readonlyNames.length, 'Missing read-only raw scenes.');
}

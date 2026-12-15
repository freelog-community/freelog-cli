/** Installed C06 form evidence. Expectations never import production validators/mappers. */
import { createHash } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { expectedCliError, expectedCliExit } from './cli-failure-expectations.mjs';
import { isSupportedNodeVersion } from '../../packages/cli/src/core/nodeVersion.mjs';
import { itemInitialEntries } from './collection-items-evidence.mjs';
import {
  baseForm,
  baseRules,
  formManifest,
  formGroups,
  fixedFormCase,
  formCommand,
  plannedWireStages,
  wire,
} from './collection-form-cases.mjs';
export { formManifest, formGroups, fixedFormCase, formCommand, plannedWireStages, wire };
export const formHash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const copy = (value) => structuredClone(value),
  json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const bytes = (value) => Buffer.from(json(value)).toString('base64');
export const formDraftPath = '.freelog/collection-forms/dev/local_collection.json';
export const formNames = Object.freeze(formManifest.map((row) => row.name));
export const formOk = (data) => ({ ret: 0, errCode: 0, data });
export const collectionFormCases = Object.freeze([
  Object.freeze({
    id: 'COLLECTION.FORM.INSTALLED_MATRIX',
    kind: 'product-case',
    required: true,
    parentRule: 'COLLECTION.MANAGEMENT_MATRIX',
    title: 'Installed complete collection form, current system rules and local-only lifecycle',
    script: 'verify-collection-form.mjs',
    assertionIds: Object.freeze(['installed-form-binding', ...formManifest.map((row) => `form-${row.id}`)]),
    scenarioRules: Object.freeze(formManifest.map((row) => Object.freeze({ scenario: row.name, ruleId: row.id }))),
    layer: 'installed-candidate/local-loopback/non-TTY/not-real-dev',
    inputClass: '117 fixed C06 stimuli; 113 edits and 4 complete pull/export/show lifecycles',
    designRefs: [
      {
        path: 'packages/cli/engineering/产品设计/PHASE/合集/表单/01-属性-可选配置与展示.md',
        sections: ['1', '2', '3', '3.1', '4'],
      },
    ],
    preconditions: [
      'Exact installed candidate; two owned identities; nonempty baseline, authorization mapping and unrelated intent.',
    ],
    action: [
      'Run source-fixed complete JSON through actual SDK GETs; independently compare output, wire and complete local/home/remote bytes.',
    ],
    forbiddenSideEffects: [
      'real network',
      'remote writes',
      'Console draft APIs',
      'signing/payment',
      'publication',
      'baseline or auth loss during edit',
    ],
  }),
]);

export function formSpec(name) {
  const row = formManifest.find((item) => item.name === name);
  if (!row) throw new Error('Unknown fixed form scene.');
  return fixedFormCase(row.id);
}
export function initialFormDraft() {
  const baseline = baseForm();
  return {
    schemaVersion: 1,
    resourceId: 'local_collection',
    resourceTypeCode: 'CT001',
    env: 'dev',
    publishedBaselineFingerprint: formHash(JSON.stringify(baseline)),
    baseline,
    form: copy(baseline),
    authExcludedItems: [
      { resourceId: 'declared_only_resource', excludedType: 'contractId', excludedValue: 'preserved_contract' },
    ],
    authState: 'unknown',
    createdAt: '2026-10-20T00:00:00.000Z',
    updatedAt: '2026-10-20T00:00:00.000Z',
  };
}
export function formInitialEntries(name) {
  const row = formSpec(name),
    entries = itemInitialEntries();
  entries.find((item) => item.path === formDraftPath).bytes = bytes(initialFormDraft());
  entries.find((item) => item.path === '.freelog/.sequence').bytes = Buffer.from('2\n').toString('base64');
  const identity = JSON.parse(Buffer.from(entries.find((item) => item.path === '.freelog/1.json').bytes, 'base64'));
  entries.push(
    {
      path: '.freelog/2.json',
      kind: 'file',
      bytes: bytes({
        ...identity,
        resourceId: 'other_collection',
        resourceName: 'alice/other',
        name: 'other',
        title: 'Untouched identity',
      }),
    },
    {
      path: '.freelog/collection-forms/dev/other_collection.json',
      kind: 'file',
      bytes: Buffer.from('opaque unrelated draft\n').toString('base64'),
    },
    {
      path: '.freelog/collection-forms/intents/other_collection.json',
      kind: 'file',
      bytes: Buffer.from('opaque unrelated intent\n').toString('base64'),
    },
  );
  if (row.operation === 'edit') entries.push({ path: 'input.form.json', kind: 'file', bytes: bytes(row.form) });
  return entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

const defaultDisplay = () => ({
  sort: 'ascending',
  title: 'resource-title',
  number: true,
  image: true,
  description: true,
  view: 'list',
});
export function publishedForm(name) {
  const spec = formSpec(name);
  if (spec.fixture === 'unpublished')
    return {
      $schema: 'freelog-cli.collection-form.v1',
      inputs: [],
      properties: [],
      options: [],
      description: '',
      display: defaultDisplay(),
      dependencies: [],
    };
  const result = baseForm();
  result.description = '  <p>published &amp; unchanged</p>\n';
  result.properties[0].value = 'CC BY';
  result.options[0].value = 'legacy text';
  result.display = {
    sort: 'descending',
    title: 'serial-number',
    number: false,
    image: false,
    description: false,
    view: 'card',
  };
  result.inputs =
    spec.fixture === 'published-new-field'
      ? []
      : spec.fixture === 'published-retired-field'
        ? [{ key: 'retired_field', value: '历史'.repeat(260) }]
        : [{ key: 'artist', value: '已发布作者' }];
  return result;
}
export function publishedAuth(name) {
  return formSpec(name).fixture === 'unpublished'
    ? []
    : [{ resourceId: 'declared_only_resource', excludedType: 'contractId', excludedValue: 'published_contract' }];
}
export function expectedWorkingForm(name) {
  const spec = formSpec(name);
  if (spec.operation === 'edit') return copy(spec.expected.form);
  const result = publishedForm(name);
  if (!result.inputs.some((input) => input.key === 'artist')) result.inputs.push({ key: 'artist', value: '' });
  return result;
}
/** Fixed read DTO independently maps protocol fields into platform descriptors, including historical unprefixed options. */
export function publishedDto(name) {
  const form = publishedForm(name),
    d = form.display;
  return {
    resourceId: 'local_collection',
    version: 'snapshot_0',
    systemPropertyDescriptors: [
      { key: 'raw key', insertMode: 1, valueDisplay: '只读历史信息' },
      ...form.inputs.map((input) => ({ key: input.key, insertMode: 2, valueDisplay: input.value })),
    ],
    customPropertyDescriptors: [
      ...form.properties.map((p) => ({
        key: p.key,
        name: p.name,
        type: 'readonlyText',
        defaultValue: p.value,
        remark: p.description,
      })),
      ...form.options.map((o) => ({
        key: o.key,
        name: o.name,
        type: o.kind === 'input' ? 'editableText' : 'select',
        defaultValue: o.kind === 'input' ? o.value : o.values[0],
        ...(o.kind === 'select' ? { candidateItems: copy(o.values) } : {}),
        remark: o.description,
      })),
    ],
    description: form.description,
    dependencies: copy(form.dependencies),
    authExcludedItems: publishedAuth(name),
    catalogueProperty: {
      collection_sort_list: `collection_sort_${d.sort}`,
      collection_item_title: 'collection_item_title_sn',
      collection_item_no_display: 'collection_item_no_display_hide',
      collection_item_image_display: 'collection_item_image_display_hide',
      collection_item_descr_display: 'collection_item_descr_display_hide',
      collection_view: 'collection_view_card',
    },
  };
}
export function formFixture(name) {
  const spec = formSpec(name),
    rules = spec.rules ?? baseRules();
  const target = {
    resourceId: 'local_collection',
    resourceName: 'alice/collection',
    resourceTitle: 'Local recovery',
    userId: 7,
    subjectType: 4,
    resourceTypeCode: 'CT001',
    status: 0,
    latestVersion: spec.fixture === 'unpublished' ? '' : 'snapshot_0',
    rssSource: 'no',
  };
  const tree = [
    { code: 'CT_PARENT', name: '合集', status: 1, subjectType: 4, isTerminate: false, children: [copy(rules.type)] },
  ];
  const metadata = copy(rules.metadata),
    definition = copy(rules.definition);
  if (spec.metadataFault === 'duplicate-key') metadata.push(copy(metadata[1]));
  if (spec.metadataFault === 'bad-mode') metadata[1].insertMode = 3;
  if (spec.metadataFault === 'definition-key') definition.key = 'wrong_field';
  if (spec.metadataFault === 'format-99') definition.format = 99;
  return {
    target,
    tree,
    type: copy(rules.type),
    metadata:
      spec.metadataFault === 'failed-envelope'
        ? { ret: 1, errCode: 0, data: { metaInfoArray: metadata } }
        : formOk(spec.metadataFault === 'missing-list' ? {} : { metaInfoArray: metadata }),
    definition: formOk(definition),
    ...(spec.operation === 'pull-show' && spec.fixture !== 'unpublished' ? { version: publishedDto(name) } : {}),
    protected: {
      catalogue: [{ itemId: 'untouched' }],
      policies: [{ policyId: 'untouched' }],
      consoleDraft: 'must not be queried',
    },
  };
}
export function formStageCommands(name) {
  const spec = formSpec(name);
  return [
    { kind: 'main', argv: formCommand(spec) },
    ...(spec.operation === 'pull-show'
      ? [{ kind: 'show', argv: ['collection', 'form', 'show', '--resource', 'file:1.json', '--env', 'dev', '--json'] }]
      : []),
  ];
}
export function formExpectedStdout(name, kind) {
  const spec = formSpec(name);
  if (kind === 'main' && spec.operation === 'pull-show') return '已写出 export.form.json，并刷新本地合集表单操作稿\n';
  if (spec.expected.status !== 0) return null;
  return json(expectedWorkingForm(name));
}
export function formExpectedRequestStages(name) {
  const spec = formSpec(name),
    f = formFixture(name);
  const response = (route) =>
    route === wire.target
      ? formOk(f.target)
      : route === wire.tree
        ? formOk(f.tree)
        : route === wire.type
          ? formOk(f.type)
          : route === wire.metadata
            ? f.metadata
            : route === wire.definition
              ? f.definition
              : formOk(f.version);
  return plannedWireStages(spec).map((stage) =>
    stage.map((route) => ({ method: 'GET', path: route, body: null, response: response(route) })),
  );
}
export function formRouteAllowed(method, raw) {
  if (
    method !== 'GET' ||
    typeof raw !== 'string' ||
    !raw.startsWith('/') ||
    raw.startsWith('//') ||
    /[\p{Cc}\p{Cf}\\]/u.test(raw)
  )
    return false;
  const url = new URL(raw, 'https://api.devfreelog.com');
  if (url.origin !== 'https://api.devfreelog.com' || url.hash) return false;
  return Object.values(wire).some((route) => {
    const approved = new URL(route, 'https://api.devfreelog.com');
    return approved.pathname === url.pathname && equal([...approved.searchParams].sort(), [...url.searchParams].sort());
  });
}
const check = (condition, reason) => {
  if (!condition) throw new Error(reason);
};
const iso = (value) =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const absolute = (value) => typeof value === 'string' && path.isAbsolute(value) && path.resolve(value) === value;
const within = (value, stage) => iso(value) && stage.startedAt <= value && value <= stage.finishedAt;
function normalized(request) {
  const url = new URL(request.path, 'https://api.devfreelog.com');
  check(formRouteAllowed(request.method, request.path), 'Unapproved form wire.');
  return {
    method: request.method,
    path: url.pathname,
    query: [...url.searchParams].sort(),
    body: request.body,
    response: request.response,
  };
}
export function validateCollectionFormScenario(scene, name, observed) {
  const spec = formSpec(name),
    commands = formStageCommands(name);
  check(
    scene?.name === name &&
      absolute(scene.cwd) &&
      absolute(scene.controls) &&
      scene.cwd !== scene.controls &&
      path.dirname(scene.cwd) === path.dirname(scene.controls) &&
      path.basename(scene.cwd).startsWith('freelog-collection-recovery-work-') &&
      path.basename(scene.controls).startsWith('freelog-collection-recovery-controls-'),
    'Owned form scene differs.',
  );
  check(
    equal(scene.candidate, { runId: observed.runId, cliBin: observed.cliBin, binSha256: observed.binSha256 }),
    'Form raw candidate binding differs.',
  );
  check(
    equal(scene.before, formInitialEntries(name)) &&
      equal(scene.homeBefore, []) &&
      equal(scene.homeAfter, []) &&
      equal(scene.remoteBefore, formFixture(name)) &&
      equal(scene.remoteAfter, scene.remoteBefore) &&
      equal(scene.apparatusErrors, []),
    'Complete initial/home/remote state differs.',
  );
  check(Array.isArray(scene.stages) && scene.stages.length === commands.length, 'Missing actual form command stage.');
  let previous = observed.startedAt;
  const traces = [];
  for (const [index, command] of commands.entries()) {
    const stage = scene.stages[index],
      result = stage.result;
    check(
      stage.kind === command.kind &&
        equal(stage.argv, command.argv) &&
        Number.isSafeInteger(stage.childPid) &&
        stage.childPid > 0 &&
        iso(stage.startedAt) &&
        iso(stage.finishedAt) &&
        previous <= stage.startedAt &&
        stage.startedAt <= stage.finishedAt &&
        stage.finishedAt <= observed.finishedAt,
      'Actual form process/window differs.',
    );
    previous = stage.finishedAt;
    check(
      result?.status === (spec.expected.status === 0 ? 0 : expectedCliExit(spec.expected.code)) &&
        result.signal === null &&
        result.error === null &&
        result.timedOut === false &&
        result.stderr === '',
      'Form process failed unexpectedly.',
    );
    if (spec.expected.status === 0)
      check(result.stdout === formExpectedStdout(name, command.kind), 'Exact full form output differs.');
    else {
      const output = JSON.parse(result.stdout);
      const expected = expectedCliError(spec.expected.code, '');
      check(
        equal(Object.keys(output).sort(), ['category', 'code', 'message', 'outcome']) &&
          output.code === spec.expected.code &&
          output.category === expected.category &&
          output.outcome === expected.outcome &&
          typeof output.message === 'string' &&
          output.message.length > 0,
        'Form controlled error differs.',
      );
    }
    check(typeof stage.trace === 'string' && stage.trace.endsWith('\n'), 'Form trace missing.');
    const trace = stage.trace.trim().split('\n').map(JSON.parse);
    check(
      trace.every(
        (row) =>
          row.schemaVersion === 1 &&
          ['ready', 'finished', 'request', 'keyring-replaced', 'keyring-get'].includes(row.event),
      ) &&
        trace.filter((row) => row.event === 'keyring-replaced').length >= 1 &&
        trace.filter((row) => row.event === 'ready' && row.guard === 'collection-form-local-v1').length === 1 &&
        trace.filter((row) => row.event === 'finished').length === 1 &&
        trace.at(-1).event === 'finished' &&
        equal(trace.find((row) => row.event === 'ready').terminal, { stdin: false, stdout: false, stderr: false }),
      'Form isolation/pipe trace differs.',
    );
    traces.push(...trace.filter((row) => row.event === 'request').map(({ method, path }) => ({ method, path })));
  }
  const expectedRequests = formExpectedRequestStages(name);
  let offset = 0;
  check(
    Array.isArray(scene.requests) && scene.requests.length === expectedRequests.flat().length,
    'Form wire count differs.',
  );
  for (const stage of expectedRequests) {
    const sort = (list) => list.map(normalized).sort((a, b) => a.path.localeCompare(b.path));
    check(
      equal(sort(scene.requests.slice(offset, offset + stage.length)), sort(stage)),
      'Form exact wire stage/response differs.',
    );
    offset += stage.length;
  }
  check(
    equal(
      traces,
      scene.requests.map(({ method, path }) => ({ method, path })),
    ),
    'Form trace/server wire differs.',
  );
  const expected = formInitialEntries(name);
  if (spec.expected.status === 0) {
    const entry = scene.after.find((row) => row.path === formDraftPath),
      actual = JSON.parse(Buffer.from(entry.bytes, 'base64'));
    const draft = initialFormDraft();
    if (spec.operation === 'edit') {
      check(within(actual.updatedAt, scene.stages[0]), 'Edit timestamp outside actual process.');
      draft.form = expectedWorkingForm(name);
      draft.updatedAt = actual.updatedAt;
    } else {
      check(
        actual.createdAt === actual.updatedAt && within(actual.createdAt, scene.stages[0]),
        'Pull timestamp outside actual process.',
      );
      draft.baseline = publishedForm(name);
      draft.form = expectedWorkingForm(name);
      draft.publishedBaselineFingerprint = formHash(JSON.stringify(draft.baseline));
      draft.authExcludedItems = publishedAuth(name);
      draft.authState = 'known-empty';
      draft.createdAt = actual.createdAt;
      draft.updatedAt = actual.updatedAt;
      expected.push({ path: 'export.form.json', kind: 'file', bytes: bytes(draft.form) });
    }
    expected.find((row) => row.path === formDraftPath).bytes = bytes(draft);
  }
  expected.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  check(equal(scene.after, expected), 'Complete form bytes/baseline/auth/other identity differ.');
}
export function evaluateCollectionForm(observed) {
  const assertions = [],
    add = (id, action) => {
      try {
        action();
        assertions.push({ id, passed: true, expected: true, actual: true });
      } catch (error) {
        assertions.push({ id, passed: false, expected: true, actual: false, reason: error.message });
      }
    };
  add('installed-form-binding', () =>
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
        isSupportedNodeVersion(observed.nodeVersion) &&
        iso(observed.startedAt) &&
        iso(observed.finishedAt) &&
        observed.startedAt <= observed.finishedAt &&
        Date.parse(observed.finishedAt) <= Date.now() &&
        equal(observed.apparatusErrors, []) &&
        equal(
          observed.scenarios?.map((row) => row.name),
          formNames,
        ) &&
        new Set(observed.scenarios.map((row) => row.cwd)).size === formNames.length &&
        new Set(observed.scenarios.map((row) => row.controls)).size === formNames.length,
      'Form installed binding/matrix differs.',
    ),
  );
  for (const [index, spec] of formManifest.entries())
    add(`form-${spec.id}`, () => validateCollectionFormScenario(observed?.scenarios?.[index], spec.name, observed));
  const status = assertions.every((row) => row.passed) ? 'PASS' : 'FAIL';
  return {
    id: collectionFormCases[0].id,
    status,
    assertions,
    observations: observed,
    ...(status === 'FAIL'
      ? {
          reason: assertions
            .filter((row) => !row.passed)
            .map((row) => `${row.id}: ${row.reason}`)
            .join('; '),
        }
      : {}),
  };
}
export function validateCollectionFormFiles(observed) {
  check(absolute(observed?.evidenceDir) && Array.isArray(observed.scenarios), 'Missing form raw binding.');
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
      'Unsafe form raw evidence.',
    );
    seen.add(file);
    const original = readFileSync(file);
    check(
      formHash(original) === evidenceRef.sha256 && equal(JSON.parse(original.toString('utf8')), raw),
      'Form raw hash/content differs.',
    );
  }
  check(seen.size === formNames.length, 'Missing/duplicate form raw files.');
}

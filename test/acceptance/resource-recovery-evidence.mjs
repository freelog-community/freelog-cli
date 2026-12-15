/** S18 source-fixed single-resource recovery observations; never real-dev coverage. */
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { isSupportedNodeVersion } from '../../packages/cli/src/core/nodeVersion.mjs';
import { isDeepStrictEqual as equal } from 'node:util';
import { expectedCliError, expectedCliExit } from './cli-failure-expectations.mjs';

export const resourceRecoveryId = 'RESOURCE.RECOVERY.INSTALLED_MATRIX';
export const resourceRecoveryTarget = 'local_resource';
export const resourceRecoveryScenarios = Object.freeze([
  'no-marker',
  'no-marker-apply',
  'prepared-inspect',
  'prepared-no-yes',
  'prepared-apply',
  'sending-inspect',
  'sending-no-yes',
  'sending-apply',
  'changed-draft',
  'broken-draft',
  'no-draft',
  'legacy-v1',
  'legacy-v2',
  'wrong-sha',
  'wrong-version',
  'wrong-resource',
  'missing-version-id',
  'missing-version',
  'bad-version-container',
  'wrong-owner',
  'wrong-info-id',
  'info-failure',
  'version-failure',
  'info-business-failure',
  'version-business-failure',
  'missing-owner',
  'info-container',
  'version-missing-sha',
  'info-null-data-top-identity',
  'version-null-data-top-identity',
  'inspect-wrong-sha',
  'inspect-missing-version',
  'inspect-wrong-version',
  'frozen-success',
  'draft-changed-during-query',
  'marker-replaced-during-query',
  'identity-replaced-during-query',
  'readonly-txn',
  'readonly-bad-txn',
  'readonly-live-lock',
  'prepared-no-yes-txn',
  'wrong-env',
  'invalid-marker',
]);
const assertionIds = Object.freeze([
  'installed-run-binding',
  ...resourceRecoveryScenarios.map((name) => `recovery-${name}`),
]);
export const resourceRecoveryCases = Object.freeze([
  Object.freeze({
    id: resourceRecoveryId,
    kind: 'product-case',
    required: true,
    parentRule: 'RESOURCE.MANAGEMENT_MATRIX',
    script: 'verify-resource-recovery.mjs',
    assertionIds,
    title: 'Installed single-resource recovery: exact version/SHA, local byte ownership and no replay',
    layer: 'installed-candidate/local-loopback/not-real-dev',
    inputClass: 'S18 fixed recovery restart/inspection/application boundaries',
    preconditions: [
      'Fixed installed bin; isolated synthetic owner/keyring and source-fixed loopback routes only.',
      'Each scenario starts from a fresh owned workspace; no real resource or credential is used.',
    ],
    action: [
      'Inspect or explicitly apply one synthetic pending submission without replaying any version POST.',
      'Compare exact argv, process/stdout, GET requests, complete work/home bytes and original per-scenario evidence.',
    ],
    forbiddenSideEffects: [
      'real dev/prod/node requests',
      'contract signing/payment',
      'native keyring access',
      'any remote mutation or POST replay',
      'failed or unresolved workspace deletion',
    ],
    designRefs: [
      {
        path: 'packages/cli/engineering/产品设计/ARCHITECTURE/02-本地状态.md',
        section: '2.1 一致性与恢复：prepared/sending、v3摘要、保留后来新稿与只读恢复',
      },
      { path: 'packages/cli/engineering/产品设计/COMMANDS.md', section: 'resource recover --apply --yes' },
    ],
  }),
]);
export const resourceRecoveryHash = (value) => createHash('sha256').update(value).digest('hex');
export const resourceRecoveryJson = (value) => `${JSON.stringify(value, null, 2)}\n`;
const markerPath = '.freelog/.pending-operation.json',
  draftPath = '.freelog/1.version.json',
  identityPath = '.freelog/1.json';
const text = resourceRecoveryJson;
const parse = (value) => {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};
const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const iso = (value) =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const absolute = (value) => typeof value === 'string' && path.isAbsolute(value) && path.resolve(value) === value;
const ensure = (condition, message) => {
  if (!condition) throw new Error(message);
};

export function resourceRecoveryCommand(name) {
  ensure(resourceRecoveryScenarios.includes(name), 'Unknown single-resource recovery scenario.');
  const readonly = [
    'no-marker',
    'prepared-inspect',
    'sending-inspect',
    'readonly-txn',
    'readonly-bad-txn',
    'readonly-live-lock',
    'inspect-wrong-sha',
    'inspect-missing-version',
    'inspect-wrong-version',
  ].includes(name);
  const noYes = ['prepared-no-yes', 'sending-no-yes', 'prepared-no-yes-txn'].includes(name);
  return [
    'resource',
    'recover',
    ...(readonly ? [] : ['--apply']),
    ...(!readonly && !noYes ? ['--yes'] : []),
    '--env',
    'dev',
    '--json',
  ];
}

/** Fixed nonempty draft deliberately includes every preserved form category. */
export function resourceRecoveryFixture(name, ownerPid = 1) {
  ensure(resourceRecoveryScenarios.includes(name), 'Unknown single-resource recovery fixture.');
  const identity = {
    schemaVersion: 1,
    subject: 'resource',
    resourceId: resourceRecoveryTarget,
    resourceName: 'alice/recovery',
    name: 'recovery',
    title: 'Recovery resource',
    typeCode: 'RT005001',
    filePath: 'artifact.bin',
    env: 'dev',
  };
  const draft = {
    schemaVersion: 1,
    draftKind: 'update',
    resourceId: resourceRecoveryTarget,
    resourceTypeCode: 'RT005001',
    fromVersion: '1.0.0',
    fileSha1: 'a'.repeat(40),
    filename: 'artifact.bin',
    analyzedSha1: 'a'.repeat(40),
    description: 'Original description',
    inputAttrs: [{ key: 'artist', value: 'Original artist' }],
    orphanedInputAttrs: [],
    customPropertyDescriptors: [
      {
        key: 'author',
        name: 'Author',
        type: 'readonlyText',
        defaultValue: 'Original author',
        remark: 'Original remark',
      },
      { key: 'options_text', name: 'Text', type: 'editableText', defaultValue: '', remark: 'Text remark' },
      {
        key: 'options_select',
        name: 'Select',
        type: 'select',
        defaultValue: 'first',
        candidateItems: ['first', 'second'],
        remark: 'Select remark',
      },
    ],
    dependencies: [{ resourceId: 'dependency_readonly', versionRange: '^1.0.0' }],
    baseUpcastResources: [],
    authExcludedItems: [],
  };
  const marker = {
    schemaVersion: 3,
    operationId: '123e4567-e89b-42d3-a456-426614174000',
    kind: 'version-submit',
    resourceN: 1,
    resourceId: resourceRecoveryTarget,
    env: 'dev',
    version: '1.1.0',
    fileSha1: 'a'.repeat(40),
    createdAt: '2026-10-25T00:00:00.000Z',
    state: name.startsWith('prepared-') ? 'prepared' : 'sending',
    draftSha256: resourceRecoveryHash(text(draft)),
  };
  if (name === 'legacy-v1') {
    marker.schemaVersion = 1;
    delete marker.state;
    delete marker.draftSha256;
  }
  if (name === 'legacy-v2') {
    marker.schemaVersion = 2;
    delete marker.draftSha256;
  }
  if (name === 'wrong-env') marker.env = 'test';
  const files = {
    [identityPath]: text(identity),
    [draftPath]: text(draft),
    [markerPath]: text(marker),
    '.freelog/.sequence': '1\n',
    '.freelog/auth': text({
      schemaVersion: 1,
      credentialKey: 'v1/dev/7',
      env: 'dev',
      userId: 7,
      username: 'alice',
      createdAt: '2026-10-25T00:00:00.000Z',
    }),
    'artifact.bin': 'isolated artifact bytes\n',
    'keep.txt': 'untouched sibling\n',
  };
  if (name.startsWith('no-marker')) delete files[markerPath];
  if (name === 'changed-draft') files[draftPath] += '\n';
  if (name === 'broken-draft') files[draftPath] = '{later invalid JSON\n';
  if (name === 'no-draft') delete files[draftPath];
  if (name === 'invalid-marker') files[markerPath] = '{invalid marker\n';
  if (name.includes('txn')) {
    const after = text({ ...identity, title: 'Future transaction title' });
    files['.freelog/.txn.json'] =
      name === 'readonly-bad-txn'
        ? '{invalid transaction\n'
        : text({
            schemaVersion: 1,
            entries: [
              {
                path: '1.json',
                before: files[identityPath],
                beforeSha256: resourceRecoveryHash(files[identityPath]),
                after,
                afterSha256: resourceRecoveryHash(after),
              },
            ],
          });
  }
  if (name === 'readonly-live-lock')
    files['.freelog/.lock'] = text({
      pid: ownerPid,
      startedAt: '2026-10-25T00:00:00.000Z',
      command: 'synthetic-active-writer',
    });
  return { identity, draft, marker, files };
}

/** Only exact SDK read routes can reach loopback; no write method is ever forwarded. */
export function resourceRecoveryRouteAllowed(method, rawPath) {
  return (
    method === 'GET' &&
    [`/v2/resources/${resourceRecoveryTarget}`, `/v2/resources/${resourceRecoveryTarget}/versions/1.1.0`].includes(
      rawPath,
    )
  );
}
export function resourceRecoveryExternalChanges(name) {
  const f = resourceRecoveryFixture(name);
  if (name === 'draft-changed-during-query') return { [draftPath]: `${text(f.draft)}\n` };
  if (name === 'marker-replaced-during-query')
    return { [markerPath]: text({ ...f.marker, operationId: '123e4567-e89b-42d3-a456-426614174001' }) };
  if (name === 'identity-replaced-during-query')
    return {
      [identityPath]: text({
        ...f.identity,
        resourceId: 'replacement_resource',
        resourceName: 'alice/replacement',
        name: 'replacement',
      }),
    };
  return {};
}
function snapshotFiles(files) {
  return [
    { path: '.freelog', kind: 'directory' },
    { path: 'empty-dir', kind: 'directory' },
    ...Object.entries(files).map(([file, bytes]) => ({
      path: file,
      kind: 'file',
      bytes: Buffer.from(bytes).toString('base64'),
    })),
  ].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
export function resourceRecoveryBefore(name, ownerPid) {
  return snapshotFiles(resourceRecoveryFixture(name, ownerPid).files);
}
const errors = {
  RECOVER_APPLY_NEED_YES: '应用恢复会清理未决记录。请沿用原工作目录，并同时传 --apply --yes',
  RECOVER_NOT_OWNER: '只能修改自己的资源',
  RECOVER_RESOURCE_INFO_INVALID: '平台详情缺少或不匹配 resourceId，拒绝写入',
  PENDING_OPERATION_LOCAL_MISMATCH: '未决操作与当前 N.json 身份或环境不一致，拒绝猜测清理',
  PENDING_OPERATION_ENV_MISMATCH: '未决操作属于 test 环境，本次是 dev。请使用原环境恢复。',
  PENDING_OPERATION_INVALID: '未决远端操作记录无效，请先备份 .freelog 后处理',
  LOCAL_TXN_CONFLICT: '本地事务与 .pending-operation.json 冲突，拒绝猜测覆盖',
  PLATFORM_SERVICE_ERROR: '平台服务暂时异常；如已提交写入，请先核对结果，勿重复执行',
};
export function resourceRecoveryExpected(name, ownerPid = 1) {
  const f = resourceRecoveryFixture(name, ownerPid),
    after = { ...f.files, ...resourceRecoveryExternalChanges(name) };
  let code, message, output;
  const target = `${resourceRecoveryTarget} 1.1.0`;
  if (name.startsWith('no-marker')) output = '没有结果未知的远端操作';
  else if (name === 'prepared-inspect')
    output = `尚未发送：${target} 的提交请求尚未允许发出；工作稿已保留。沿用原工作目录，再执行 resource recover --apply --yes 清理记录`;
  else if (name === 'prepared-apply') {
    delete after[markerPath];
    output = `已完成恢复：${target} 的未决记录已清理，工作稿已保留`;
  } else if (['prepared-no-yes', 'prepared-no-yes-txn', 'sending-no-yes'].includes(name))
    code = 'RECOVER_APPLY_NEED_YES';
  else if (name === 'wrong-env') code = 'PENDING_OPERATION_ENV_MISMATCH';
  else if (name === 'invalid-marker') code = 'PENDING_OPERATION_INVALID';
  else if (name === 'wrong-owner') code = 'RECOVER_NOT_OWNER';
  else if (name === 'wrong-info-id') code = 'RECOVER_RESOURCE_INFO_INVALID';
  else if (name === 'info-business-failure') {
    code = 'RECOVER_RESOURCE_INFO_INVALID';
    message = '平台未返回成功的资源详情，无法核验未决提交';
  } else if (name === 'info-container') code = 'RECOVER_RESOURCE_INFO_INVALID';
  else if (name === 'info-null-data-top-identity') code = 'RECOVER_RESOURCE_INFO_INVALID';
  else if (name === 'missing-owner') {
    code = 'RECOVER_RESOURCE_INFO_INVALID';
    message = '平台详情缺少资源 owner，拒绝写入';
  } else if (name === 'version-business-failure') {
    code = 'RECOVER_NOT_CONFIRMED';
    message = '平台未返回成功的版本详情，无法确认未决提交';
  } else if (['info-failure', 'version-failure'].includes(name)) code = 'PLATFORM_SERVICE_ERROR';
  else if (name === 'identity-replaced-during-query') code = 'PENDING_OPERATION_LOCAL_MISMATCH';
  else if (name === 'marker-replaced-during-query') code = 'LOCAL_TXN_CONFLICT';
  else if (
    [
      'wrong-sha',
      'wrong-version',
      'wrong-resource',
      'missing-version-id',
      'missing-version',
      'bad-version-container',
      'version-missing-sha',
      'version-null-data-top-identity',
    ].includes(name)
  ) {
    code = 'RECOVER_NOT_CONFIRMED';
    message =
      name === 'wrong-sha'
        ? '线上目标版本的文件 SHA 不匹配，不能应用恢复'
        : [
              'missing-version',
              'bad-version-container',
              'version-missing-sha',
              'version-null-data-top-identity',
            ].includes(name)
          ? '线上尚未证明目标版本存在，不能应用恢复'
          : '线上版本详情身份缺失或与未决记录不一致，不能应用恢复';
  } else if (name === 'inspect-wrong-sha') {
    output = '冲突：线上 1.1.0 的文件 SHA 与未决记录不同；已保留工作稿和未决记录，切勿重复提交';
  } else if (name === 'inspect-missing-version') {
    output = `未确认：线上详情尚未证明 ${resourceRecoveryTarget} 的版本 1.1.0 及文件 SHA；已保留工作稿和未决记录，切勿重复提交`;
  } else if (name === 'inspect-wrong-version') {
    output = '冲突：线上版本详情无法证明属于目标资源及版本；已保留工作稿和未决记录，切勿重复提交';
  } else if (['sending-inspect', 'readonly-txn', 'readonly-bad-txn', 'readonly-live-lock'].includes(name)) {
    output = `已确认：${target} 已以相同 SHA 提交。将清理本次未变工作稿。沿用原工作目录，再执行 resource recover --apply --yes 收尾`;
  } else {
    delete after[markerPath];
    if (['changed-draft', 'broken-draft', 'legacy-v1', 'legacy-v2', 'draft-changed-during-query'].includes(name))
      output = `已完成恢复：${target} 的未决记录已清理，工作稿已保留（已变化或旧记录无法证明未变）；请检查后准备下一版`;
    else if (name === 'no-draft') output = `已完成恢复：${target} 的未决记录已清理，本地已无工作稿`;
    else {
      delete after[draftPath];
      output = `已完成恢复：${target} 的本地工作稿和未决记录已清理`;
    }
  }
  const noReads =
    name.startsWith('no-marker') ||
    name.startsWith('prepared-') ||
    ['sending-no-yes', 'wrong-env', 'invalid-marker'].includes(name);
  const requests = noReads
    ? []
    : [
        { method: 'GET', path: `/v2/resources/${resourceRecoveryTarget}`, body: null },
        ...([
          'wrong-owner',
          'wrong-info-id',
          'info-failure',
          'info-business-failure',
          'info-container',
          'missing-owner',
          'info-null-data-top-identity',
        ].includes(name)
          ? []
          : [{ method: 'GET', path: `/v2/resources/${resourceRecoveryTarget}/versions/1.1.0`, body: null }]),
      ];
  return {
    argv: resourceRecoveryCommand(name),
    before: snapshotFiles(f.files),
    after: snapshotFiles(after),
    requests,
    result: {
      status: code ? expectedCliExit(code) : 0,
      signal: null,
      error: null,
      timedOut: false,
      stderr: '',
      stdout: code ? `${JSON.stringify(expectedCliError(code, message ?? errors[code]))}\n` : `${output}\n`,
    },
  };
}

function validateScenario(scene, name, observed) {
  const expected = resourceRecoveryExpected(name, observed.ownerPid);
  ensure(
    plain(scene) &&
      scene.name === name &&
      absolute(scene.cwd) &&
      absolute(scene.controls) &&
      iso(scene.startedAt) &&
      iso(scene.finishedAt) &&
      Date.parse(scene.startedAt) >= Date.parse(observed.startedAt) &&
      Date.parse(scene.finishedAt) <= Date.parse(observed.finishedAt) &&
      Date.parse(scene.finishedAt) >= Date.parse(scene.startedAt),
    'Missing/bad scenario binding.',
  );
  ensure(equal(scene.argv, expected.argv), 'Recovery argv differs from the source-fixed command.');
  ensure(
    equal(scene.before, expected.before) && equal(scene.after, expected.after),
    'Recovery workspace bytes differ.',
  );
  ensure(equal(scene.homeBefore, []) && equal(scene.homeAfter, []), 'Recovery changed isolated home.');
  ensure(
    equal(scene.requests, expected.requests) && equal(scene.errors, []),
    'Recovery SDK requests differ or a remote write was attempted.',
  );
  ensure(equal(scene.externalChanges, resourceRecoveryExternalChanges(name)), 'External mutation record differs.');
  ensure(equal(scene.result, expected.result), 'Recovery exact stdout/process outcome differs.');
  ensure(Number.isSafeInteger(scene.childPid) && scene.childPid > 0, 'Missing actual recovery child PID.');
  const trace = scene.trace;
  ensure(
    Array.isArray(trace) &&
      trace.every(
        (event) =>
          plain(event) &&
          event.schemaVersion === 1 &&
          ['keyring-replaced', 'keyring-get', 'ready', 'request', 'finished'].includes(event.event),
      ),
    'Recovery IO guard reported forbidden activity.',
  );
  ensure(
    trace.filter((event) => event.event === 'ready').length === 1 &&
      trace.filter((event) => event.event === 'finished').length === 1 &&
      trace.at(-1).event === 'finished',
    'Recovery guards did not completely execute.',
  );
  ensure(
    equal(
      trace
        .filter((event) => event.event === 'request')
        .map(({ method, path: route }) => ({ method, path: route, body: null })),
      expected.requests,
    ),
    'Transport and server observations differ.',
  );
  if (!expected.requests.length)
    ensure(!trace.some((event) => event.event === 'keyring-get'), 'Local-only recovery read credentials.');
  else
    ensure(
      trace.some((event) => event.event === 'keyring-get'),
      'Remote recovery did not read the synthetic credential.',
    );
}
export function evaluateResourceRecovery(observed) {
  const assertions = [];
  const add = (id, expected, actual, check) => {
    let reason;
    try {
      check();
    } catch (error) {
      reason = error.message;
    }
    const passed = !reason && equal(expected, actual);
    assertions.push({
      id,
      passed,
      expected,
      actual,
      ...(!passed ? { reason: reason ?? 'Source-fixed exact observations differ.' } : {}),
    });
  };
  add(
    'installed-run-binding',
    {
      candidateMode: true,
      packageName: '@freelog/cli',
      scenarioNames: resourceRecoveryScenarios,
      apparatusErrors: [],
    },
    {
      candidateMode: observed?.candidateMode ?? null,
      packageName: observed?.packageName ?? null,
      scenarioNames: observed?.scenarios?.map((scene) => scene.name) ?? null,
      apparatusErrors: observed?.apparatusErrors ?? null,
    },
    () =>
      ensure(
        plain(observed) &&
          /^[A-Za-z0-9-]{1,80}$/u.test(observed.runId ?? '') &&
          absolute(observed.cliBin) &&
          /^[a-f0-9]{64}$/u.test(observed.binSha256 ?? '') &&
          observed.candidateMode === true &&
          observed.cliBin.endsWith(path.join('node_modules', '@freelog', 'cli', 'dist', 'bin', 'index.js')) &&
          typeof observed.version === 'string' &&
          observed.version.length > 0 &&
          ['win32', 'darwin', 'linux'].includes(observed.platform) &&
          /^v(?:22|24)\./u.test(observed.nodeVersion ?? '') &&
          isSupportedNodeVersion(observed.nodeVersion) &&
          Number.isSafeInteger(observed.ownerPid) &&
          observed.ownerPid > 0 &&
          absolute(observed.evidenceDir) &&
          iso(observed.startedAt) &&
          iso(observed.finishedAt) &&
          Date.parse(observed.startedAt) <= Date.parse(observed.finishedAt) &&
          Date.parse(observed.finishedAt) <= Date.now() &&
          equal(observed.apparatusErrors, []) &&
          Array.isArray(observed.scenarios) &&
          equal(
            observed.scenarios.map((scene) => scene.name),
            resourceRecoveryScenarios,
          ),
        'Installed source/scenario binding differs.',
      ),
  );
  for (const [index, name] of resourceRecoveryScenarios.entries()) {
    const expected = resourceRecoveryExpected(name, observed?.ownerPid),
      scene = observed?.scenarios?.[index];
    const keys = ['argv', 'before', 'after', 'requests', 'result'];
    const expectedValues = {
      ...Object.fromEntries(keys.map((key) => [key, expected[key]])),
      homeBefore: [],
      homeAfter: [],
      externalChanges: resourceRecoveryExternalChanges(name),
      errors: [],
    };
    const actualValues = Object.fromEntries(Object.keys(expectedValues).map((key) => [key, scene?.[key] ?? null]));
    add(`recovery-${name}`, expectedValues, actualValues, () => validateScenario(scene, name, observed));
  }
  const passed = assertions.every((assertion) => assertion.passed);
  return {
    id: resourceRecoveryId,
    status: passed ? 'PASS' : 'FAIL',
    assertions,
    ...(passed
      ? {}
      : {
          reason: assertions
            .filter((item) => !item.passed)
            .map((item) => `${item.id}: ${item.reason}`)
            .join('; '),
        }),
    observations: observed,
  };
}

/** Full original child evidence must remain bound; outer hashes alone are insufficient. */
export function validateResourceRecoveryFiles(observed) {
  ensure(
    plain(observed) && absolute(observed.evidenceDir) && Array.isArray(observed.scenarios),
    'Missing single-resource raw-file binding.',
  );
  ensure(
    absolute(observed.cliBin) &&
      lstatSync(observed.cliBin).isFile() &&
      !lstatSync(observed.cliBin).isSymbolicLink() &&
      realpathSync(observed.cliBin) === observed.cliBin &&
      resourceRecoveryHash(readFileSync(observed.cliBin)) === observed.binSha256,
    'Single-resource installed bin bytes changed.',
  );
  const seen = new Set();
  for (const scene of observed.scenarios) {
    const { evidenceRef, ...raw } = scene,
      file = evidenceRef?.path;
    const relative = typeof file === 'string' ? path.relative(observed.evidenceDir, file) : '';
    ensure(
      absolute(file) &&
        relative &&
        relative !== '..' &&
        !relative.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(relative) &&
        !seen.has(file) &&
        lstatSync(file).isFile() &&
        !lstatSync(file).isSymbolicLink() &&
        realpathSync(file) === file &&
        lstatSync(file).size <= 1_000_000,
      'Unsafe/missing single-resource recovery raw evidence.',
    );
    seen.add(file);
    const bytes = readFileSync(file);
    ensure(
      resourceRecoveryHash(bytes) === evidenceRef.sha256 && equal(parse(bytes.toString('utf8')), raw),
      'Single-resource recovery raw evidence changed.',
    );
  }
  ensure(seen.size === resourceRecoveryScenarios.length, 'Missing/duplicate single-resource recovery raw evidence.');
}

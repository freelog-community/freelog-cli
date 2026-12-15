/** B4 fixed local installed observations. Synthetic controls are never real-dev or release approval. */
import { createHash } from 'node:crypto';
import { readFileSync, lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { isSupportedNodeVersion } from '../../packages/cli/src/core/nodeVersion.mjs';
import { isDeepStrictEqual as equal } from 'node:util';
import { expectedCliError, expectedCliExit } from './cli-failure-expectations.mjs';

export const managementMatrixId = 'RESOURCE.MANAGEMENT.INSTALLED_MATRIX';
export const managementTargets = Object.freeze(['local_resource', 'second_resource']);
export const managementMatrixScenarios = Object.freeze([
  'listing-title',
  'listing-intro-clear',
  'listing-tags-clear',
  'listing-combined',
  'listing-no-change',
  'listing-title-invalid',
  'listing-intro-invalid',
  'listing-tags-duplicate',
  'listing-no-flags',
  'listing-no-yes',
  'listing-foreign',
  'listing-frozen',
  'listing-rss',
  'listing-wrong-readback',
  'listing-changed-sibling',
  'listing-write-failure',
  'listing-bad-envelope',
  'listing-null-top',
  'validate-ready',
  'validate-no-version',
  'validate-no-policy',
  'validate-readonly-txn',
  'online-write',
  'online-idempotent',
  'online-no-policy',
  'online-no-yes',
  'online-readback-mismatch',
  'online-bad-envelope',
  'online-null-top',
  'offline-write',
  'offline-new',
  'offline-idempotent',
  'status-current',
  'status-no-version',
  'status-wrong-id',
  'status-bad-envelope',
  'sync-id',
  'sync-name',
  'sync-artifact',
  'sync-file',
  'sync-partial',
  'sync-all-fail',
  'sync-bad-title',
  'sync-wrong-id',
  'local-list-broken',
  'local-list-duplicate',
  'local-set-id',
  'local-set-name',
  'local-set-artifact',
  'local-set-file',
  'local-set-theme-directory',
  'local-set-empty',
  'local-set-outside',
  'local-set-occupied',
  'local-set-invalid-sibling',
  'local-set-missing-selector',
]);
const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const ensure = (value, message) => {
  if (!value) throw new Error(message);
};
const absolute = (value) => typeof value === 'string' && path.isAbsolute(value) && path.resolve(value) === value;
const iso = (value) =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
export const managementHash = (value) => createHash('sha256').update(value).digest('hex');
export const managementJson = (value) => `${JSON.stringify(value, null, 2)}\n`;
const compact = (value) => `${JSON.stringify(value)}\n`;
export const resourceManagementMatrixCases = Object.freeze([
  Object.freeze({
    id: managementMatrixId,
    kind: 'product-case',
    required: true,
    parentRule: 'RESOURCE.MANAGEMENT_MATRIX',
    script: 'verify-resource-management-matrix.mjs',
    title:
      'Installed resource listing, shelf, inspection, title sync and local diagnostics/anchors: exact requests and state boundaries',
    assertionIds: Object.freeze([
      'installed-run-binding',
      ...managementMatrixScenarios.map((name) => `management-${name}`),
    ]),
    layer: 'installed-candidate/local-loopback/not-real-dev',
    inputClass: 'S05/S14/S16/S17 fixed non-TTY integration classes; scalar boundaries remain in field unit tests',
    preconditions: [
      'Fixed installed CLI and source-fixed loopback transport; isolated synthetic owner and replacement keyring.',
      'Two resource identities and complete drafts in every owned workspace.',
    ],
    action: [
      'Execute each fixed command against fresh local and model remote state.',
      'Recompute complete stdout/process, ordered GET/PUT, remote readback and work/home bytes.',
    ],
    forbiddenSideEffects: [
      'real dev/prod/node access',
      'payment/signing',
      'native keyring',
      'unknown-result retry',
      'mutating non-selected drafts or identity fields',
      'real storage upload',
    ],
    designRefs: [
      {
        path: 'packages/cli/engineering/产品设计/ARCHITECTURE/08-多资源本地状态、选择与产物路径.md',
        section: '3.0/4.1/4.2 query and sync',
      },
      {
        path: 'packages/cli/engineering/产品设计/PHASE/单资源/管理/05-上下架.md',
        section: '1–4 validation, idempotence and exact readback',
      },
      {
        path: 'packages/cli/engineering/产品设计/PHASE/单资源/管理/02-资源信息.md',
        section: 'listing edit and final readback',
      },
      {
        path: 'packages/cli/engineering/产品设计/ARCHITECTURE/02-本地状态.md',
        section: 'identity anchor and local transaction',
      },
      {
        path: 'packages/cli/engineering/产品设计/ARCHITECTURE/06-发行物与压缩.md',
        section: 'artifact anchor is a file or nonempty theme directory',
      },
    ],
  }),
]);

export function managementRemote(name, resourceId = managementTargets[0]) {
  const second = resourceId === managementTargets[1];
  const result = {
    resourceId,
    resourceName: second ? 'alice/two' : 'alice/one',
    resourceTitle: second ? 'Remote two' : 'Remote one',
    resourceTypeCode: 'RT005001',
    subjectType: 1,
    userId: 7,
    intro: 'Original intro',
    tags: ['old'],
    coverImages: ['https://public.invalid/original.png'],
    status: 4,
    latestVersion: '1.0.0',
    policies: [{ policyId: 'policy_one', policyName: 'Original policy', status: 1 }],
  };
  if (['online-idempotent', 'offline-write'].includes(name)) result.status = 1;
  if (name === 'offline-new') result.status = 0;
  if (['validate-no-version', 'status-no-version'].includes(name)) result.latestVersion = '';
  if (['validate-no-policy', 'online-no-policy'].includes(name)) result.policies = [];
  if (name === 'listing-foreign') result.userId = 8;
  if (name === 'listing-frozen') result.status = 2;
  if (name === 'listing-rss') result.feedUrl = 'https://public.invalid/rss';
  if (name === 'status-wrong-id') result.resourceId = 'wrong_resource';
  if (name === 'sync-wrong-id' && second) result.resourceId = 'wrong_resource';
  if (name === 'sync-bad-title' && second) result.resourceTitle = '';
  return result;
}
export function managementCommand(name) {
  ensure(managementMatrixScenarios.includes(name), 'Unknown management scene.');
  if (name.startsWith('local-')) {
    if (name.startsWith('local-list-')) return ['resource', 'list', '--env', 'dev', '--json'];
    const selector =
      {
        'local-set-id': 'id:second_resource',
        'local-set-name': 'name:alice/two',
        'local-set-artifact': 'artifact:artifact-two.bin',
        'local-set-invalid-sibling': 'file:1.json',
      }[name] ?? 'file:2.json';
    const artifact =
      {
        'local-set-theme-directory': 'build',
        'local-set-empty': '',
        'local-set-outside': '../outside.bin',
        'local-set-occupied': 'artifact-one.bin',
      }[name] ?? 'replacement.bin';
    return [
      'version',
      'set',
      ...(name === 'local-set-missing-selector' ? [] : ['--resource', selector]),
      '--artifact',
      artifact,
      '--yes',
      '--env',
      'dev',
      '--json',
    ];
  }
  let argv;
  const listing = {
    'listing-title': ['--title', 'Updated title'],
    'listing-intro-clear': ['--intro', ''],
    'listing-tags-clear': ['--tags', ''],
    'listing-combined': ['--title', 'Updated title', '--intro', 'Updated intro', '--tags', 'new,second'],
    'listing-no-change': ['--title', 'Remote one'],
    'listing-title-invalid': ['--title', ''],
    'listing-intro-invalid': ['--intro', 'x'.repeat(201)],
    'listing-tags-duplicate': ['--tags', 'same,same'],
    'listing-no-flags': [],
  };
  if (name.startsWith('listing-')) argv = ['update', ...(listing[name] ?? ['--title', 'Updated title'])];
  else if (name.startsWith('validate-')) argv = ['validate', '--for', 'online'];
  else if (name.startsWith('online-')) argv = ['online'];
  else if (name.startsWith('offline-')) argv = ['offline'];
  else if (name.startsWith('status-')) argv = ['status'];
  else argv = ['resource', 'sync'];
  const selector = {
    'sync-id': 'id:second_resource',
    'sync-name': 'name:alice/two',
    'sync-artifact': 'artifact:artifact-two.bin',
    'sync-file': 'file:2.json',
    'sync-bad-title': 'file:2.json',
    'sync-wrong-id': 'file:2.json',
  }[name];
  if (selector) argv.push('--resource', selector);
  else if (!name.startsWith('sync-')) argv.push('--resource', 'file:1.json');
  if (!['listing-no-yes', 'online-no-yes'].includes(name)) argv.push('--yes');
  return [...argv, '--env', 'dev', '--json'];
}
function identity(index) {
  return {
    schemaVersion: 1,
    subject: 'resource',
    resourceId: managementTargets[index],
    resourceName: index ? 'alice/two' : 'alice/one',
    name: index ? 'two' : 'one',
    title: index ? 'Cached two' : 'Cached one',
    typeCode: 'RT005001',
    filePath: index ? 'artifact-two.bin' : 'artifact-one.bin',
    env: 'dev',
  };
}
export function managementFixture(name) {
  ensure(managementMatrixScenarios.includes(name), 'Unknown management fixture.');
  const files = {
    '.freelog/.sequence': '2\n',
    '.freelog/auth': managementJson({
      schemaVersion: 1,
      credentialKey: 'v1/dev/7',
      env: 'dev',
      userId: 7,
      username: 'alice',
      createdAt: '2026-10-25T00:00:00.000Z',
    }),
    'artifact-one.bin': 'first bytes\n',
    'artifact-two.bin': 'second bytes\n',
    'keep.txt': 'Untouched sibling\n',
  };
  for (let index = 0; index < 2; index++) {
    files[`.freelog/${index + 1}.json`] = managementJson(identity(index));
    files[`.freelog/${index + 1}.version.json`] = managementJson({
      schemaVersion: 1,
      draftKind: 'update',
      resourceId: managementTargets[index],
      resourceTypeCode: 'RT005001',
      fromVersion: '1.0.0',
      fileSha1: null,
      filename: null,
      analyzedSha1: null,
      description: 'Preserve description',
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
          defaultValue: 'one',
          candidateItems: ['one', 'two'],
          remark: 'Select remark',
        },
      ],
      dependencies: [{ resourceId: 'readonly_dependency', versionRange: '^1.0.0' }],
      baseUpcastResources: [],
      authExcludedItems: [],
    });
  }
  if (name.startsWith('local-')) files['replacement.bin'] = 'Replacement bytes\n';
  if (name === 'local-set-theme-directory') {
    files['.freelog/2.json'] = managementJson({ ...identity(1), typeCode: 'RT001' });
    files['.freelog/2.version.json'] = managementJson({
      ...JSON.parse(files['.freelog/2.version.json']),
      resourceTypeCode: 'RT001',
    });
    files['build/index.html'] = '<html>Owned build</html>\n';
  }
  if (name === 'local-set-invalid-sibling') files['.freelog/2.json'] = '{}\n';
  if (name === 'local-list-duplicate')
    files['.freelog/2.json'] = managementJson({ ...identity(1), filePath: 'artifact-one.bin' });
  if (name === 'local-list-broken') {
    files['.freelog/2.json'] = '{}\n';
    files['.freelog/3.version.json'] = '{}\n';
    files['.freelog/.pending-operation.json'] = '{}\n';
    files['.freelog/index.json'] = '{"legacy":true}\n';
    const before = files['.freelog/1.json'],
      after = managementJson({ ...identity(0), title: 'Future transaction title' });
    files['.freelog/.txn.json'] = managementJson({
      schemaVersion: 1,
      entries: [
        { path: '1.json', before, after, beforeSha256: managementHash(before), afterSha256: managementHash(after) },
      ],
    });
  }
  if (name === 'validate-readonly-txn') {
    const before = files['.freelog/1.json'],
      after = managementJson({ ...identity(0), title: 'Future transaction title' });
    files['.freelog/.txn.json'] = managementJson({
      schemaVersion: 1,
      entries: [
        { path: '1.json', before, after, beforeSha256: managementHash(before), afterSha256: managementHash(after) },
      ],
    });
    files['.freelog/.pending-operation.json'] = managementJson({
      schemaVersion: 2,
      operationId: '123e4567-e89b-42d3-a456-426614174000',
      kind: 'version-submit',
      resourceN: 1,
      resourceId: managementTargets[0],
      env: 'dev',
      version: '1.1.0',
      fileSha1: 'a'.repeat(40),
      createdAt: '2026-10-25T00:00:00.000Z',
      state: 'sending',
    });
  }
  return files;
}
function fileSnapshot(files) {
  const directories = new Set(['.freelog']);
  for (const file of Object.keys(files))
    for (let directory = path.posix.dirname(file); directory !== '.'; directory = path.posix.dirname(directory))
      directories.add(directory);
  return [
    ...[...directories].map((directory) => ({ path: directory, kind: 'directory' })),
    ...Object.entries(files).map(([name, value]) => ({
      path: name,
      kind: 'file',
      bytes: Buffer.from(value).toString('base64'),
    })),
  ].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
export function managementRouteAllowed(method, route) {
  if (typeof route !== 'string' || !route.startsWith('/') || route.startsWith('//') || /[\p{Cc}\p{Cf}\\]/u.test(route))
    return false;
  const url = new URL(route, 'https://api.devfreelog.com');
  if (
    url.origin !== 'https://api.devfreelog.com' ||
    url.hash ||
    !managementTargets.some((id) => url.pathname === `/v2/resources/${id}`)
  )
    return false;
  if (method === 'PUT') return url.search === '';
  if (method !== 'GET') return false;
  return [...url.searchParams].every(
    ([key, value]) =>
      ['isLoadLatestVersionInfo', 'isLoadPolicyInfo'].includes(key) &&
      value === '1' &&
      url.searchParams.getAll(key).length === 1,
  );
}
const errors = {
  RESOURCE_NOT_FOUND: '资源不存在，请检查资源ID',
  UPDATE_TITLE_REQUIRED: '请输入资源标题',
  UPDATE_INTRO_LONG: '简介不能超过200个字符',
  UPDATE_TAG_DUPLICATE: '该标签已添加',
  UPDATE_NO_FLAGS: '请提供修改字段；交互编辑请在终端执行不带 --yes 的 update',
  FORM_NEED_YES: '请加 --yes 确认预览',
  RESOURCE_NOT_OWNER: '只能修改自己的资源',
  RESOURCE_FROZEN: '资源已被冻结，不能修改',
  UPDATE_RSS_READONLY: 'RSS 相关资源当前不支持修改展示信息',
  UPDATE_VERIFY_FAILED: '资源信息写入后读回不一致；请先核对线上资料，勿重复执行。',
  UPDATE_RESULT_UNKNOWN: '资源信息更新结果未知；请先核对线上资料，勿重复执行。',
  ONLINE_NO_VERSION: '上架须已有版本',
  ONLINE_NO_POLICY: '上架须至少一条启用策略',
  SHELF_VERIFY_FAILED: '上下架写入后状态读回不一致；请先核对线上状态，勿重复执行。',
  STATUS_ID_MISMATCH: '平台详情缺少或不匹配 resourceId，无法确认线上现状',
  STATUS_RESPONSE_INVALID: '平台详情响应不是成功信封或缺少有效对象，无法确认线上现状',
  PLATFORM_RESPONSE_INVALID: '平台响应失败或格式无效，无法确认请求结果',
  RESOURCE_WRITE_INFO_INVALID: '平台详情缺少或不匹配 resourceId，拒绝写入',
  FILE_PATH_OUTSIDE_PROJECT: '路径必须落在当前工程里',
  SET_ARTIFACT_OCCUPIED: '产物路径 artifact-one.bin 已被 1.json 占用',
  IDENTITY_INVALID: '身份文件 2.json 无效；本期只支持 schemaVersion=1，请重新 init 或 bind',
  IDENTITY_RESOURCE_REQUIRED:
    '当前工程有多份资源状态；非交互调用请使用 --resource 指定资源。例如：id:local_resource | name:alice/one | artifact:artifact-one.bin | file:1.json；id:second_resource | name:alice/two | artifact:artifact-two.bin | file:2.json',
};
const listingView = (remote) => ({
  resourceName: remote.resourceName,
  title: remote.resourceTitle,
  intro: remote.intro,
  tags: remote.tags,
  coverImages: remote.coverImages,
  status: remote.status,
});
const getRequest = (id, query = '') => ({ method: 'GET', path: `/v2/resources/${id}${query}`, body: null });
const syncFailure = (id, code, message) => ({
  stateFile: id === managementTargets[0] ? '1.json' : '2.json',
  resourceId: id,
  status: 'failed',
  error: { code, message },
});
/** Only the two independent concurrent sync GETs are unordered; keep every original record unchanged. */
export function normalizeManagementRequests(name, requests) {
  return ['sync-partial', 'sync-all-fail'].includes(name) && Array.isArray(requests)
    ? [...requests].sort((a, b) => String(a.path).localeCompare(String(b.path)))
    : requests;
}
export function managementExpected(name) {
  const files = managementFixture(name),
    after = { ...files },
    remoteBefore = Object.fromEntries(managementTargets.map((id) => [id, managementRemote(name, id)])),
    remoteAfter = structuredClone(remoteBefore),
    remote = remoteAfter[managementTargets[0]],
    requests = [];
  const target = managementTargets[0],
    withFlags = '?isLoadLatestVersionInfo=1&isLoadPolicyInfo=1';
  let output,
    code = null,
    status = 0;
  if (name.startsWith('local-')) {
    code =
      {
        'local-set-empty': 'FILE_PATH_OUTSIDE_PROJECT',
        'local-set-outside': 'FILE_PATH_OUTSIDE_PROJECT',
        'local-set-occupied': 'SET_ARTIFACT_OCCUPIED',
        'local-set-invalid-sibling': 'IDENTITY_INVALID',
        'local-set-missing-selector': 'IDENTITY_RESOURCE_REQUIRED',
      }[name] ?? null;
    if (name.startsWith('local-list-')) {
      const broken = name === 'local-list-broken';
      output = [
        '本地状态存在问题（未修改任何文件）：',
        '- 1.json：有效（local_resource，RT005001，artifact-one.bin）',
        ...(!broken ? ['- 2.json：有效（second_resource，RT005001，artifact-one.bin）'] : []),
        '- 1.version.json：有效（update 工作稿）',
        ...(!broken ? ['- 2.version.json：有效（update 工作稿）'] : []),
        ...(broken
          ? [
              '- index.json：历史遗留文件，当前 CLI 不读取、不重建也不自动删除',
              '- .txn.json：存在；下一次持锁业务命令会尝试恢复，诊断命令不会回放',
              '- 2.json [IDENTITY_INVALID]：身份文件 2.json 无效；本期只支持 schemaVersion=1，请重新 init 或 bind',
              '- 2.version.json [DRAFT_IDENTITY_INVALID]：同号 2.json 已损坏，无法核验工作稿',
              '- 3.version.json [DRAFT_ORPHAN]：没有同号 3.json',
              '- .pending-operation.json [PENDING_OPERATION_INVALID]：未决远端操作记录无效，请先备份 .freelog 后处理',
            ]
          : ['- 2.json [IDENTITY_CONFLICT]：与 1.json 使用相同 filePath']),
        '请先备份 .freelog；修复或删除明确无用的完整状态单元后再执行业务命令。',
      ].join('\n');
    } else if (!code) {
      const identity = JSON.parse(files['.freelog/2.json']),
        artifact = name === 'local-set-theme-directory' ? 'build' : 'replacement.bin';
      after['.freelog/2.json'] = managementJson({ ...identity, filePath: artifact });
      output = artifact;
    }
  } else if (name.startsWith('listing-')) {
    if (name === 'listing-no-flags') code = 'UPDATE_NO_FLAGS';
    else {
      requests.push(getRequest(target));
      code =
        {
          'listing-title-invalid': 'UPDATE_TITLE_REQUIRED',
          'listing-intro-invalid': 'UPDATE_INTRO_LONG',
          'listing-tags-duplicate': 'UPDATE_TAG_DUPLICATE',
          'listing-no-yes': 'FORM_NEED_YES',
          'listing-foreign': 'RESOURCE_NOT_OWNER',
          'listing-frozen': 'RESOURCE_FROZEN',
          'listing-rss': 'UPDATE_RSS_READONLY',
          'listing-bad-envelope': 'PLATFORM_RESPONSE_INVALID',
          'listing-null-top': 'RESOURCE_NOT_FOUND',
        }[name] ?? null;
      if (!code) {
        const body = {};
        if (!['listing-no-change', 'listing-intro-clear', 'listing-tags-clear'].includes(name))
          body.resourceTitle = 'Updated title';
        if (name === 'listing-intro-clear') body.intro = '';
        if (name === 'listing-tags-clear') body.tags = [];
        if (name === 'listing-combined') Object.assign(body, { intro: 'Updated intro', tags: ['new', 'second'] });
        const changed = Object.keys(body).length > 0;
        if (changed)
          requests.push({ method: 'PUT', path: `/v2/resources/${target}`, body: { resourceId: target, ...body } });
        if (name === 'listing-write-failure') code = 'UPDATE_RESULT_UNKNOWN';
        else {
          if (changed) {
            Object.assign(remote, body);
            requests.push(getRequest(target));
          }
          if (['listing-wrong-readback', 'listing-changed-sibling'].includes(name)) {
            code = 'UPDATE_VERIFY_FAILED';
            if (name === 'listing-wrong-readback') remote.resourceId = 'wrong_resource';
            else remote.resourceName = 'alice/changed';
          } else {
            output = { resourceId: target, changed, listing: listingView(remote) };
            if (body.resourceTitle)
              after['.freelog/1.json'] = managementJson({ ...identity(0), title: body.resourceTitle });
          }
        }
      }
    }
  } else if (name.startsWith('validate-') || name.startsWith('online-') || name.startsWith('offline-')) {
    requests.push(getRequest(target, withFlags));
    code =
      {
        'validate-no-version': 'ONLINE_NO_VERSION',
        'validate-no-policy': 'ONLINE_NO_POLICY',
        'online-no-policy': 'ONLINE_NO_POLICY',
        'online-no-yes': 'FORM_NEED_YES',
        'online-bad-envelope': 'PLATFORM_RESPONSE_INVALID',
        'online-null-top': 'RESOURCE_NOT_FOUND',
      }[name] ?? null;
    if (!code) {
      if (name.startsWith('validate-')) output = '可以上架';
      else {
        const desired = name.startsWith('online-') ? 1 : 4,
          changed = remote.status !== desired && !(desired === 4 && remote.status === 0);
        if (changed) {
          requests.push({
            method: 'PUT',
            path: `/v2/resources/${target}`,
            body: { resourceId: target, status: desired },
          });
          requests.push(getRequest(target, withFlags));
        }
        if (changed) remote.status = desired;
        if (name === 'online-readback-mismatch') {
          remote.status = 4;
          code = 'SHELF_VERIFY_FAILED';
        } else output = { resourceId: target, status: changed ? desired : remote.status, changed };
      }
    }
  } else if (name.startsWith('status-')) {
    requests.push(getRequest(target, '?isLoadLatestVersionInfo=1'));
    code = { 'status-wrong-id': 'STATUS_ID_MISMATCH', 'status-bad-envelope': 'STATUS_RESPONSE_INVALID' }[name] ?? null;
    if (!code)
      output = `本地：1.json one RT005001 artifact-one.bin\n工作稿：有\n线上：resourceId=${target} latestVersion=${remote.latestVersion || '无'}`;
  } else {
    const ids = ['sync-partial', 'sync-all-fail'].includes(name) ? managementTargets : [managementTargets[1]];
    const results = ids.map((id) => {
      requests.push(getRequest(id, '?isLoadLatestVersionInfo=1'));
      if (name === 'sync-all-fail' || (name === 'sync-partial' && id === managementTargets[1]))
        return syncFailure(id, 'RESOURCE_SYNC_RESPONSE_INVALID', '平台详情响应不是成功信封或缺少有效对象');
      if (name === 'sync-bad-title')
        return syncFailure(
          id,
          'RESOURCE_SYNC_TITLE_INVALID',
          '平台详情缺少有效标题（须为非空且不超过100个字符的字符串）',
        );
      if (name === 'sync-wrong-id')
        return syncFailure(id, 'RESOURCE_SYNC_ID_MISMATCH', '平台详情缺少或不匹配 resourceId');
      const index = id === managementTargets[0] ? 0 : 1,
        title = managementRemote(name, id).resourceTitle;
      after[`.freelog/${index + 1}.json`] = managementJson({ ...identity(index), title });
      return { stateFile: `${index + 1}.json`, resourceId: id, status: 'synced', title };
    });
    const succeeded = results.filter((item) => item.status === 'synced').length;
    output = {
      schemaVersion: 1,
      env: 'dev',
      summary: { total: ids.length, succeeded, failed: ids.length - succeeded },
      results,
    };
    status = succeeded === ids.length ? 0 : 1;
  }
  if (code) {
    status = expectedCliExit(code);
    output = expectedCliError(code, errors[code]);
  } else if (output?.summary?.failed > 0) {
    const failed = output.results.filter((row) => row.status === 'failed');
    output.error = expectedCliError(
      'RESOURCE_SYNC_PARTIAL',
      `标题已同步 ${output.summary.succeeded} 份；失败：${failed.map((row) => `${row.stateFile}（${row.error.message}）`).join('、')}`,
    );
  }
  return {
    argv: managementCommand(name),
    before: fileSnapshot(files),
    after: fileSnapshot(after),
    requests,
    remoteBefore,
    remoteAfter,
    result: {
      status,
      signal: null,
      error: null,
      timedOut: false,
      stdout: typeof output === 'string' ? `${output}\n` : compact(output),
      stderr: '',
    },
  };
}

export function evaluateResourceManagementMatrix(observed) {
  const assertions = [];
  const add = (id, expected, actual, validate) => {
    let reason;
    try {
      validate();
    } catch (error) {
      reason = error.message;
    }
    const passed = !reason && equal(expected, actual);
    assertions.push({
      id,
      passed,
      expected,
      actual,
      ...(!passed ? { reason: reason ?? 'Management observations differ from the fixed contract.' } : {}),
    });
  };
  add(
    'installed-run-binding',
    {
      candidateMode: true,
      packageName: '@freelog/cli',
      scenarios: managementMatrixScenarios,
      apparatusErrors: [],
    },
    {
      candidateMode: observed?.candidateMode ?? null,
      packageName: observed?.packageName ?? null,
      scenarios: observed?.scenarios?.map((scene) => scene.name) ?? null,
      apparatusErrors: observed?.apparatusErrors ?? null,
    },
    () => {
      ensure(
        plain(observed) &&
          /^[A-Za-z0-9-]{1,80}$/u.test(observed.runId ?? '') &&
          absolute(observed.cliBin) &&
          absolute(observed.evidenceDir) &&
          /^[a-f0-9]{64}$/u.test(observed.binSha256 ?? ''),
        'Bad installed management binding.',
      );
      ensure(
        observed.cliBin.endsWith(path.join('node_modules', '@freelog', 'cli', 'dist', 'bin', 'index.js')) &&
          typeof observed.version === 'string' &&
          observed.version.length > 0,
        'Bad management package identity.',
      );
      ensure(
        iso(observed.startedAt) &&
          iso(observed.finishedAt) &&
          Date.parse(observed.startedAt) <= Date.parse(observed.finishedAt) &&
          Date.parse(observed.finishedAt) <= Date.now(),
        'Bad management run time.',
      );
      ensure(
        ['win32', 'darwin', 'linux'].includes(observed.platform) &&
          /^v(?:22|24)\./u.test(observed.nodeVersion ?? '') &&
          isSupportedNodeVersion(observed.nodeVersion),
        'Bad management platform binding.',
      );
    },
  );
  for (const [index, name] of managementMatrixScenarios.entries()) {
    const expected = managementExpected(name),
      scene = observed?.scenarios?.[index];
    const goal = { ...expected, homeBefore: [], homeAfter: [], errors: [] },
      actual = Object.fromEntries(Object.keys(goal).map((key) => [key, scene?.[key] ?? null]));
    actual.requests = normalizeManagementRequests(name, actual.requests);
    add(`management-${name}`, goal, actual, () => {
      ensure(
        plain(scene) &&
          scene.name === name &&
          absolute(scene.cwd) &&
          absolute(scene.controls) &&
          Number.isSafeInteger(scene.childPid) &&
          scene.childPid > 0,
        'Bad management scene binding.',
      );
      ensure(
        iso(scene.startedAt) &&
          iso(scene.finishedAt) &&
          Date.parse(scene.startedAt) >= Date.parse(observed.startedAt) &&
          Date.parse(scene.finishedAt) <= Date.parse(observed.finishedAt) &&
          Date.parse(scene.startedAt) <= Date.parse(scene.finishedAt),
        'Bad management scene time.',
      );
      const trace = scene.trace;
      ensure(
        Array.isArray(trace) &&
          trace.every(
            (event) =>
              plain(event) &&
              event.schemaVersion === 1 &&
              ['keyring-replaced', 'keyring-get', 'ready', 'request', 'finished'].includes(event.event),
          ),
        'Forbidden management IO.',
      );
      ensure(
        trace.filter((event) => event.event === 'ready').length === 1 &&
          trace.filter((event) => event.event === 'finished').length === 1 &&
          trace.at(-1).event === 'finished',
        'Incomplete management IO guards.',
      );
      ensure(
        trace.filter((event) => event.event === 'keyring-replaced').length === 1 &&
          trace.find((event) => event.event === 'ready').guard === 'resource-management-local-v1',
        'Management synthetic authentication seam did not execute.',
      );
      const credentialReads = trace.filter((event) => event.event === 'keyring-get').length;
      ensure(
        name.startsWith('local-') ? credentialReads === 0 : credentialReads > 0,
        'Management credential reads differ from the command boundary.',
      );
      ensure(
        equal(
          normalizeManagementRequests(
            name,
            trace
              .filter((event) => event.event === 'request')
              .map(({ method, path: route }) => ({ method, path: route })),
          ),
          expected.requests.map(({ method, path: route }) => ({ method, path: route })),
        ),
        'Management server and transport differ.',
      );
    });
  }
  const failed = assertions.filter((item) => !item.passed);
  return {
    id: managementMatrixId,
    status: failed.length ? 'FAIL' : 'PASS',
    assertions,
    observations: observed,
    ...(failed.length ? { reason: failed.map((item) => `${item.id}: ${item.reason}`).join('; ') } : {}),
  };
}
export function validateResourceManagementMatrixFiles(observed) {
  ensure(
    plain(observed) && absolute(observed.evidenceDir) && Array.isArray(observed.scenarios),
    'Missing management evidence owner.',
  );
  ensure(
    absolute(observed.cliBin) &&
      lstatSync(observed.cliBin).isFile() &&
      !lstatSync(observed.cliBin).isSymbolicLink() &&
      realpathSync(observed.cliBin) === observed.cliBin &&
      managementHash(readFileSync(observed.cliBin)) === observed.binSha256,
    'Management installed bin changed.',
  );
  const seen = new Set();
  for (const scene of observed.scenarios) {
    const { evidenceRef, ...raw } = scene,
      file = evidenceRef?.path,
      relative = typeof file === 'string' ? path.relative(observed.evidenceDir, file) : '';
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
      'Unsafe management original evidence.',
    );
    seen.add(file);
    const bytes = readFileSync(file);
    ensure(
      managementHash(bytes) === evidenceRef.sha256 && equal(JSON.parse(bytes.toString('utf8')), raw),
      'Management original evidence changed.',
    );
  }
  ensure(seen.size === managementMatrixScenarios.length, 'Missing management original scene evidence.');
}

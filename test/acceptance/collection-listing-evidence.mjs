/** C04 source-fixed listing stimuli; no production-domain imports or candidate approval from this manifest. */
import { createHash } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { expectedCliError, expectedCliExit } from './cli-failure-expectations.mjs';
import { itemInitialEntries } from './collection-items-evidence.mjs';
import { isSupportedNodeVersion } from '../../packages/cli/src/core/nodeVersion.mjs';
const scene = (id, name, input, extra = {}) =>
  Object.freeze({
    id,
    name,
    input: Object.freeze({ ...input, ...(input.tags ? { tags: Object.freeze([...input.tags]) } : {}) }),
    ...extra,
    ...(Array.isArray(extra.finalTags) ? { finalTags: Object.freeze([...extra.finalTags]) } : {}),
  });
const title = '新合集标题',
  intro = '新合集简介',
  tags = ['新标签'];
const boundaryRows = [
  ['title-empty', { title: '   ' }, 'COLLECTION_TITLE_REQUIRED'],
  ['title-one', { title: '名' }],
  ['title-100', { title: '名'.repeat(100) }],
  ['title-101', { title: '名'.repeat(101) }, 'COLLECTION_TITLE_TOO_LONG'],
  ['intro-empty', { intro: '' }],
  ['intro-200', { intro: '简'.repeat(200) }],
  ['intro-201', { intro: '简'.repeat(201) }, 'COLLECTION_INTRO_TOO_LONG'],
  ['tags-clear', { clearTags: true }],
  ['tags-20', { tags: Array.from({ length: 20 }, (_, i) => `标签${i}`) }],
  ['tags-21', { tags: Array.from({ length: 21 }, (_, i) => `标签${i}`) }, 'COLLECTION_TAGS_TOO_MANY'],
  ['tag-empty', { tags: [''] }, 'COLLECTION_TAG_EMPTY'],
  ['tag-20', { tags: ['签'.repeat(20)] }],
  ['tag-21', { tags: ['签'.repeat(21)] }, 'COLLECTION_TAG_TOO_LONG'],
  ['tags-duplicate', { tags: ['重复', '重复'] }, 'COLLECTION_TAG_DUPLICATE'],
  ['tags-clear-conflict', { tags, clearTags: true }, 'COLLECTION_TAGS_CONFLICT'],
  ['tags-edit-conflict', { tags, editTags: true }, 'COLLECTION_TAGS_CONFLICT'],
  ['clear-edit-conflict', { clearTags: true, editTags: true }, 'COLLECTION_TAGS_CONFLICT'],
];
const coverRows = [
  ['cover-jpg', 'cover.jpg'],
  ['cover-jpeg', 'cover.jpeg'],
  ['cover-png', 'cover.png'],
  ['cover-gif', 'cover.gif'],
  ['cover-zero-gif', 'zero.gif', 'COLLECTION_COVER_INVALID'],
  ['cover-animated-gif', 'animated.gif', 'COLLECTION_COVER_INVALID'],
  ['cover-bad-signature', 'bad.png', 'COLLECTION_COVER_INVALID'],
  ['cover-too-large', 'large.png', 'COLLECTION_COVER_TOO_LARGE'],
  ['cover-directory', 'cover-dir', 'COLLECTION_COVER_INVALID'],
  ['cover-empty', '', 'COLLECTION_COVER_REQUIRED'],
  ['cover-url', 'https://example.invalid/cover.png', 'COLLECTION_COVER_INVALID'],
  ['cover-outside', '@owned-external-cover@'],
];
const ttyRows = [
  ['tags-complete', ['推荐', '活动', '自定义']],
  ['tags-full-remove-add', [...Array.from({ length: 19 }, (_, i) => `保留${i + 1}`), '自定义']],
  ['tags-bad-recommendation', ['旧标签', '推荐']],
  ['tags-invalid-current', ['推荐']],
  ['tags-unchanged', null],
  ['tags-cancel', null, 'FORM_CANCELLED'],
];
const ackRows = ['ret-failed', 'errcode-failed', 'ret-missing', 'errcode-missing', 'ret-string', 'errcode-string'];
const gateRows = [
  ['owner', 'COLLECTION_NOT_OWNER'],
  ['frozen', 'COLLECTION_FROZEN'],
  ['rss', 'COLLECTION_RSS_READONLY'],
  ['late-frozen', 'COLLECTION_FROZEN'],
];

export const listingScenarios = Object.freeze([
  ...Array.from({ length: 15 }, (_, i) => {
    const mask = i + 1;
    return scene(
      `L.M${String(mask).padStart(2, '0')}`,
      `fields-${String(mask).padStart(2, '0')}`,
      {
        ...(mask & 1 ? { title } : {}),
        ...(mask & 2 ? { intro } : {}),
        ...(mask & 4 ? { cover: 'cover.png' } : {}),
        ...(mask & 8 ? { tags } : {}),
      },
      { family: 'fields', mask },
    );
  }),
  ...boundaryRows.map(([name, input, errorCode], i) =>
    scene(`L.B${String(i + 1).padStart(2, '0')}`, name, input, {
      family: 'boundary',
      ...(errorCode ? { errorCode } : {}),
    }),
  ),
  ...coverRows.map(([name, cover, errorCode], i) =>
    scene(
      `L.C${String(i + 1).padStart(2, '0')}`,
      name,
      { cover },
      { family: 'cover', ...(errorCode ? { errorCode } : {}) },
    ),
  ),
  ...ttyRows.map(([name, finalTags, errorCode], i) =>
    scene(
      `L.T${String(i + 1).padStart(2, '0')}`,
      name,
      { editTags: true },
      { family: 'tty', tty: true, finalTags, ...(errorCode ? { errorCode } : {}) },
    ),
  ),
  scene(
    'L.F01',
    'readback-mismatch',
    { title, intro },
    { family: 'fault', errorCode: 'COLLECTION_LISTING_VERIFY_FAILED' },
  ),
  scene('L.F02', 'cache-write-failure', { title }, { family: 'fault', errorCode: 'CLI_UNEXPECTED_ERROR' }),
  ...ackRows.map((fault, i) =>
    scene(
      `L.A${String(i + 1).padStart(2, '0')}`,
      `ack-${fault}`,
      { title },
      { family: 'ack', fault, errorCode: 'COLLECTION_LISTING_WRITE_UNCONFIRMED' },
    ),
  ),
  ...gateRows.map(([name, errorCode], i) =>
    scene(
      `L.G${String(i + 1).padStart(2, '0')}`,
      `gate-${name}`,
      { title, cover: 'cover.png' },
      { family: 'gate', errorCode },
    ),
  ),
]);

export const listingNames = Object.freeze(listingScenarios.map((item) => item.name));

/** Only this exact source-fixed name is allowed; callers cannot supply arbitrary scenario actions. */
export function listingSpec(name) {
  const result = listingScenarios.find((item) => item.name === name);
  if (!result) throw new Error('Unknown fixed collection listing scenario.');
  return result;
}

/** Fixed CLI boundary. All synthetic writes use one exact cached collection selector. */
export function listingCommand(name, controls) {
  const spec = listingSpec(name),
    argv = ['collection', 'update'];
  for (const key of ['title', 'intro', 'cover'])
    if (Object.hasOwn(spec.input, key))
      argv.push(
        `--${key}`,
        spec.input[key] === '@owned-external-cover@'
          ? path.join(controls, 'external-cover', 'cover.png')
          : spec.input[key],
      );
  if (spec.input.tags) for (const tag of spec.input.tags) argv.push('--tag', tag);
  if (spec.input.clearTags) argv.push('--clear-tags');
  if (spec.input.editTags) argv.push('--edit-tags');
  return [...argv, '--resource', 'file:1.json', '--env', 'dev', '--yes', ...(!spec.tty ? ['--json'] : [])];
}

/** Expected submitted fields derive from the formal external inputs, never from a captured actual PUT. */
export function listingPayload(name) {
  const spec = listingSpec(name),
    input = spec.input;
  return {
    resourceId: 'local_collection',
    ...(Object.hasOwn(input, 'title') ? { resourceTitle: input.title.trim() } : {}),
    ...(Object.hasOwn(input, 'intro') ? { intro: input.intro.trim() } : {}),
    ...(input.tags
      ? { tags: input.tags.map((tag) => tag.trim().replaceAll('#', '')) }
      : input.clearTags
        ? { tags: [] }
        : {}),
    ...(spec.tty && spec.finalTags ? { tags: [...spec.finalTags] } : {}),
    ...(Object.hasOwn(input, 'cover') ? { coverImages: ['https://synthetic.invalid/accepted-cover'] } : {}),
  };
}

export const collectionListingCases = Object.freeze([
  Object.freeze({
    id: 'COLLECTION.LISTING.INSTALLED_MATRIX',
    kind: 'product-case',
    required: true,
    parentRule: 'COLLECTION.MANAGEMENT_MATRIX',
    title: 'Collection listing exact fields, uploads, parameter boundaries and native tag editing',
    script: 'verify-collection-listing.mjs',
    assertionIds: Object.freeze(['installed-listing-binding', ...listingNames.map((name) => `listing-${name}`)]),
    scenarioRules: Object.freeze(
      listingScenarios.map((item) => Object.freeze({ scenario: item.name, ruleId: item.id })),
    ),
    layer: 'installed-candidate/local-loopback/6-actual-TTY/not-real-dev',
    inputClass: '62 fixed C04 stimuli including an explicitly owned external local cover',
    designRefs: [
      { path: 'packages/cli/engineering/产品设计/PHASE/合集/信息/01-完善合集信息.md', section: '2. Listing / 2.1–2.4' },
    ],
    preconditions: [
      'Exact installed bin; two owned local identities, complete forms and unrelated intent; synthetic keyring and loopback-only SDK.',
    ],
    action: [
      'Run each fixed argv; retain exact process, raw multipart bytes, requests/responses and complete before/after local/home/remote state.',
    ],
    forbiddenSideEffects: [
      'real network',
      'native keyring',
      'signing/payment',
      'publishing',
      'shelf update',
      'Console draft APIs',
      'retry after unconfirmed PUT',
    ],
  }),
]);

export const listingHash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const jsonBytes = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`).toString('base64');
const envelope = (data) => ({ ret: 0, errCode: 0, data });
export const listingTargetPath = '/v2/resources/local_collection?isLoadLatestVersionInfo=1&isLoadPolicyInfo=1';
export const listingTagsPath = '/v2/resources/tags/availableTags?resourceTypeCode=CT001';
export const listingUploadPath = '/v2/storages/files/uploadImage';
export const listingWarning = '提示：CLI 不提供封面裁剪，将上传原图；请先在本地确认构图、尺寸和展示效果。';
export const listingMessages = Object.freeze({
  COLLECTION_TITLE_REQUIRED: '请输入合集标题',
  COLLECTION_TITLE_TOO_LONG: '合集标题不超过100个字符',
  COLLECTION_INTRO_TOO_LONG: '简介不能超过200个字符',
  COLLECTION_TAGS_TOO_MANY: '标签最多 20 个',
  COLLECTION_TAG_EMPTY: '标签不能包含空项',
  COLLECTION_TAG_TOO_LONG: '单个标签不能超过20个字符',
  COLLECTION_TAG_DUPLICATE: '标签不能重复',
  COLLECTION_TAGS_CONFLICT: '--tag、--clear-tags、--edit-tags 不能同时使用',
  COLLECTION_COVER_REQUIRED: '请提供封面文件路径；当前不支持清空封面',
  COLLECTION_COVER_TOO_LARGE: '封面不能超过 5MB',
  COLLECTION_LISTING_VERIFY_FAILED: '合集展示信息写入后复核不一致；请执行 collection update 前先确认线上状态',
  COLLECTION_LISTING_WRITE_UNCONFIRMED: '合集展示信息写入未获明确成功确认；请先到 Console 核对线上资料，勿直接重发。',
  CLI_UNEXPECTED_ERROR: '命令执行失败；如涉及写入，请先核对实际结果，勿重复执行。',
  COLLECTION_NOT_OWNER: '只能管理当前账号的合集',
  COLLECTION_FROZEN: '冻结合集不能修改信息',
  COLLECTION_RSS_READONLY: 'RSS 合集当前不支持 CLI 信息维护',
  FORM_CANCELLED: '已取消标签编辑，未提交修改',
});

/** Fixed bytes are materialized in full. Only these named image assets receive size/hash snapshot projection. */
export function listingAssets() {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2, 3]);
  // Logical screen header followed by one image descriptor, LZW byte and a terminated data block.
  const gifHeader = Buffer.from([71, 73, 70, 56, 57, 97, 1, 0, 1, 0, 0, 0, 0]);
  const frame = Buffer.from([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 1, 0, 0]);
  const assets = {
    'cover.png': png,
    'cover.jpg': Buffer.from([255, 216, 255, 0, 1]),
    'cover.jpeg': Buffer.from([255, 216, 255, 2, 3]),
    'cover.gif': Buffer.concat([gifHeader, frame, Buffer.from([0x3b])]),
    'zero.gif': Buffer.concat([gifHeader, Buffer.from([0x3b])]),
    'animated.gif': Buffer.concat([gifHeader, frame, frame, Buffer.from([0x3b])]),
    'bad.png': Buffer.from('not an image'),
  };
  // Fresh full bytes only when requested; small-file oracle checks do not allocate an unrelated 5MiB image.
  Object.defineProperty(assets, 'large.png', {
    enumerable: true,
    get: () => Buffer.concat([png, Buffer.alloc(5 * 1024 * 1024 + 1 - png.length, 0x2a)]),
  });
  return assets;
}
const fixedAssetEntries = Object.entries(listingAssets()).map(([file, bytes]) =>
  Object.freeze({ path: file, kind: 'file', size: bytes.length, sha256: listingHash(bytes) }),
);
export function listingAssetEntries() {
  return fixedAssetEntries.map((row) => ({ ...row }));
}
export function listingInitialEntries() {
  const rows = itemInitialEntries();
  rows.find((row) => row.path === '.freelog/.sequence').bytes = Buffer.from('2\n').toString('base64');
  const first = JSON.parse(Buffer.from(rows.find((row) => row.path === '.freelog/1.json').bytes, 'base64'));
  rows.push(
    {
      path: '.freelog/2.json',
      kind: 'file',
      bytes: jsonBytes({
        ...first,
        resourceId: 'other_collection',
        resourceName: 'alice/other',
        name: 'other',
        title: 'Other identity',
      }),
    },
    {
      path: '.freelog/collection-forms/dev/other_collection.json',
      kind: 'file',
      bytes: Buffer.from('independent opaque draft\n').toString('base64'),
    },
    {
      path: '.freelog/collection-forms/intents/other_collection.json',
      kind: 'file',
      bytes: Buffer.from('independent opaque intent\n').toString('base64'),
    },
    { path: 'cover-dir', kind: 'directory' },
    ...listingAssetEntries(),
  );
  return rows.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
export function listingExpectedEntries(name) {
  const rows = listingInitialEntries(),
    spec = listingSpec(name);
  if (Object.hasOwn(spec.input, 'title') && !spec.errorCode) {
    const row = rows.find((item) => item.path === '.freelog/1.json');
    const identity = JSON.parse(Buffer.from(row.bytes, 'base64'));
    identity.title = spec.input.title.trim();
    row.bytes = jsonBytes(identity);
  }
  return rows;
}
export function listingExternalEntries() {
  const bytes = listingAssets()['cover.png'];
  return [{ path: 'cover.png', kind: 'file', size: bytes.length, sha256: listingHash(bytes) }];
}
export function listingFixture(name) {
  const spec = listingSpec(name);
  const tags =
    name === 'tags-full-remove-add'
      ? ['旧标签', ...Array.from({ length: 19 }, (_, i) => `保留${i + 1}`)]
      : name === 'tags-invalid-current'
        ? ['']
        : ['旧标签'];
  const target = {
    resourceId: 'local_collection',
    resourceName: 'alice/collection',
    resourceTitle: 'Local recovery',
    userId: name === 'gate-owner' ? 8 : 7,
    subjectType: 4,
    resourceTypeCode: 'CT001',
    status: name === 'gate-frozen' ? 2 : 0,
    latestVersion: 'snapshot_0',
    rssSource: name === 'gate-rss' ? 'yes' : 'no',
    intro: '原始简介',
    tags,
    coverImages: ['https://synthetic.invalid/old-cover'],
    sentinel: { keep: 'published data' },
  };
  const recommendations = [
    { tagId: 'r1', tagName: '推荐', tagType: 1, tagNote: '推荐说明' },
    { tagId: 'a1', tagName: '活动', tagType: 2, tagNote: '活动说明' },
  ];
  if (name === 'tags-bad-recommendation') recommendations.splice(1, 1, { tagId: 'bad', tagName: '#非法', tagType: 1 });
  const ack = envelope({ resourceId: 'local_collection' });
  if (spec.family === 'ack') {
    if (spec.fault === 'ret-failed') ack.ret = 1;
    if (spec.fault === 'errcode-failed') ack.errCode = 1;
    if (spec.fault === 'ret-missing') delete ack.ret;
    if (spec.fault === 'errcode-missing') delete ack.errCode;
    if (spec.fault === 'ret-string') ack.ret = '0';
    if (spec.fault === 'errcode-string') ack.errCode = '0';
  }
  return {
    target,
    recommendations,
    ack,
    protected: {
      publishedVersions: [{ version: 'snapshot_0', description: 'unchanged' }],
      items: [{ itemId: 'unchanged' }],
      rules: { status: 0 },
    },
  };
}
export function listingRemoteBefore(name) {
  const f = listingFixture(name);
  return { target: f.target, protected: f.protected };
}
export function listingDoesPut(name) {
  const s = listingSpec(name);
  return !s.errorCode || ['fault', 'ack'].includes(s.family) ? name !== 'tags-unchanged' : false;
}
export function listingRemoteAfter(name) {
  const state = listingRemoteBefore(name),
    spec = listingSpec(name);
  if (name === 'gate-late-frozen') state.target.status = 2;
  if (listingDoesPut(name) && spec.family !== 'ack') {
    const { resourceId, ...patch } = listingPayload(name);
    void resourceId;
    Object.assign(state.target, patch);
  }
  return state;
}
export function listingReceipt(name) {
  const payload = listingPayload(name),
    updated = {};
  for (const [source, key] of [
    ['resourceTitle', 'title'],
    ['intro', 'intro'],
    ['tags', 'tags'],
  ])
    if (Object.hasOwn(payload, source)) updated[key] = payload[source];
  if (payload.coverImages) updated.cover = payload.coverImages[0];
  return { resourceId: 'local_collection', changed: Object.keys(updated).length > 0, updated };
}
export function listingErrorMessage(name) {
  const spec = listingSpec(name);
  if (spec.errorCode === 'COLLECTION_COVER_INVALID')
    return ['cover-directory', 'cover-url'].includes(name)
      ? '封面必须是存在的本地图片文件'
      : '封面仅支持 JPG、PNG 或静态 GIF 图片';
  return listingMessages[spec.errorCode];
}
export function listingStdout(name) {
  const spec = listingSpec(name);
  if (spec.errorCode)
    return spec.tty ? '' : `${JSON.stringify(expectedCliError(spec.errorCode, listingErrorMessage(name)))}\n`;
  const receipt = listingReceipt(name);
  if (!spec.tty) return `${JSON.stringify(receipt)}\n`;
  return receipt.changed
    ? `合集 local_collection：已保存资料，未发布、未上架\ntags：[${receipt.updated.tags.join(', ')}]\n`
    : '合集 local_collection：没有变更，未提交更新\n';
}
export function listingRouteAllowed(method, rawPath) {
  return method === 'GET'
    ? [listingTargetPath, listingTagsPath].includes(rawPath)
    : method === 'POST'
      ? rawPath === listingUploadPath
      : method === 'PUT' && rawPath === '/v2/resources/local_collection';
}
const request = (method, rawPath, body, response) => ({ method, path: rawPath, body, response });
/** Expected ordered calls are independently reconstructed, not copied from the model dispatcher. */
export function listingExpectedRequests(name) {
  const spec = listingSpec(name),
    f = listingFixture(name),
    rows = [];
  const target = (data) => rows.push(request('GET', listingTargetPath, null, envelope(data)));
  if (spec.errorCode === 'COLLECTION_TAGS_CONFLICT') return rows;
  target(f.target);
  if (spec.tty) rows.push(request('GET', listingTagsPath, null, envelope(f.recommendations)));
  if (!listingDoesPut(name) && name !== 'gate-late-frozen') return rows;
  if (name === 'gate-late-frozen') {
    target({ ...f.target, status: 2 });
    return rows;
  }
  target(f.target);
  if (Object.hasOwn(spec.input, 'cover')) {
    // Multipart transport is compared separately as raw bytes, with an independently known file payload.
    rows.push(
      request(
        'POST',
        listingUploadPath,
        '@multipart-file@',
        envelope({ url: 'https://synthetic.invalid/accepted-cover' }),
      ),
    );
    target(f.target);
  }
  rows.push(request('PUT', '/v2/resources/local_collection', listingPayload(name), f.ack));
  if (spec.family === 'ack') return rows;
  const final = listingRemoteAfter(name).target;
  target(name === 'readback-mismatch' ? { ...final, intro: 'mismatched readback' } : final);
  return rows;
}
/** Only the fixed six physical terminal paths. Every step waits for a fresh actual prompt. */
export function listingTtySteps(name) {
  if (!listingSpec(name).tty) return [];
  const down = (n) => '\x1b[B'.repeat(n) + '\r';
  const menu = (count, send) => ({ expect: `编辑合集标签（${count}/20）`, send });
  if (name === 'tags-cancel') return [menu(1, down(1))];
  if (name === 'tags-unchanged') return [menu(1, '\r')];
  if (name === 'tags-full-remove-add')
    return [menu(20, down(2)), menu(19, down(2)), { expect: '输入一个标签', send: '自定义\r' }, menu(20, '\r')];
  if (name === 'tags-bad-recommendation') return [menu(1, down(3)), menu(2, '\r')];
  if (name === 'tags-invalid-current') return [menu(1, down(5)), menu(0, down(3)), menu(1, '\r')];
  return [
    menu(1, down(5)),
    menu(0, down(3)),
    menu(1, down(3)),
    menu(2, down(2)),
    { expect: '输入一个标签', send: '自定义\r' },
    menu(3, '\r'),
  ];
}
/** SDK-created boundary is variable; single form part, complete exact bytes and all trailing bytes are checked. */
export function listingMultipartFile(contentType, raw) {
  const match = /^multipart\/form-data; boundary=([-_.A-Za-z0-9]{1,70})$/u.exec(contentType ?? '');
  if (!match || typeof raw !== 'string' || Buffer.from(raw, 'base64').toString('base64') !== raw)
    throw new Error('Invalid multipart observation.');
  const bytes = Buffer.from(raw, 'base64'),
    marker = Buffer.from(`--${match[1]}\r\n`),
    end = Buffer.from(`\r\n--${match[1]}--\r\n`);
  if (!bytes.subarray(0, marker.length).equals(marker) || !bytes.subarray(-end.length).equals(end))
    throw new Error('Incomplete multipart bytes.');
  const split = bytes.indexOf('\r\n\r\n', marker.length),
    headers = bytes.subarray(marker.length, split).toString('ascii');
  if (
    split < 0 ||
    !/^Content-Disposition: form-data; name="file"; filename="blob"\r\nContent-Type: application\/octet-stream$/iu.test(
      headers,
    )
  )
    throw new Error('Unexpected multipart fields.');
  const file = bytes.subarray(split + 4, -end.length);
  if (file.includes(marker)) throw new Error('Multiple multipart parts.');
  return file;
}
const check = (condition, message) => {
  if (!condition) throw new Error(message);
};
const absolute = (v) => typeof v === 'string' && path.isAbsolute(v) && path.resolve(v) === v;
const iso = (v) => typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
function validateListingScenario(o, name, observed) {
  const spec = listingSpec(name),
    rows = listingExpectedRequests(name);
  check(
    o?.name === name && absolute(o.cwd) && absolute(o.controls) && equal(o.argv, listingCommand(name, o.controls)),
    'Fixed scenario/argv differs.',
  );
  check(
    path.basename(o.cwd).startsWith('freelog-collection-recovery-work-') &&
      path.basename(o.controls).startsWith('freelog-collection-recovery-controls-') &&
      path.dirname(o.cwd) === path.dirname(o.controls) &&
      o.cwd !== o.controls,
    'Owned scenario directories differ.',
  );
  check(
    equal(o.candidate, { runId: observed.runId, cliBin: observed.cliBin, binSha256: observed.binSha256 }),
    'Raw scenario candidate/run binding differs.',
  );
  check(
    iso(o.startedAt) &&
      iso(o.finishedAt) &&
      observed.startedAt <= o.startedAt &&
      o.startedAt <= o.finishedAt &&
      o.finishedAt <= observed.finishedAt &&
      Number.isSafeInteger(o.childPid) &&
      o.childPid > 0,
    'Actual child/window missing.',
  );
  check(
    equal(o.before, listingInitialEntries()) && equal(o.after, listingExpectedEntries(name)),
    'Complete project bytes/assets differ.',
  );
  check(
    equal(o.homeBefore, []) &&
      equal(o.homeAfter, []) &&
      equal(o.externalBefore, listingExternalEntries()) &&
      equal(o.externalAfter, listingExternalEntries()),
    'Home/external input changed.',
  );
  check(
    equal(o.remoteBefore, listingRemoteBefore(name)) && equal(o.remoteAfter, listingRemoteAfter(name)),
    'Complete remote state differs.',
  );
  check(
    equal(o.apparatusErrors, []) && typeof o.trace === 'string' && o.trace.endsWith('\n'),
    'Apparatus errors/missing trace.',
  );
  const trace = o.trace.trim().split('\n').map(JSON.parse);
  check(
    trace.every(
      (e) =>
        e.schemaVersion === 1 &&
        ['ready', 'finished', 'keyring-replaced', 'keyring-get', 'request', 'stream', 'fault'].includes(e.event),
    ) &&
      trace.filter((e) => e.event === 'ready' && e.guard === 'collection-listing-local-v1').length === 1 &&
      trace.filter((e) => e.event === 'keyring-replaced').length >= 1 &&
      trace.at(-1)?.event === 'finished' &&
      trace.filter((e) => e.event === 'finished').length === 1,
    'Guard/IO trace differs.',
  );
  let streamSize = 0;
  for (const entry of trace.filter((e) => e.event === 'stream')) {
    check(
      ['stdout', 'stderr'].includes(entry.kind) &&
        typeof entry.bytes === 'string' &&
        Buffer.from(entry.bytes, 'base64').toString('base64') === entry.bytes,
      'Invalid stream channel/bytes.',
    );
    streamSize += Buffer.from(entry.bytes, 'base64').length;
  }
  check(streamSize <= 1_000_000, 'Stream evidence limit exceeded.');
  check(
    equal(
      trace.filter((e) => e.event === 'fault'),
      name === 'cache-write-failure' ? [{ schemaVersion: 1, event: 'fault', kind: 'listing-cache-rename' }] : [],
    ),
    'Cache fault did not hit its precise boundary.',
  );
  const stream = (kind) =>
    Buffer.concat(
      trace
        .filter((e) => e.event === 'stream' && e.kind === kind)
        .map((e) => {
          check(
            typeof e.bytes === 'string' && Buffer.from(e.bytes, 'base64').toString('base64') === e.bytes,
            'Invalid stream bytes.',
          );
          return Buffer.from(e.bytes, 'base64');
        }),
    ).toString('utf8');
  check(stream('stdout') === listingStdout(name), 'Exact stdout receipt differs.');
  const result = o.result;
  check(
    result?.status === (spec.errorCode ? expectedCliExit(spec.errorCode) : 0) &&
      result.signal === null &&
      result.error === null &&
      result.timedOut === false,
    'Process failure/deadline/signal differs.',
  );
  if (spec.tty) {
    const steps = listingTtySteps(name);
    check(
      o.tty?.completed === true &&
        o.tty.completedSteps === steps.length &&
        equal(
          o.tty.matchedPrompts,
          steps.map((s) => s.expect),
        ) &&
        o.tty.signal === null &&
        o.tty.stderr === '' &&
        o.tty.status === result.status &&
        o.tty.stdout === result.stdout,
      'Physical TTY completion differs.',
    );
    check(
      trace.find((e) => e.event === 'ready')?.tty?.stdin === true &&
        trace.find((e) => e.event === 'ready')?.tty?.stdout === true &&
        trace.find((e) => e.event === 'ready')?.tty?.stderr === true,
      'Physical TTY flags missing.',
    );
    for (const step of steps) check(result.stdout.includes(step.expect), 'Actual terminal prompt missing.');
    if (spec.errorCode) check(stream('stderr').includes(listingErrorMessage(name)), 'TTY cancellation error missing.');
  } else {
    check(result.stdout === listingStdout(name) && result.stderr === stream('stderr'), 'Captured pipe streams differ.');
    const warning =
      Object.hasOwn(spec.input, 'cover') && (!spec.errorCode || name === 'gate-late-frozen')
        ? `${listingWarning}\n`
        : '';
    check(result.stderr === warning, 'Exact stderr warning differs.');
  }
  check(Array.isArray(o.requests) && o.requests.length === rows.length, 'Ordered request count differs.');
  for (const [i, expected] of rows.entries()) {
    const actual = o.requests[i];
    check(
      actual.method === expected.method && actual.path === expected.path && equal(actual.response, expected.response),
      'Ordered request/response differs.',
    );
    if (expected.body === '@multipart-file@') {
      check(actual.body === null, 'Upload JSON body must be absent.');
      const file = listingMultipartFile(actual.contentType, actual.rawBody),
        key = spec.input.cover === '@owned-external-cover@' ? 'cover.png' : spec.input.cover;
      check(file.equals(listingAssets()[key]), 'Actual SDK multipart file bytes differ.');
    } else
      check(
        equal(actual.body, expected.body) && actual.rawBody === null && actual.contentType === null,
        'Exact JSON body differs.',
      );
  }
  check(
    equal(
      trace.filter((e) => e.event === 'request').map(({ method, path }) => ({ method, path })),
      o.requests.map(({ method, path }) => ({ method, path })),
    ),
    'Trace/server request sequence differs.',
  );
}
export function evaluateCollectionListing(observed) {
  const assertions = [],
    add = (id, action) => {
      try {
        action();
        assertions.push({ id, passed: true, expected: true, actual: true });
      } catch (error) {
        assertions.push({ id, passed: false, expected: true, actual: false, reason: error.message });
      }
    };
  add('installed-listing-binding', () =>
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
          observed.scenarios?.map((s) => s.name),
          listingNames,
        ) &&
        new Set(observed.scenarios.map((s) => s.cwd)).size === listingNames.length &&
        new Set(observed.scenarios.map((s) => s.controls)).size === listingNames.length,
      'Installed binding/scenario matrix missing.',
    ),
  );
  for (const [index, name] of listingNames.entries())
    add(`listing-${name}`, () => validateListingScenario(observed?.scenarios?.[index], name, observed));
  const status = assertions.every((a) => a.passed) ? 'PASS' : 'FAIL';
  return {
    id: collectionListingCases[0].id,
    status,
    assertions,
    observations: observed,
    ...(status === 'FAIL'
      ? {
          reason: assertions
            .filter((a) => !a.passed)
            .map((a) => `${a.id}: ${a.reason}`)
            .join('; '),
        }
      : {}),
  };
}
export function validateCollectionListingFiles(observed) {
  check(absolute(observed?.evidenceDir) && Array.isArray(observed.scenarios), 'Missing listing raw binding.');
  const seen = new Set();
  for (const scenario of observed.scenarios) {
    const { evidenceRef, ...raw } = scenario,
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
      'Unsafe/oversize listing raw file.',
    );
    seen.add(file);
    const bytes = readFileSync(file);
    check(
      listingHash(bytes) === evidenceRef.sha256 && equal(JSON.parse(bytes.toString('utf8')), raw),
      'Listing raw hash/content differs.',
    );
  }
  check(seen.size === listingNames.length, 'Missing/duplicate listing raw files.');
}

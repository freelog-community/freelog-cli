/** Storage leaf obligations; these do not close the broad author/version/platform gaps. */
import { isDeepStrictEqual as equal } from 'node:util';
import { lifecycleBinding, lifecycleResult, requiredActions, versionContent } from './dev-lifecycle-evidence.mjs';
import { storageManagementTrace, storageNativeTrace } from './storage-lifecycle-trace.mjs';

const make = (suffix, title, assertionIds) =>
  Object.freeze({
    id: `STORAGE.LIFECYCLE.${suffix}`,
    script: 'verify-storage-lifecycle.mjs',
    kind: 'product-case',
    required: true,
    parentRule: suffix === 'MANAGEMENT_PAGING' ? 'COMMAND.PARAMETER_CONTRACT' : 'VERSION.UPDATE_MATRIX',
    title,
    assertionIds: Object.freeze(['run-binding', 'commands', ...assertionIds]),
    designRefs: [{ path: 'packages/cli/engineering/产品设计/存储空间.md', section: '存储管理与原生存储导入' }],
  });
export const storageLifecycleCases = Object.freeze([
  make('MANAGEMENT_PAGING', 'Owned bucket/object management, 51-object fixed pagination and exact owned cleanup', [
    'owned-bucket',
    'paging-51',
    'owned-cleanup',
  ]),
  ...['ordinary', 'theme', 'png'].map((kind) =>
    make(
      `NATIVE_${kind.toUpperCase()}`,
      `Native storage ${kind}: first publication/update and retained immutable content`,
      [
        'source-identity',
        'first-update',
        'retained-version',
        ...(kind === 'theme' ? ['source-switches'] : []),
        ...(kind === 'png' ? ['import-selected-group'] : []),
      ],
    ),
  ),
]);
export function evaluateStorageLifecycle(id, o) {
  const leaf = storageLifecycleCases.find((item) => item.id === id);
  if (!leaf) throw new Error('Unknown storage lifecycle case.');
  const checks = lifecycleBinding(o),
    f = o?.facts ?? {};
  if (id.endsWith('MANAGEMENT_PAGING')) {
    const s = f.storage ?? {},
      pages = s.pages ?? [],
      rows = pages.flatMap((p) => p.data ?? []),
      uploads = s.uploads ?? [];
    checks['owned-bucket'] =
      s.beforeBuckets?.length < 5 &&
      s.createdBucket?.bucketName === s.bucket &&
      s.createdBucket?.userId === o.owner?.userId &&
      /^qa-st-[a-z0-9-]+$/u.test(s.bucket ?? '');
    checks['paging-51'] =
      equal(
        pages.map((p) => ({
          page: p.page,
          total: p.total,
          count: p.data?.length,
          next: p.hasNext,
          previous: p.hasPrevious,
        })),
        [
          { page: 1, total: 51, count: 50, next: true, previous: false },
          { page: 2, total: 51, count: 1, next: false, previous: true },
        ],
      ) &&
      uploads.length === 51 &&
      new Set(rows.map((r) => r.objectId)).size === 51 &&
      rows.every((r) => uploads.some((u) => u.objectId === r.objectId)) &&
      s.search?.total === 48 &&
      s.search?.data?.length === 48 &&
      s.beyond?.data?.length === 0 &&
      s.sdkPages?.every(
        (p, index) =>
          p.totalItem === 51 &&
          equal(
            p.dataList.map((r) => r.objectId),
            pages[index].data.map((r) => r.objectId),
          ),
      );
    checks['owned-cleanup'] =
      s.cleanup?.length === 51 &&
      s.cleanup.every(
        (r) =>
          [r.before, r.oracle].every(
            (b) =>
              b?.userId === o.owner.userId &&
              b.bucketName === s.bucket &&
              b.sha1 === r.expectedSha1 &&
              uploads.some((u) => u.objectId === b.objectId),
          ) && r.removed === true,
      ) &&
      s.empty?.total === 0 &&
      !s.afterBuckets?.some((b) => b.bucketName === s.bucket) &&
      Array.isArray(s.sdkAfterBuckets) &&
      !s.sdkAfterBuckets.some((b) => b.bucketName === s.bucket) &&
      s.pending?.operations?.length === 0;
    checks.commands &&=
      requiredActions(o, [
        'manager-login',
        'bucket-create',
        'bucket-show',
        'bucket-invalid-name',
        'bucket-duplicate',
        'invalid-page',
        'reject-author-selector',
        'nonempty-bucket-remove',
        'page-1',
        'page-2',
        'page-search',
        'page-beyond',
        'bucket-remove',
        'recover-after-cleanup',
      ]) &&
      Array.from({ length: 48 }, (_, i) => `page-upload-${i}`).every((label) => requiredActions(o, [label])) &&
      uploads.every((u) =>
        o.actions.some(
          (a) =>
            a.label === `cleanup-remove-${u.objectId}` &&
            a.argv[0] === 'storage' &&
            a.argv[1] === 'remove' &&
            a.argv[2] === u.objectId,
        ),
      );
    checks.commands &&= storageManagementTrace(o);
  } else {
    const kind = id.split('_').at(-1).toLowerCase(),
      s = f.native?.[kind] ?? {};
    checks.commands &&= requiredActions(
      o,
      ['login', 'init', 'create', 'attribute', 'first', 'update'].map((label) => `${kind}-${label}`),
    );
    checks.commands &&= storageNativeTrace(kind, o);
    checks['source-identity'] =
      s.identity?.subject === 'resource' &&
      s.identity.resourceId === s.resourceId &&
      s.identity.typeCode === { ordinary: 'RT006003', theme: 'RT001', png: 'RT005001' }[kind] &&
      !Object.hasOwn(s.identity, 'filePath') &&
      s.identity.storageSource?.objectId === s.object?.objectId &&
      s.identity.storageSource?.sha1 === s.object?.sha1;
    checks['first-update'] =
      s.first?.resourceId === s.resourceId &&
      s.first?.version === '1.0.0' &&
      s.second?.resourceId === s.resourceId &&
      s.second?.version === '1.1.0' &&
      equal(versionContent(s.first), versionContent(s.second)) &&
      s.first.fileSha1 === s.object?.sha1 &&
      s.first.customPropertyDescriptors?.some((p) => p.key === 'native_note' && p.defaultValue === kind) &&
      equal(s.first.dependencies, []) &&
      (kind !== 'theme' ||
        s.first.customPropertyDescriptors.some((p) => p.key === 'options_native' && p.defaultValue === 'stable'));
    checks['retained-version'] =
      equal(versionContent(s.afterDelete), versionContent(s.last)) &&
      s.afterDelete?.resourceId === s.resourceId &&
      s.finalSource?.status === 4 &&
      (kind !== 'png' ||
        (s.changedDraftAbsent === true &&
          s.replacement?.objectId === s.object?.objectId &&
          s.replacement.sha1 !== s.object.sha1 &&
          s.last?.fileSha1 === s.replacement.sha1));
    if (kind === 'theme')
      checks['source-switches'] =
        s.bound?.version === '1.2.0' &&
        equal(versionContent(s.bound), versionContent(s.second)) &&
        s.localIdentity?.filePath === 'local.zip' &&
        !s.localIdentity.storageSource &&
        !s.nativeIdentity?.filePath &&
        s.nativeIdentity?.storageSource?.objectId === s.object?.objectId &&
        s.last?.version === '1.4.0' &&
        equal(versionContent(s.last), versionContent(s.second));
    if (kind === 'png')
      checks['import-selected-group'] =
        Array.isArray(s.imported?.customPropertyDescriptors) &&
        equal(s.imported.customPropertyDescriptors, s.objectMetadata?.customPropertyDescriptors ?? []) &&
        equal(s.imported.dependencies, s.beforeImport?.dependencies) &&
        equal(s.importIdentityAfter, s.importIdentityBefore) &&
        equal(s.last?.customPropertyDescriptors, s.imported.customPropertyDescriptors);
  }
  return lifecycleResult(leaf, o, checks);
}

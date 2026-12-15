/** Fixed important command/request contracts, independent of the imperative producer. */
import path from 'node:path';
import { commandMatches as command, sdkMatches as sdk } from './dev-lifecycle-evidence.mjs';

export function storageManagementTrace(o) {
  const s = o.facts.storage,
    work = o.manager;
  const negatives = [
    ['bucket-invalid-name', ['storage', 'bucket', 'create', 'Invalid-Name', '--yes'], 'STORAGE_BUCKET_NAME'],
    ['bucket-duplicate', ['storage', 'bucket', 'create', s.bucket, '--yes'], 'STORAGE_BUCKET_EXISTS'],
    ['invalid-page', ['storage', 'list', '--bucket', s.bucket, '--page', '0'], 'STORAGE_PAGE_INVALID'],
    ['reject-author-selector', ['storage', 'usage', '--resource', 'file:1.json'], 'STORAGE_RESOURCE_UNSUPPORTED'],
    ['nonempty-bucket-remove', ['storage', 'bucket', 'remove', s.bucket, '--yes'], 'STORAGE_BUCKET_NOT_EMPTY'],
  ];
  if (!negatives.every(([label, args, error]) => command(o, label, args, work, undefined, error))) return false;
  const fixed = [
    ['bucket-list-before', ['storage', 'bucket', 'list'], s.beforeBuckets],
    ['bucket-create', ['storage', 'bucket', 'create', s.bucket, '--yes'], s.createdBucket],
    ['bucket-show', ['storage', 'bucket', 'show', s.bucket]],
    ['page-1', ['storage', 'list', '--bucket', s.bucket, '--page', '1'], s.pages?.[0]],
    ['page-2', ['storage', 'list', '--bucket', s.bucket, '--page', '2'], s.pages?.[1]],
    ['page-search', ['storage', 'list', '--bucket', s.bucket, '--search', 'page-'], s.search],
    ['page-beyond', ['storage', 'list', '--bucket', s.bucket, '--page', '3'], s.beyond],
    ['bucket-remove', ['storage', 'bucket', 'remove', s.bucket, '--yes']],
    ['buckets-after-cleanup', ['storage', 'bucket', 'list'], s.afterBuckets],
    ['empty-after-cleanup', ['storage', 'list', '--bucket', s.bucket], s.empty],
    ['recover-after-cleanup', ['storage', 'recover'], s.pending],
  ];
  if (!fixed.every(([label, args, result]) => command(o, label, args, work, result))) return false;
  if (
    !sdk(o, 'storage-final-buckets', '/v2/storages/buckets', s.sdkAfterBuckets, { bucketType: 1 }) ||
    ![1, 2].every((page) =>
      sdk(o, `storage-page-${page}`, `/v2/storages/buckets/${s.bucket}/objects`, s.sdkPages?.[page - 1], {
        skip: (page - 1) * 50,
        limit: 50,
      }),
    )
  )
    return false;
  for (const [index, object] of (s.uploads ?? []).entries()) {
    const kind = ['ordinary', 'theme', 'png'][index],
      name = kind ? { ordinary: 'ordinary.png', theme: 'theme.zip', png: 'image.png' }[kind] : 'page.txt';
    const args = [
      'storage',
      'upload',
      path.join(work, name),
      '--bucket',
      s.bucket,
      ...(kind ? [] : ['--name', `page-${String(index - 3).padStart(2, '0')}.txt`]),
      '--yes',
    ];
    if (!command(o, kind ? `${kind}-upload` : `page-upload-${index - 3}`, args, work, object)) return false;
    const before = s.cleanup?.find((r) => r.before.objectId === object.objectId)?.before;
    const oracle = s.cleanup?.find((r) => r.before.objectId === object.objectId)?.oracle;
    if (
      !command(o, `cleanup-read-${object.objectId}`, ['storage', 'show', object.objectId], work, before) ||
      !command(o, `cleanup-remove-${object.objectId}`, ['storage', 'remove', object.objectId, '--yes'], work) ||
      !sdk(o, `cleanup-object-${object.objectId}`, `/v2/storages/objects/${object.objectId}`, oracle)
    )
      return false;
  }
  return true;
}
export function storageNativeTrace(kind, o) {
  const s = o.facts.native?.[kind];
  if (!s) return false;
  const work = s.work,
    initialWork = path.join(o.root, `native-${kind}`),
    object = s.object,
    resourceId = s.resourceId,
    type = { ordinary: 'RT006003', theme: 'RT001', png: 'RT005001' }[kind];
  if (
    !command(
      o,
      `${kind}-upload`,
      [
        'storage',
        'upload',
        path.join(o.manager, { ordinary: 'ordinary.png', theme: 'theme.zip', png: 'image.png' }[kind]),
        '--bucket',
        o.facts.storage.bucket,
        '--yes',
      ],
      o.manager,
      object,
    )
  )
    return false;
  const args = [
    ['init', ['init', '.', '--storage-object', object.objectId, '--type', type, '--yes']],
    [
      'create',
      ['create', '--name', `qa-native-${kind}-${o.runId.slice(0, 12)}`, '--title', `Native ${kind}`, '--yes'],
      resourceId,
    ],
    ['prepare', ['create-version', '--prepare', '--yes']],
    ['attribute', ['version', 'attr', 'add', `名称=原生存储验证 键=native_note 值=${kind}`, '--yes']],
    ['first', ['create-version', '--yes']],
    ['update', ['update-version', '--version', '1.1.0', '--yes']],
  ];
  if (!args.every(([label, argv, result]) => command(o, `${kind}-${label}`, argv, initialWork, result))) return false;
  const versions = [
    ['first-read', '1.0.0', s.first],
    ['second-read', '1.1.0', s.second],
    ['retained-read', { ordinary: '1.1.0', theme: '1.4.0', png: '1.3.0' }[kind], s.afterDelete],
  ];
  if (
    !versions.every(([label, version, result]) =>
      sdk(o, `${kind}-${label}`, `/v2/resources/${resourceId}/versions/${version}`, result),
    )
  )
    return false;
  if (!sdk(o, `${kind}-retained-source`, `/v2/resources/${resourceId}`, s.finalSource)) return false;
  if (kind === 'theme')
    return (
      command(o, 'theme-bind', ['bind', resourceId, '--storage-object', object.objectId, '--yes'], work) &&
      command(o, 'theme-bind-update', ['update-version', '--version', '1.2.0', '--yes'], work) &&
      command(
        o,
        'theme-to-local',
        ['update-version', '--artifact', 'local.zip', '--version', '1.3.0', '--yes'],
        work,
      ) &&
      command(
        o,
        'theme-to-native',
        ['update-version', '--storage-object', object.objectId, '--version', '1.4.0', '--yes'],
        work,
      ) &&
      sdk(o, 'theme-bound-read', `/v2/resources/${resourceId}/versions/1.2.0`, s.bound) &&
      sdk(o, 'theme-native-final-read', `/v2/resources/${resourceId}/versions/1.4.0`, s.last)
    );
  if (kind === 'png')
    return (
      command(
        o,
        'png-replace',
        [
          'storage',
          'upload',
          path.join(o.manager, 'image.png'),
          '--bucket',
          o.facts.storage.bucket,
          '--replace',
          '--yes',
        ],
        o.manager,
        s.replacement,
      ) &&
      command(
        o,
        'png-pin-refused',
        ['update-version', '--version', '1.2.0', '--yes'],
        work,
        undefined,
        'STORAGE_SOURCE_CHANGED',
      ) &&
      command(o, 'png-reselect', ['version', 'set', '--storage-object', object.objectId, '--yes'], work) &&
      command(
        o,
        'png-import-attributes',
        ['version', 'draft', 'import-storage', object.objectId, '--groups', 'attributes', '--yes'],
        work,
      ) &&
      command(o, 'png-object-before-import', ['storage', 'show', object.objectId], o.manager, s.objectMetadata) &&
      sdk(o, 'png-imported-read', `/v2/resources/${resourceId}/versions/1.3.0`, s.last)
    );
  return true;
}

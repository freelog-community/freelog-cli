#!/usr/bin/env node
/** Real dev storage producer. Importing this module never authenticates or writes remotely. */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lifecycleFailure, openLifecycle, requireFact } from './acceptance/dev-lifecycle-runtime.mjs';
import { writeSuiteCases } from './acceptance/protocol.mjs';
import { nativeStorageResource, storageFiles } from './acceptance/storage-lifecycle-actions.mjs';
import { evaluateStorageLifecycle, storageLifecycleCases } from './acceptance/storage-lifecycle-evidence.mjs';

export async function runStorageLifecycle({ env = process.env, args = process.argv.slice(2) } = {}) {
  let context, cases;
  try {
    context = await openLifecycle('storage', env, args);
    const o = context.observations,
      manager = context.work('manager');
    o.manager = manager;
    context.login(manager, 'manager-login');
    const cli = (label, args, options) => context.cli(label, args, manager, options),
      s = (o.facts.storage = { bucket: `qa-st-${o.runId.slice(0, 18)}`, uploads: [], cleanup: [] });
    o.facts.native = {};
    s.usageBefore = cli('usage-before', ['storage', 'usage']);
    s.beforeBuckets = cli('bucket-list-before', ['storage', 'bucket', 'list']);
    requireFact(
      Array.isArray(s.beforeBuckets) &&
        s.beforeBuckets.length < 5 &&
        !s.beforeBuckets.some((b) => b.bucketName === s.bucket),
      'No unoccupied storage slot; no bucket was created.',
      'BLOCKED',
    );
    cli('bucket-invalid-name', ['storage', 'bucket', 'create', 'Invalid-Name', '--yes'], {
      errorCode: 'STORAGE_BUCKET_NAME',
    });
    s.createdBucket = cli('bucket-create', ['storage', 'bucket', 'create', s.bucket, '--yes']);
    cli('bucket-duplicate', ['storage', 'bucket', 'create', s.bucket, '--yes'], { errorCode: 'STORAGE_BUCKET_EXISTS' });
    cli('bucket-show', ['storage', 'bucket', 'show', s.bucket]);
    cli('invalid-page', ['storage', 'list', '--bucket', s.bucket, '--page', '0'], {
      errorCode: 'STORAGE_PAGE_INVALID',
    });
    cli('reject-author-selector', ['storage', 'usage', '--resource', 'file:1.json'], {
      errorCode: 'STORAGE_RESOURCE_UNSUPPORTED',
    });
    const files = await storageFiles(context, manager);
    for (const kind of ['ordinary', 'theme', 'png']) {
      const object = cli(`${kind}-upload`, ['storage', 'upload', files[kind], '--bucket', s.bucket, '--yes']);
      s.uploads.push(object);
      context.persist();
      requireFact(object.sha1 && object.objectId, 'Uploaded storage object identity incomplete.');
      await nativeStorageResource(context, kind, object, files[kind]);
    }
    cli('nonempty-bucket-remove', ['storage', 'bucket', 'remove', s.bucket, '--yes'], {
      errorCode: 'STORAGE_BUCKET_NOT_EMPTY',
    });
    const file = path.join(manager, 'page.txt');
    writeFileSync(file, o.runId);
    for (let index = 0; index < 48; index++) {
      s.uploads.push(
        cli(`page-upload-${index}`, [
          'storage',
          'upload',
          file,
          '--bucket',
          s.bucket,
          '--name',
          `page-${String(index).padStart(2, '0')}.txt`,
          '--yes',
        ]),
      );
      context.persist();
    }
    s.pages = [1, 2].map((page) =>
      cli(`page-${page}`, ['storage', 'list', '--bucket', s.bucket, '--page', String(page)]),
    );
    s.sdkPages = [];
    for (const page of [1, 2])
      s.sdkPages.push(
        await context.read(`storage-page-${page}`, () =>
          context.sdk.Storage.objectList({ bucketName: s.bucket, skip: (page - 1) * 50, limit: 50 }),
        ),
      );
    s.search = cli('page-search', ['storage', 'list', '--bucket', s.bucket, '--search', 'page-']);
    s.beyond = cli('page-beyond', ['storage', 'list', '--bucket', s.bucket, '--page', '3']);
    const pending = cli('before-cleanup-recover', ['storage', 'recover']);
    requireFact(pending.operations?.length === 0, 'Unknown storage writes prevent cleanup.');
    for (const object of s.uploads) {
      const before = cli(`cleanup-read-${object.objectId}`, ['storage', 'show', object.objectId]);
      const latest =
        Object.values(o.facts.native).find((n) => n.replacement?.objectId === object.objectId)?.replacement ?? object;
      const oracle = await context.read(`cleanup-object-${object.objectId}`, () =>
        context.sdk.Storage.objectDetails({ objectIdOrName: object.objectId }),
      );
      requireFact(
        [before, oracle].every(
          (row) =>
            row.objectId === object.objectId &&
            row.userId === o.owner.userId &&
            row.bucketName === s.bucket &&
            row.objectName === latest.objectName &&
            row.sha1 === latest.sha1,
        ),
        'Cleanup cannot prove current object ownership/content.',
      );
      cli(`cleanup-remove-${object.objectId}`, ['storage', 'remove', object.objectId, '--yes']);
      s.cleanup.push({ before, oracle, expectedSha1: latest.sha1, removed: true });
      context.persist();
    }
    s.empty = cli('empty-after-cleanup', ['storage', 'list', '--bucket', s.bucket]);
    requireFact(s.empty.total === 0, 'Owned bucket still has objects; not deleting.');
    cli('bucket-remove', ['storage', 'bucket', 'remove', s.bucket, '--yes']);
    s.afterBuckets = cli('buckets-after-cleanup', ['storage', 'bucket', 'list']);
    s.sdkAfterBuckets = await context.read('storage-final-buckets', () =>
      context.sdk.Storage.bucketList({ bucketType: 1 }),
    );
    s.pending = cli('recover-after-cleanup', ['storage', 'recover']);
    s.usageAfter = cli('usage-after', ['storage', 'usage']);
    for (const [kind, state] of Object.entries(o.facts.native)) {
      state.afterDelete = await context.read(`${kind}-retained-read`, () =>
        context.sdk.Resource.resourceVersionInfo1({ resourceId: state.resourceId, version: state.last.version }),
      );
      state.finalSource = await context.read(`${kind}-retained-source`, () =>
        context.sdk.Resource.info({ resourceIdOrName: state.resourceId }),
      );
    }
    o.finishedAt = new Date().toISOString();
    o.cleanup =
      'Only the 51 recorded owned objects and own new bucket removed; resources/versions retained; isolated workspaces retained for evidence.';
    context.persist();
    cases = storageLifecycleCases.map((leaf) => evaluateStorageLifecycle(leaf.id, o));
  } catch (error) {
    cases = lifecycleFailure(storageLifecycleCases, error, context?.observations);
  }
  if (context) writeSuiteCases(cases, env.FREELOG_TEST_SUITE_REPORT);
  return {
    cases,
    exitCode: cases.some((c) => c.status === 'FAIL') ? 1 : cases.some((c) => c.status !== 'PASS') ? 3 : 0,
  };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await runStorageLifecycle();
    console.log(JSON.stringify(result.cases.map(({ id, status }) => ({ id, status }))));
    process.exitCode = result.exitCode;
  } catch {
    console.error('Storage lifecycle evidence could not be persisted; details withheld.');
    process.exitCode = 1;
  }
}

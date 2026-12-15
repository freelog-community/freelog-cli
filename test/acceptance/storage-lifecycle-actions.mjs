/** Installed commands for three native-source lifecycles; SDK is only the independent oracle. */
import { createWriteStream, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { digest, lifecycleRepo, readJson, requireFact } from './dev-lifecycle-runtime.mjs';

export async function storageFiles(context, manager) {
  const { writeUniquePng } = await import('../scenario-helpers.mjs');
  const png = path.join(manager, 'image.png');
  writeUniquePng(png);
  const ordinary = path.join(manager, 'ordinary.png');
  writeUniquePng(ordinary);
  const theme = path.join(manager, 'theme.zip'),
    require = createRequire(path.join(lifecycleRepo, 'packages/cli/package.json'));
  await context.budget.call(
    () =>
      new Promise((resolve, reject) => {
        const output = createWriteStream(theme),
          zip = require('archiver')('zip');
        output.on('close', resolve);
        output.on('error', reject);
        zip.on('error', reject);
        zip.pipe(output);
        zip.append('<!doctype html><html><body>Native theme<script src="main.js"></script></body></html>', {
          name: 'index.html',
        });
        zip.append(`console.log(${JSON.stringify(context.observations.runId)})`, { name: 'main.js' });
        zip.finalize();
      }),
  );
  return { ordinary, theme, png };
}

export async function nativeStorageResource(context, kind, object, file) {
  const o = context.observations,
    work = context.work(`native-${kind}`),
    type = { ordinary: 'RT006003', theme: 'RT001', png: 'RT005001' }[kind];
  const text = (label, args, cwd = work) => context.cli(`${kind}-${label}`, args, cwd, { format: 'text' });
  context.login(work, `${kind}-login`);
  text('init', ['init', '.', '--storage-object', object.objectId, '--type', type, '--yes']);
  const resourceId = text('create', [
    'create',
    '--name',
    `qa-native-${kind}-${o.runId.slice(0, 12)}`,
    '--title',
    `Native ${kind}`,
    '--yes',
  ]).trim();
  requireFact(/^[a-f0-9]{24}$/u.test(resourceId), 'Native shell did not return an exact resource ID.');
  const state = { resourceId, object, type, work, identity: readJson(path.join(work, '.freelog/1.json')) };
  o.facts.native[kind] = state;
  context.persist();
  text('prepare', ['create-version', '--prepare', '--yes']);
  text('attribute', ['version', 'attr', 'add', `名称=原生存储验证 键=native_note 值=${kind}`, '--yes']);
  if (kind === 'theme') {
    text('system', ['version', 'attr', 'set', '键=bundleTool 值=Vite', '--yes']);
    text('option', ['version', 'option', 'add', '名称=原生配置 键=native 方式=文本 默认=stable', '--yes']);
  }
  text('first', ['create-version', '--yes']);
  const version = (label, version) =>
    context.read(`${kind}-${label}`, () => context.sdk.Resource.resourceVersionInfo1({ resourceId, version }));
  state.first = await version('first-read', '1.0.0');
  text('update', ['update-version', '--version', '1.1.0', '--yes']);
  state.second = await version('second-read', '1.1.0');
  state.last = state.second;
  if (kind === 'theme') {
    const bound = context.work('theme-bound');
    context.login(bound, 'theme-bound-login');
    text('bind', ['bind', resourceId, '--storage-object', object.objectId, '--yes'], bound);
    text('bind-update', ['update-version', '--version', '1.2.0', '--yes'], bound);
    state.bound = await version('bound-read', '1.2.0');
    writeFileSync(path.join(bound, 'local.zip'), readFileSync(file));
    text('to-local', ['update-version', '--artifact', 'local.zip', '--version', '1.3.0', '--yes'], bound);
    state.localIdentity = readJson(path.join(bound, '.freelog/1.json'));
    text('to-native', ['update-version', '--storage-object', object.objectId, '--version', '1.4.0', '--yes'], bound);
    state.nativeIdentity = readJson(path.join(bound, '.freelog/1.json'));
    state.last = await version('native-final-read', '1.4.0');
    state.work = bound;
  }
  if (kind === 'png') {
    const { writeUniquePng } = await import('../scenario-helpers.mjs');
    writeUniquePng(file);
    state.replacement = context.cli(
      'png-replace',
      ['storage', 'upload', file, '--bucket', o.facts.storage.bucket, '--replace', '--yes'],
      o.manager,
    );
    requireFact(
      state.replacement.objectId === object.objectId && state.replacement.sha1 === digest(readFileSync(file), 'sha1'),
      'Replacement identity/hash mismatch.',
    );
    context.cli('png-pin-refused', ['update-version', '--version', '1.2.0', '--yes'], work, {
      errorCode: 'STORAGE_SOURCE_CHANGED',
    });
    state.changedDraftAbsent = !existsSync(path.join(work, '.freelog/1.version.json'));
    text('reselect', ['version', 'set', '--storage-object', object.objectId, '--yes']);
    text('reselect-update', ['update-version', '--version', '1.2.0', '--yes']);
    state.last = await version('reselected-read', '1.2.0');
    text('pull-for-import', ['version', 'draft', 'pull', '--yes']);
    state.beforeImport = readJson(path.join(work, '.freelog/1.version.json'));
    state.importIdentityBefore = readJson(path.join(work, '.freelog/1.json'));
    state.objectMetadata = context.cli(
      'png-object-before-import',
      ['storage', 'show', object.objectId],
      context.observations.manager,
    );
    context.cli(
      'png-import-attributes',
      ['version', 'draft', 'import-storage', object.objectId, '--groups', 'attributes', '--yes'],
      work,
    );
    state.imported = readJson(path.join(work, '.freelog/1.version.json'));
    state.importIdentityAfter = readJson(path.join(work, '.freelog/1.json'));
    text('imported-update', ['update-version', '--version', '1.3.0', '--yes']);
    state.last = await version('imported-read', '1.3.0');
  }
  context.persist();
  return state;
}

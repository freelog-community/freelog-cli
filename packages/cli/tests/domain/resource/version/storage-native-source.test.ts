import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loginAccount } from '../../../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../../../src/domain/env';
import { runCreateVersion } from '../../../../src/domain/resource/version/createVersion';
import { uploadAndAnalyze, type FileApis } from '../../../../src/domain/resource/version/file';
import { assertStorageSourceCurrent, loadStorageSource } from '../../../../src/domain/resource/version/storageSource';
import { runUpdateVersion } from '../../../../src/domain/resource/version/updateVersion';
import { draftFilePath, readDraft, writeDraft } from '../../../../src/local/draft';
import { createIdentity, identityFilePath, readIdentity } from '../../../../src/local/identity';
import type { StorageSource } from '../../../../src/local/types';
let cwd: string;
const source: StorageSource = {
  objectId: 'object-1',
  bucketId: 'bucket-1',
  bucketName: 'bucket',
  objectName: 'file.png',
  sha1: 'a'.repeat(40),
  ownerUserId: 7,
  env: 'test',
};
const ok = (data: unknown) => ({ ret: 0, errCode: 0, data });
let object: Record<string, unknown>;
function apis(): FileApis {
  return {
    objectDetails: async () => ok(object),
    bucketDetails: async () => ok({ bucketName: 'bucket', userId: 7 }),
    getResourceBySha1: async () => ok([]),
    filesInfo: async () => ({ ret: 0, errCode: 0, data: { sha1: source.sha1, metaInfoArray: [] } }),
    getByCode: async () =>
      ok({
        code: 'RT006003',
        attrs: [],
        resourceConfig: { fileCommitMode: [1, 2], fileMaxSize: 200, fileMaxSizeUnit: 1 },
      }),
    uploadFile: vi.fn(async () => {
      throw new Error('must not upload');
    }),
    fileIsExist: vi.fn(async () => {
      throw new Error('must not probe/upload file');
    }),
  };
}
beforeEach(async () => {
  cwd = mkdtempSync(path.join(os.tmpdir(), 'freelog-native-source-'));
  applyCliEnv({ flag: 'test' });
  await loginAccount({
    cwd,
    homeDir: cwd,
    loginName: 'alice',
    password: 'synthetic',
    loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 'synthetic' } }),
  });
  object = {
    ...source,
    userId: 7,
    customPropertyDescriptors: [],
    systemProperty: { fileSize: 7, fileSizeUnit: 'bytes' },
  };
  createIdentity(cwd, {
    subject: 'resource',
    typeCode: 'RT006003',
    storageSource: source,
    resourceId: 'resource',
    resourceName: 'alice/resource',
    name: 'resource',
    env: 'test',
  });
});
afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
  resetEnvForTests();
});
it('native preparation pins SHA1 and filename without downloading or uploading', async () => {
  const f = apis();
  await uploadAndAnalyze({ cwd, homeDir: cwd, identity: readIdentity(cwd, 1), apis: f });
  expect(readDraft(cwd, 1)).toMatchObject({ fileSha1: source.sha1, filename: 'file.png', analyzedSha1: null });
  expect(f.uploadFile).not.toHaveBeenCalled();
  expect(f.fileIsExist).not.toHaveBeenCalled();
});
it.each(['object', 'bucket'] as const)('冲突%s信封不得消费原生来源或改稿', async (kind) => {
  const f = apis();
  const bucketDetails = vi.fn(async () => ({
    ...ok({ bucketName: 'bucket', userId: 7 }),
    ...(kind === 'bucket' ? { errcode: 2 } : {}),
  }));
  const before = readFileSync(identityFilePath(cwd, 1));
  await expect(
    uploadAndAnalyze({
      cwd,
      homeDir: cwd,
      identity: readIdentity(cwd, 1),
      apis: {
        ...f,
        objectDetails: async () => ({ ...ok(object), ...(kind === 'object' ? { errcode: 2 } : {}) }),
        bucketDetails,
      },
    }),
  ).rejects.toMatchObject({ code: 'STORAGE_SOURCE_READ_FAILED' });
  if (kind === 'object') expect(bucketDetails).not.toHaveBeenCalled();
  expect(f.uploadFile).not.toHaveBeenCalled();
  expect(readDraft(cwd, 1)).toBeUndefined();
  expect(readFileSync(identityFilePath(cwd, 1))).toEqual(before);
});
it.each([{ errcode: 0 }, { errCode: 0, errcode: 0 }])('合法别名对象和空间信封仍可固定原生来源：%j', async (codes) => {
  const result = await loadStorageSource({
    cwd,
    homeDir: cwd,
    objectId: source.objectId,
    yes: true,
    apis: {
      ...apis(),
      objectDetails: async () => ({ ret: 0, ...codes, data: object }),
      bucketDetails: async () => ({ ret: 0, ...codes, data: { bucketName: 'bucket', userId: 7 } }),
    },
  });
  expect(result.source).toEqual(source);
  expect(readDraft(cwd, 1)).toBeUndefined();
});
it('changing only object metadata does not invalidate the pinned source', async () => {
  object.customPropertyDescriptors = [{ key: 'changed' }];
  await expect(assertStorageSourceCurrent({ cwd, homeDir: cwd, apis: apis() }, source)).resolves.toBeUndefined();
});
it.each([{ sha1: 'b'.repeat(40) }, { bucketId: 'another' }, { userId: 8 }])(
  'object identity change stops preparation: %j',
  async (patch) => {
    object = { ...object, ...patch };
    const raw = readFileSync(identityFilePath(cwd, 1));
    await expect(
      uploadAndAnalyze({ cwd, homeDir: cwd, identity: readIdentity(cwd, 1), apis: apis() }),
    ).rejects.toThrow();
    expect(readFileSync(identityFilePath(cwd, 1))).toEqual(raw);
  },
);
it('failed parsing preserves original identity and exact draft bytes', async () => {
  writeDraft(cwd, 1, { description: 'keep', baseUpcastResources: [], authExcludedItems: [] });
  const file = draftFilePath(cwd, 1),
    raw = readFileSync(file),
    identity = readFileSync(identityFilePath(cwd, 1));
  await expect(
    uploadAndAnalyze({
      cwd,
      homeDir: cwd,
      identity: readIdentity(cwd, 1),
      apis: {
        ...apis(),
        filesInfo: async () => {
          throw new Error('synthetic');
        },
      },
    }),
  ).rejects.toThrow();
  expect(readFileSync(file)).toEqual(raw);
  expect(readFileSync(identityFilePath(cwd, 1))).toEqual(identity);
});
it('an external draft edit during type metadata reading survives unchanged', async () => {
  writeDraft(cwd, 1, { description: 'before', baseUpcastResources: [], authExcludedItems: [] });
  const file = draftFilePath(cwd, 1);
  await expect(
    uploadAndAnalyze({
      cwd,
      homeDir: cwd,
      identity: readIdentity(cwd, 1),
      apis: {
        ...apis(),
        filesInfo: async () => {
          writeFileSync(file, 'external bytes');
          return { ret: 0, errCode: 0, data: { metaInfoArray: [] } };
        },
      },
    }),
  ).rejects.toMatchObject({ code: 'STORAGE_DRAFT_CHANGED' });
  expect(readFileSync(file, 'utf8')).toBe('external bytes');
});
it('a foreign-author file cannot be selected', async () => {
  await expect(
    loadStorageSource({
      cwd,
      homeDir: cwd,
      objectId: source.objectId,
      yes: true,
      apis: { ...apis(), getResourceBySha1: async () => ok([{ resourceId: 'other', userId: 8 }]) },
    }),
  ).rejects.toMatchObject({ code: 'STORAGE_SOURCE_USED_BY_OTHER' });
});
it('first release and a later version both use the native content source', async () => {
  let latest: string | undefined;
  const f = apis(),
    post = vi.fn(async (p: Record<string, unknown>) => {
      latest = String(p.version);
      return ok({});
    });
  const api = {
    ...f,
    info: async () =>
      ok({
        resourceId: 'resource',
        userId: 7,
        status: 4,
        subjectType: 1,
        latestVersion: latest,
        baseUpcastResources: [],
      }),
    createVersion: post,
    resourceVersionInfo1: async ({ version }: Record<string, unknown>) =>
      ok({
        resourceId: 'resource',
        version,
        fileSha1: source.sha1,
        filename: 'file.png',
        description: 'keep',
        dependencies: [],
        customPropertyDescriptors: [],
        systemPropertyDescriptors: [],
        authExcludedItems: [],
        upcastResources: [],
      }),
  };
  expect(await runCreateVersion({ cwd, homeDir: cwd, yes: true, apis: api })).toEqual({
    resourceId: 'resource',
    outcome: 'published',
    version: '1.0.0',
    draftRetained: false,
  });
  expect(await runUpdateVersion({ cwd, homeDir: cwd, yes: true, version: '1.1.0', apis: api })).toEqual({
    resourceId: 'resource',
    outcome: 'published',
    version: '1.1.0',
    draftRetained: false,
  });
  expect(post.mock.calls.map(([p]) => [p.version, p.fileSha1, p.filename])).toEqual([
    ['1.0.0', source.sha1, 'file.png'],
    ['1.1.0', source.sha1, 'file.png'],
  ]);
  expect(f.uploadFile).not.toHaveBeenCalled();
});

function releaseApis(latest?: string) {
  return {
    ...apis(),
    info: async () =>
      ok({
        resourceId: 'resource',
        userId: 7,
        status: 4,
        subjectType: 1,
        latestVersion: latest,
        baseUpcastResources: [],
      }),
    createVersion: vi.fn(async (_params: Record<string, unknown>) => ok({})),
    resourceVersionInfo1: async ({ version }: Record<string, unknown>) =>
      ok({
        resourceId: 'resource',
        version,
        fileSha1: source.sha1,
        filename: 'file.png',
        dependencies: [],
        customPropertyDescriptors: [],
        systemPropertyDescriptors: [],
        authExcludedItems: [],
        upcastResources: [],
      }),
  };
}
it.each(['first', 'update'])('direct storage to local %s release uses the committed identity', async (kind) => {
  writeFileSync(path.join(cwd, 'local.png'), 'local content');
  const { createHash } = await import('node:crypto');
  const sha = createHash('sha1').update('local content').digest('hex');
  const api = {
    ...releaseApis(kind === 'update' ? '1.0.0' : undefined),
    fileIsExist: async () => ok({ isExisting: true }),
    filesInfo: async () => ({ ret: 0, errCode: 0, data: { sha1: sha, metaInfoArray: [] } }),
  };
  const input = { cwd, homeDir: cwd, yes: true, artifact: 'local.png', apis: api };
  await expect(
    kind === 'first' ? runCreateVersion(input) : runUpdateVersion({ ...input, version: '1.1.0' }),
  ).resolves.toEqual({
    resourceId: 'resource',
    outcome: 'published',
    version: kind === 'first' ? '1.0.0' : '1.1.0',
    draftRetained: false,
  });
  expect(readIdentity(cwd, 1)).toMatchObject({ filePath: 'local.png' });
  expect(readIdentity(cwd, 1).storageSource).toBeUndefined();
  expect(api.createVersion).toHaveBeenCalledTimes(1);
  expect(sha).not.toBe(source.sha1);
  expect(api.createVersion).toHaveBeenCalledWith(
    expect.objectContaining({
      resourceId: 'resource',
      version: kind === 'first' ? '1.0.0' : '1.1.0',
      fileSha1: sha,
      filename: 'local.png',
    }),
  );
});
it.each([false, true])('native update preserves external draft made while fetching base (reset=%s)', async (reset) => {
  if (reset)
    writeDraft(cwd, 1, {
      fromVersion: '1.0.0',
      description: 'initial',
      baseUpcastResources: [],
      authExcludedItems: [],
    });
  const api = releaseApis('1.0.0'),
    base = api.resourceVersionInfo1;
  api.resourceVersionInfo1 = async (p) => {
    writeFileSync(draftFilePath(cwd, 1), 'external bytes');
    return base(p);
  };
  await expect(
    runUpdateVersion({
      cwd,
      homeDir: cwd,
      yes: true,
      version: '1.1.0',
      reset,
      confirmReset: async () => true,
      apis: api,
    }),
  ).rejects.toMatchObject({ code: 'STORAGE_DRAFT_CHANGED' });
  expect(readFileSync(draftFilePath(cwd, 1), 'utf8')).toBe('external bytes');
  expect(api.createVersion).not.toHaveBeenCalled();
});
it('native reset preserves an external edit during confirmation', async () => {
  writeDraft(cwd, 1, { description: 'initial', baseUpcastResources: [], authExcludedItems: [] });
  const api = releaseApis();
  await expect(
    runCreateVersion({
      cwd,
      homeDir: cwd,
      yes: true,
      reset: true,
      confirmReset: async () => {
        writeFileSync(draftFilePath(cwd, 1), 'confirmation edit');
        return true;
      },
      apis: api,
    }),
  ).rejects.toMatchObject({ code: 'STORAGE_DRAFT_CHANGED' });
  expect(readFileSync(draftFilePath(cwd, 1), 'utf8')).toBe('confirmation edit');
  expect(api.createVersion).not.toHaveBeenCalled();
});

it('init adopts native storage without creating a placeholder artifact', async () => {
  const { initProject } = await import('../../../../src/domain/init/scaffold');
  const created = await initProject({
    cwd,
    dir: 'native-project',
    typeCode: 'RT006003',
    storageObject: source.objectId,
    homeDir: cwd,
    storageApis: apis(),
    yes: true,
    typeValidator: async (code) => ({ code, name: 'PNG', isTerminate: true, status: 1, subjectType: 1 }),
  });
  expect(created.storageSource).toEqual(source);
  expect(created.filePath).toBeUndefined();
  expect(readIdentity(path.join(cwd, 'native-project'), 1)).toEqual(created);
});
it.each(['create', 'bind'])('%s accepts a native source without a local artifact', async (kind) => {
  const { unlinkSync } = await import('node:fs');
  unlinkSync(identityFilePath(cwd, 1));
  const info = {
    resourceId: 'resource',
    resourceName: 'alice/resource',
    resourceTitle: 'Resource',
    resourceTypeCode: 'RT006003',
    subjectType: 1,
    userId: 7,
    status: 4,
  };
  let created;
  if (kind === 'create') {
    const { createResource } = await import('../../../../src/domain/resource/create');
    created = await createResource({
      cwd,
      homeDir: cwd,
      title: 'Resource',
      type: 'RT006003',
      name: 'resource',
      storageObject: source.objectId,
      yes: true,
      apis: {
        ...apis(),
        getByCode: async () => ok({ code: 'RT006003', name: 'PNG', isTerminate: true, status: 1, subjectType: 1 }),
        info: async () => ok(null),
        create: async () => ok(info),
      },
    });
  } else {
    const { bindResource } = await import('../../../../src/domain/resource/bind');
    created = await bindResource({
      cwd,
      homeDir: cwd,
      target: 'resource',
      storageObject: source.objectId,
      yes: true,
      apis: { ...apis(), info: async () => ok(info) },
    });
  }
  expect(created.storageSource).toEqual(source);
  expect(created.filePath).toBeUndefined();
  expect(readDraft(cwd, 1)).toBeUndefined();
});
it('version set switches both sources and leaves the draft byte-identical', async () => {
  const { setIdentityFilePath, setIdentityStorageSource } =
    await import('../../../../src/domain/resource/version/setPath');
  writeFileSync(path.join(cwd, 'local.png'), 'local');
  writeDraft(cwd, 1, { description: 'kept', baseUpcastResources: [], authExcludedItems: [] });
  const before = readFileSync(draftFilePath(cwd, 1));
  setIdentityFilePath(cwd, { artifact: 'local.png' });
  expect(readIdentity(cwd, 1).storageSource).toBeUndefined();
  expect(readIdentity(cwd, 1).filePath).toBe('local.png');
  await setIdentityStorageSource(cwd, { homeDir: cwd, storageObject: source.objectId, yes: true, apis: apis() });
  expect(readIdentity(cwd, 1).storageSource).toEqual(source);
  expect(readIdentity(cwd, 1).filePath).toBeUndefined();
  expect(readFileSync(draftFilePath(cwd, 1))).toEqual(before);
});
it.each(['first', 'update'])('native %s reset succeeds after confirmation and preserves source', async (kind) => {
  writeDraft(cwd, 1, {
    ...(kind === 'update' ? { fromVersion: '1.0.0' } : {}),
    description: 'old draft',
    baseUpcastResources: [],
    authExcludedItems: [],
  });
  const api = releaseApis(kind === 'update' ? '1.0.0' : undefined),
    confirmReset = vi.fn(async () => true);
  const input = { cwd, homeDir: cwd, yes: true, reset: true, confirmReset, apis: api };
  await expect(
    kind === 'first' ? runCreateVersion(input) : runUpdateVersion({ ...input, version: '1.1.0' }),
  ).resolves.toEqual({
    resourceId: 'resource',
    outcome: 'published',
    version: kind === 'first' ? '1.0.0' : '1.1.0',
    draftRetained: false,
  });
  expect(confirmReset).toHaveBeenCalledTimes(1);
  expect(readIdentity(cwd, 1).storageSource).toEqual(source);
  expect(readDraft(cwd, 1)).toBeUndefined();
});

it.each(['init', 'bind', 'prepare'])(
  'occupied native %s asks the supplied port and cancellation preserves state',
  async (kind) => {
    const { headlessPrompts } = await import('../../../../src/core/headlessInteraction');
    const { CliError } = await import('../../../../src/core/errors');
    const { existsSync } = await import('node:fs');
    const confirmWrite = vi.fn(async () => {
      throw new CliError('cancelled', 'FORM_CANCELLED');
    });
    const prompts = { ...headlessPrompts, isInteractive: () => true, confirmWrite };
    const ownedApis = { ...releaseApis(), getResourceBySha1: async () => ok([{ resourceId: 'another', userId: 7 }]) };
    const before = readFileSync(identityFilePath(cwd, 1));
    let run: Promise<unknown>;
    if (kind === 'init') {
      const { initProject } = await import('../../../../src/domain/init/scaffold');
      run = initProject({
        cwd,
        dir: 'new-native',
        typeCode: 'RT006003',
        storageObject: source.objectId,
        homeDir: cwd,
        storageApis: ownedApis,
        prompts,
        typeValidator: async (code) => ({ code, name: 'PNG', isTerminate: true, status: 1, subjectType: 1 }),
      });
    } else if (kind === 'bind') {
      const { bindResource } = await import('../../../../src/domain/resource/bind');
      run = bindResource({
        cwd,
        homeDir: cwd,
        target: 'resource',
        storageObject: source.objectId,
        prompts,
        apis: {
          ...ownedApis,
          info: async () =>
            ok({
              resourceId: 'resource',
              resourceName: 'alice/resource',
              resourceTitle: 'Resource',
              resourceTypeCode: 'RT006003',
              subjectType: 1,
              userId: 7,
              status: 4,
            }),
        },
      });
    } else
      run = runCreateVersion({
        cwd,
        homeDir: cwd,
        prepare: true,
        storageObject: source.objectId,
        prompts,
        apis: ownedApis,
      });
    await expect(run).rejects.toMatchObject({ code: 'FORM_CANCELLED' });
    expect(confirmWrite).toHaveBeenCalledTimes(1);
    expect(confirmWrite.mock.calls[0]).toEqual([expect.any(String), undefined, 'stderr']);
    expect(readFileSync(identityFilePath(cwd, 1))).toEqual(before);
    expect(readDraft(cwd, 1)).toBeUndefined();
    expect(existsSync(path.join(cwd, 'new-native'))).toBe(false);
  },
);
it('occupied native prepare accepts the supplied terminal decision without --yes', async () => {
  const { headlessPrompts } = await import('../../../../src/core/headlessInteraction');
  const confirmWrite = vi.fn(async (preview) => String(preview));
  await expect(
    runCreateVersion({
      cwd,
      homeDir: cwd,
      prepare: true,
      storageObject: source.objectId,
      prompts: { ...headlessPrompts, isInteractive: () => true, confirmWrite },
      apis: { ...releaseApis(), getResourceBySha1: async () => ok([{ resourceId: 'another', userId: 7 }]) },
    }),
  ).resolves.toEqual({ resourceId: 'resource', outcome: 'prepared', version: null, draftRetained: true });
  expect(confirmWrite).toHaveBeenCalledTimes(1);
  expect(readDraft(cwd, 1)?.fileSha1).toBe(source.sha1);
});

it.each([false, true])('native update maps dependency read DTO to exact write DTO (reset=%s)', async (reset) => {
  if (reset)
    writeDraft(cwd, 1, {
      fromVersion: '1.0.0',
      description: 'discard this',
      baseUpcastResources: [],
      authExcludedItems: [],
    });
  const base = releaseApis('1.0.0');
  const descriptors = [
    { key: 'attr', name: 'Attribute', type: 'readonlyText', defaultValue: 'kept', remark: 'custom' },
    {
      key: 'options_mode',
      name: 'Mode',
      type: 'select',
      defaultValue: 'first',
      candidateItems: ['first', 'second'],
      remark: 'option',
    },
  ];
  const readDto = {
    resourceId: 'dep',
    resourceName: 'alice/dep',
    versionRange: '>=1.0.0 <2.0.0',
    resourceTitle: 'Extra read field',
  };
  const api = {
    ...base,
    getByCode: async () =>
      ok({
        code: 'RT006003',
        name: 'PNG',
        status: 1,
        isTerminate: true,
        subjectType: 1,
        supportOptionalConfig: 2,
        resourceConfig: { fileCommitMode: [1, 2], fileMaxSize: 200, fileMaxSizeUnit: 1 },
        attrs: [],
      }),
    resourceVersionInfo1: async (p: Record<string, unknown>) => {
      const result = await base.resourceVersionInfo1(p);
      return {
        ...result,
        data: {
          ...(result.data as Record<string, unknown>),
          description: 'kept description',
          customPropertyDescriptors: descriptors,
          dependencies: [readDto],
        },
      };
    },
  };
  await expect(
    runUpdateVersion({
      cwd,
      homeDir: cwd,
      yes: true,
      version: '1.1.0',
      reset,
      confirmReset: async () => true,
      apis: api,
    }),
  ).resolves.toEqual({ resourceId: 'resource', outcome: 'published', version: '1.1.0', draftRetained: false });
  const payload = api.createVersion.mock.calls[0]![0];
  expect(payload.dependencies).toEqual([{ resourceId: 'dep', versionRange: '>=1.0.0 <2.0.0' }]);
  expect(payload.customPropertyDescriptors).toEqual(descriptors);
  expect(payload.description).toBe('kept description');
  expect(payload.inputAttrs).toEqual([]);
});
it.each(
  [
    null,
    {},
    [null],
    [{ resourceId: 'dep' }],
    [{ resourceId: '', versionRange: '*' }],
    [{ resourceId: 'dep', versionRange: '' }],
    [{ resourceId: 'dep', versionRange: 'nonsense' }],
  ].map((raw) => [raw]),
)('native update rejects incomplete dependency read DTO without inventing fields: %j', async (dependencies) => {
  const base = releaseApis('1.0.0');
  const api = {
    ...base,
    resourceVersionInfo1: async (p: Record<string, unknown>) => {
      const r = await base.resourceVersionInfo1(p);
      return { ...r, data: { ...(r.data as Record<string, unknown>), dependencies } };
    },
  };
  await expect(runUpdateVersion({ cwd, homeDir: cwd, yes: true, version: '1.1.0', apis: api })).rejects.toMatchObject({
    code: 'VERSION_INFO_INVALID',
  });
  expect(api.createVersion).not.toHaveBeenCalled();
  expect(readDraft(cwd, 1)).toBeUndefined();
});

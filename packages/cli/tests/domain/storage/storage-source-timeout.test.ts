import { existsSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { useDomainWorkspace, loginDomainWorkspace } from '../../helpers/domain-workspace';
import { loadStorageSource, type StorageSourceApis } from '../../../src/domain/resource/version/storageSource';
import { initProject } from '../../../src/domain/init/scaffold';
import { initLockFilePath } from '../../../src/local/lock';
import { FServiceAPI } from '../../../src/platform/api';

vi.mock('../../../src/platform/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/platform/api')>();
  return {
    ...actual,
    FServiceAPI: {
      ...actual.FServiceAPI,
      Resource: { ...actual.FServiceAPI.Resource },
      Storage: { ...actual.FServiceAPI.Storage },
    },
  };
});

let cwd: string, homeDir: string;
useDomainWorkspace((workspace) => {
  cwd = workspace.cwd;
  homeDir = workspace.homeDir;
});
beforeEach(async () => {
  await loginDomainWorkspace(cwd, homeDir);
});
const object = {
  objectId: 'object-1',
  bucketId: 'bucket-1',
  bucketName: 'bucket',
  objectName: 'photo.png',
  sha1: 'a'.repeat(40),
  userId: 7,
};
const ok = (data: unknown) => ({ ret: 0, errCode: 0, data });
const bucket = { bucketName: 'bucket', userId: 7 };

it.each(['objectDetails', 'bucketDetails', 'getResourceBySha1'] as const)(
  '%s stops after thirty seconds instead of waiting indefinitely',
  async (endpoint) => {
    let release!: (value: unknown) => void;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    const apis: StorageSourceApis = {
      objectDetails: async () => ok(object),
      bucketDetails: async () => ok(bucket),
      getResourceBySha1: async () => ok([]),
    };
    apis[endpoint] = () => held;
    const late = endpoint === 'objectDetails' ? ok(object) : endpoint === 'bucketDetails' ? ok(bucket) : ok([]);
    vi.useFakeTimers();
    let outcome = 'pending';
    const run = loadStorageSource({ cwd, homeDir, objectId: object.objectId, yes: true, apis }).then(
      () => {
        outcome = 'success';
      },
      (error) => {
        outcome = error.code;
      },
    );
    try {
      await vi.advanceTimersByTimeAsync(30_001);
      expect(outcome).toBe('STORAGE_SOURCE_READ_FAILED');
    } finally {
      release(late);
      await run;
      vi.useRealTimers();
    }
  },
);

it('init releases its lock on timeout and a late object response cannot create an identity', async () => {
  const target = path.join(cwd, 'native-timeout');
  let release!: (value: unknown) => void;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  vi.useFakeTimers();
  let outcome = 'pending';
  const run = initProject({
    cwd,
    homeDir,
    dir: target,
    typeCode: 'RT006003',
    storageObject: object.objectId,
    yes: true,
    typeValidator: async () => ({ code: 'RT006003', isTerminate: true, status: 1 }) as never,
    storageApis: {
      objectDetails: () => held,
      bucketDetails: async () => ok(bucket),
      getResourceBySha1: async () => ok([]),
    },
  }).then(
    () => {
      outcome = 'success';
    },
    (error) => {
      outcome = error.code;
    },
  );
  try {
    await vi.advanceTimersByTimeAsync(30_001);
    expect(outcome).toBe('STORAGE_SOURCE_READ_FAILED');
    expect(existsSync(initLockFilePath(target))).toBe(false);
    expect(existsSync(target)).toBe(false);
  } finally {
    release(ok(object));
    await run;
    vi.useRealTimers();
  }
  expect(existsSync(target)).toBe(false);
  expect(existsSync(initLockFilePath(target))).toBe(false);
});

it.each(['objectDetails', 'bucketDetails', 'getResourceBySha1'] as const)(
  'default %s wrapper supplies a real request deadline and abort signal',
  async (endpoint) => {
    const values = { objectDetails: ok(object), bucketDetails: ok(bucket), getResourceBySha1: ok([]) };
    const controls: unknown[] = [];
    const capture = async (_params: unknown, control: unknown) => {
      controls.push(control);
      return values[endpoint];
    };
    if (endpoint === 'objectDetails')
      vi.spyOn(FServiceAPI.Storage, 'objectDetails').mockImplementation(capture as never);
    else if (endpoint === 'bucketDetails')
      vi.spyOn(FServiceAPI.Storage, 'bucketDetails').mockImplementation(capture as never);
    else vi.spyOn(FServiceAPI.Resource, 'getResourceBySha1').mockImplementation(capture as never);
    const apis: StorageSourceApis = {
      objectDetails: async () => ok(object),
      bucketDetails: async () => ok(bucket),
      getResourceBySha1: async () => ok([]),
    };
    delete apis[endpoint];
    await loadStorageSource({ cwd, homeDir, objectId: object.objectId, yes: true, apis });
    expect(controls.length).toBeGreaterThan(0);
    for (const control of controls) {
      expect(control).toMatchObject({ timeout: 30_000, signal: expect.any(AbortSignal) });
      expect((control as { signal: AbortSignal }).signal.aborted).toBe(false);
    }
  },
);

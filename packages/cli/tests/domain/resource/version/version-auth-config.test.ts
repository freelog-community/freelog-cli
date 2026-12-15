import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loginAccount } from '../../../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../../../src/domain/env';
import { runCreateVersion } from '../../../../src/domain/resource/version/createVersion';
import { draftPull } from '../../../../src/domain/resource/version/draftPull';
import * as upload from '../../../../src/domain/resource/version/file';
import * as submission from '../../../../src/domain/resource/version/submit';
import { runUpdateVersion } from '../../../../src/domain/resource/version/updateVersion';
import { draftFilePath, prepareDraft, readDraft, writeDraft } from '../../../../src/local/draft';
import { createIdentity, identityFilePath } from '../../../../src/local/identity';
import type { VersionDraft } from '../../../../src/local/types';
import { FServiceAPI } from '../../../../src/platform/api';
import { filePreparationFixture, fileTypeFixture } from '../../../helpers/domain-workspace';

describe('P05 unsupported authorization configuration must never be erased', () => {
  let cwd: string, homeDir: string;
  const fields = ['baseUpcastResources', 'authExcludedItems'] as const;
  const info = (patch = {}) => ({
    ret: 0,
    errCode: 0,
    data: {
      resourceId: 'resource_p05',
      userId: 7,
      status: 4,
      subjectType: 1,
      latestVersion: '1.0.0',
      baseUpcastResources: [],
      ...patch,
    },
  });
  const source = (patch = {}) => ({
    ret: 0,
    errCode: 0,
    data: {
      resourceId: 'resource_p05',
      version: '1.0.0',
      fileSha1: 'source-sha',
      filename: 'file.txt',
      dependencies: [],
      ...patch,
    },
  });
  const raw = () => readFileSync(draftFilePath(cwd, 1));
  beforeEach(async () => {
    vi.spyOn(FServiceAPI.Resource, 'getResourceTypeInfoByCode').mockImplementation(
      async ({ code }) => fileTypeFixture(code) as never,
    );
    vi.spyOn(FServiceAPI.Resource, 'getResourceBySha1').mockResolvedValue({ ret: 0, errCode: 0, data: [] } as never);
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-p05-'));
    homeDir = mkdtempSync(path.join(tmpdir(), 'freelog-p05-home-'));
    applyCliEnv({ flag: 'test' });
    await loginAccount({
      cwd,
      homeDir,
      loginName: 'alice',
      password: 'synthetic',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 'synthetic' } }),
    });
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'resource_p05',
      resourceName: 'alice/p05',
      name: 'p05',
      typeCode: 'TEXT',
      filePath: 'file.txt',
      env: 'test',
    });
    writeFileSync(path.join(cwd, 'file.txt'), 'fixture');
    writeDraft(cwd, 1, {
      fromVersion: '1.0.0',
      fileSha1: 'source-sha',
      filename: 'file.txt',
      analyzedSha1: 'source-sha',
      description: 'keep',
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(cwd, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
    resetEnvForTests();
  });

  for (const field of fields) {
    for (const value of [[{ resourceId: 'upstream' }], null, {}, 'malformed']) {
      it(`pull refuses ${field}=${JSON.stringify(value)} on resource and preserves the existing draft`, async () => {
        const before = raw(),
          identity = readFileSync(identityFilePath(cwd, 1));
        await expect(
          draftPull({
            cwd,
            homeDir,
            yes: true,
            apis: { info: async () => info({ [field]: value }), resourceVersionInfo1: async () => source() },
          }),
        ).rejects.toMatchObject({ code: 'VERSION_AUTH_CONFIG_UNSUPPORTED' });
        expect(raw()).toEqual(before);
        expect(readFileSync(identityFilePath(cwd, 1))).toEqual(identity);
      });
      it(`pull refuses ${field}=${JSON.stringify(value)} on selected version`, async () => {
        const before = raw();
        await expect(
          draftPull({
            cwd,
            homeDir,
            yes: true,
            apis: { info: async () => info(), resourceVersionInfo1: async () => source({ [field]: value }) },
          }),
        ).rejects.toMatchObject({ code: 'VERSION_AUTH_CONFIG_UNSUPPORTED' });
        expect(raw()).toEqual(before);
      });
    }
    it.each([false, true])(
      `existing/reset update refuses source ${field} before confirmation, deletion or upload (reset=%s)`,
      async (reset) => {
        const before = raw(),
          confirmReset = vi.fn(async () => true);
        const uploadSpy = vi.spyOn(upload, 'uploadAndAnalyze').mockRejectedValue(new Error('must not upload'));
        const submitSpy = vi.spyOn(submission, 'submitVersion').mockResolvedValue({ draftRetained: false });
        await expect(
          runUpdateVersion({
            cwd,
            homeDir,
            reset,
            confirmReset,
            bump: 'patch',
            yes: true,
            apis: {
              info: async () => info(),
              resourceVersionInfo1: async () => source({ [field]: [{ resourceId: 'upstream' }] }),
            },
          }),
        ).rejects.toMatchObject({ code: 'VERSION_AUTH_CONFIG_UNSUPPORTED' });
        expect(raw()).toEqual(before);
        expect(confirmReset).not.toHaveBeenCalled();
        expect(uploadSpy).not.toHaveBeenCalled();
        expect(submitSpy).not.toHaveBeenCalled();
      },
    );
    it(`a resource ${field} change during upload prevents the final submission`, async () => {
      const before = raw(),
        infoApi = vi
          .fn()
          .mockResolvedValueOnce(info())
          .mockResolvedValueOnce(info({ [field]: [{ resourceId: 'upstream' }] }));
      vi.spyOn(upload, 'uploadAndAnalyze').mockResolvedValue({
        fileSha1: 'source-sha',
        filename: 'file.txt',
        preparation: filePreparationFixture(cwd, { userId: 7, env: 'test' }),
      });
      const submitSpy = vi.spyOn(submission, 'submitVersion').mockResolvedValue({ draftRetained: false });
      await expect(
        runUpdateVersion({
          cwd,
          homeDir,
          bump: 'patch',
          yes: true,
          apis: { info: infoApi, resourceVersionInfo1: async () => source() },
        }),
      ).rejects.toMatchObject({ code: 'VERSION_AUTH_CONFIG_UNSUPPORTED' });
      expect(submitSpy).not.toHaveBeenCalled();
      expect(raw()).toEqual(before);
    });
    it(`first-version preparation refuses pre-existing resource ${field}`, async () => {
      const before = raw(),
        uploadSpy = vi.spyOn(upload, 'uploadAndAnalyze').mockRejectedValue(new Error('must not upload'));
      await expect(
        runCreateVersion({
          cwd,
          homeDir,
          reset: true,
          prepare: true,
          yes: true,
          apis: { info: async () => info({ latestVersion: undefined, [field]: [1] }) },
        }),
      ).rejects.toMatchObject({ code: 'VERSION_AUTH_CONFIG_UNSUPPORTED' });
      expect(raw()).toEqual(before);
      expect(uploadSpy).not.toHaveBeenCalled();
    });
    it(`a first-version resource ${field} change during upload prevents POST`, async () => {
      writeDraft(cwd, 1, { fileSha1: 'source-sha', filename: 'file.txt', analyzedSha1: 'source-sha' });
      const before = raw();
      const infoApi = vi
        .fn()
        .mockResolvedValueOnce(info({ latestVersion: undefined }))
        .mockResolvedValueOnce(info({ latestVersion: undefined, [field]: [1] }));
      vi.spyOn(upload, 'uploadAndAnalyze').mockResolvedValue({
        fileSha1: 'source-sha',
        filename: 'file.txt',
        preparation: filePreparationFixture(cwd, { userId: 7, env: 'test' }),
      });
      const submitSpy = vi.spyOn(submission, 'submitVersion').mockResolvedValue({ draftRetained: false });
      await expect(runCreateVersion({ cwd, homeDir, yes: true, apis: { info: infoApi } })).rejects.toMatchObject({
        code: 'VERSION_AUTH_CONFIG_UNSUPPORTED',
      });
      expect(submitSpy).not.toHaveBeenCalled();
      expect(raw()).toEqual(before);
    });
    it(`local normalization and payload construction refuse nonempty ${field}`, () => {
      const before = raw(),
        invalid = { ...readDraft(cwd, 1), [field]: [1] } as unknown as VersionDraft;
      expect(() => prepareDraft(cwd, 1, invalid)).toThrow();
      expect(() =>
        submission.buildVersionPayload({ resourceId: 'resource_p05', version: '1.0.1', draft: invalid }),
      ).toThrow();
      expect(raw()).toEqual(before);
    });
  }
  it.each([{}, { baseUpcastResources: [], authExcludedItems: [] }])(
    'explicit empty resource upcasts and absent/empty version configuration can still update',
    async (config) => {
      vi.spyOn(upload, 'uploadAndAnalyze').mockResolvedValue({
        fileSha1: 'source-sha',
        filename: 'file.txt',
        preparation: filePreparationFixture(cwd, { userId: 7, env: 'test' }),
      });
      const submitSpy = vi.spyOn(submission, 'submitVersion').mockResolvedValue({ draftRetained: false });
      await expect(
        runUpdateVersion({
          cwd,
          homeDir,
          bump: 'patch',
          yes: true,
          apis: { info: async () => info(config), resourceVersionInfo1: async () => source(config) },
        }),
      ).resolves.toEqual({ resourceId: 'resource_p05', outcome: 'published', version: '1.0.1', draftRetained: false });
      expect(submitSpy).toHaveBeenCalledOnce();
    },
  );
  it.each([{ resourceId: 'other' }, { version: '9.0.0' }])(
    'existing draft refuses a different source identity %j',
    async (patch) => {
      const before = raw(),
        uploadSpy = vi.spyOn(upload, 'uploadAndAnalyze').mockRejectedValue(new Error('must not upload'));
      await expect(
        runUpdateVersion({
          cwd,
          homeDir,
          bump: 'patch',
          yes: true,
          apis: { info: async () => info(), resourceVersionInfo1: async () => source(patch) },
        }),
      ).rejects.toMatchObject({ code: 'VERSION_INFO_INVALID' });
      expect(uploadSpy).not.toHaveBeenCalled();
      expect(raw()).toEqual(before);
    },
  );
  it.each(fields)('final asynchronous form validation cannot hide a new %s configuration', async (field) => {
    writeDraft(cwd, 1, {
      ...readDraft(cwd, 1),
      customPropertyDescriptors: [{ key: 'options_mode', name: '模式', type: 'editableText', defaultValue: 'a' }],
    });
    const before = raw(),
      createVersion = vi.fn(async () => ({ ret: 0, errCode: 0, data: {} }));
    let changed = false;
    await expect(
      submission.submitVersion({
        cwd,
        preparation: filePreparationFixture(cwd, { userId: 7, env: 'test' }),
        homeDir,
        identity: {
          ...JSON.parse(readFileSync(identityFilePath(cwd, 1), 'utf8')),
          n: 1,
        },
        version: '1.0.1',
        apis: {
          info: async () => info(changed ? { [field]: [1] } : {}),
          getByCode: async ({ code }) => {
            changed = true;
            return {
              ...fileTypeFixture(code),
              data: { ...fileTypeFixture(code).data, supportOptionalConfig: 2 },
            };
          },
          filesInfo: async () => ({ ret: 0, errCode: 0, data: { metaInfoArray: [] } }),
          createVersion,
        },
      }),
    ).rejects.toMatchObject({ code: 'VERSION_AUTH_CONFIG_UNSUPPORTED' });
    expect(createVersion).not.toHaveBeenCalled();
    expect(raw()).toEqual(before);
  });
  it.each(['pull', 'update-reset', 'create-reset'] as const)(
    '%s preserves the old draft when configuration changes during confirmation',
    async (operation) => {
      const before = raw();
      let changed = false;
      const confirm = vi.fn(async () => {
        changed = true;
        return true;
      });
      const infoApi = async () =>
        info({
          ...(operation === 'create-reset' ? { latestVersion: undefined } : {}),
          ...(changed ? { baseUpcastResources: [1] } : {}),
        });
      const uploadSpy = vi.spyOn(upload, 'uploadAndAnalyze').mockRejectedValue(new Error('must not upload'));
      const action =
        operation === 'pull'
          ? draftPull({
              cwd,
              homeDir,
              confirmOverwrite: confirm,
              apis: { info: infoApi, resourceVersionInfo1: async () => source() },
            })
          : operation === 'update-reset'
            ? runUpdateVersion({
                cwd,
                homeDir,
                reset: true,
                confirmReset: confirm,
                bump: 'patch',
                yes: true,
                apis: { info: infoApi, resourceVersionInfo1: async () => source() },
              })
            : runCreateVersion({
                cwd,
                homeDir,
                reset: true,
                confirmReset: confirm,
                prepare: true,
                yes: true,
                apis: { info: infoApi },
              });
      await expect(action).rejects.toMatchObject({ code: 'VERSION_AUTH_CONFIG_UNSUPPORTED' });
      expect(raw()).toEqual(before);
      expect(uploadSpy).not.toHaveBeenCalled();
    },
  );
  it('pull rechecks the resource after the version request before writing the draft', async () => {
    const before = raw();
    let changed = false;
    await expect(
      draftPull({
        cwd,
        homeDir,
        yes: true,
        apis: {
          info: async () => info(changed ? { baseUpcastResources: [1] } : {}),
          resourceVersionInfo1: async () => {
            changed = true;
            return source();
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'VERSION_AUTH_CONFIG_UNSUPPORTED' });
    expect(raw()).toEqual(before);
  });
  it('missing resource upcast read field is not evidence of an empty list', async () => {
    const before = raw();
    await expect(
      draftPull({
        cwd,
        homeDir,
        yes: true,
        apis: {
          info: async () => info({ baseUpcastResources: undefined }),
          resourceVersionInfo1: async () => source(),
        },
      }),
    ).rejects.toMatchObject({ code: 'VERSION_AUTH_CONFIG_UNSUPPORTED' });
    expect(raw()).toEqual(before);
  });
});

vi.mock('../../../../src/platform/api', async (load) => {
  const actual = await load<typeof import('../../../../src/platform/api')>();
  return {
    ...actual,
    FServiceAPI: {
      ...actual.FServiceAPI,
      Resource: { ...actual.FServiceAPI.Resource },
      Storage: { ...actual.FServiceAPI.Storage },
    },
  };
});

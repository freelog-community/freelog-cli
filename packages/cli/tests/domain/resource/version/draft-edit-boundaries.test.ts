import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loginAccount } from '../../../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../../../src/domain/env';
import {
  attrAdd,
  attrSet,
  attrRm,
  attrReview,
  attrReviewDiscard,
} from '../../../../src/domain/resource/version/form/attr';
import { optionAdd, optionSet, optionRm, optionList } from '../../../../src/domain/resource/version/form/option';
import { setDraftDescription } from '../../../../src/domain/resource/version/draftDescription';
import { headlessPrompts } from '../../../../src/core/headlessInteraction';
import { createIdentity, identityFilePath, readIdentity, updateIdentity } from '../../../../src/local/identity';
import { draftFilePath, readDraft, writeDraft } from '../../../../src/local/draft';
import { FServiceAPI } from '../../../../src/platform/api';

vi.mock('../../../../src/platform/api', async (original) => {
  const mod = await original<typeof import('../../../../src/platform/api')>();
  return {
    ...mod,
    FServiceAPI: {
      ...mod.FServiceAPI,
      Resource: { ...mod.FServiceAPI.Resource },
      Storage: { ...mod.FServiceAPI.Storage },
    },
  };
});

describe('工作稿编辑的身份、路由和等待后复核', () => {
  let cwd: string;
  let homeDir: string;
  let remote: Record<string, unknown>;
  const authenticate = () =>
    loginAccount({
      cwd,
      homeDir,
      loginName: 'editor',
      password: 'synthetic',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'editor', token: 'synthetic' } }),
    });
  const actions: ReadonlyArray<readonly [string, () => Promise<unknown>]> = [
    ['attr add', () => attrAdd(cwd, { line: '名称=新增 键=newValue 值=1', yes: true })],
    ['attr set', () => attrSet(cwd, { line: '键=author 值=next', yes: true })],
    ['attr rm', () => attrRm(cwd, 'author', { yes: true })],
    ['attr review discard', () => attrReviewDiscard(cwd, { key: 'retired', yes: true })],
    [
      'option add',
      () =>
        optionAdd(cwd, {
          line: '名称=新增配置 键=newOption 方式=文本 默认=next',
          yes: true,
          supportOptionalConfig: true,
        }),
    ],
    [
      'option set',
      () => optionSet(cwd, { line: '键=options_theme 默认=next', yes: true, supportOptionalConfig: true }),
    ],
    ['option rm', () => optionRm(cwd, 'options_theme', { yes: true })],
    ['draft description', () => setDraftDescription(cwd, 'next')],
  ] as const;

  beforeEach(() => {
    applyCliEnv({ flag: 'test' });
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-edit-boundary-'));
    homeDir = mkdtempSync(path.join(tmpdir(), 'freelog-edit-home-'));
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'res_edit',
      name: 'editor/item',
      typeCode: 'RT001',
      filePath: 'dist',
      env: 'test',
    });
    writeDraft(cwd, 1, {
      fromVersion: '1.0.0',
      description: 'before',
      customPropertyDescriptors: [
        { key: 'author', name: '作者', type: 'readonlyText', defaultValue: 'before' },
        { key: 'options_theme', name: '主题', type: 'editableText', defaultValue: 'before' },
      ],
      orphanedInputAttrs: [{ key: 'retired', value: 'keep' }],
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    remote = { resourceId: 'res_edit', subjectType: 1, status: 4, userId: 7, latestVersion: '1.0.0' };
    vi.spyOn(FServiceAPI.Resource, 'info').mockImplementation(
      async () => ({ ret: 0, errCode: 0, data: structuredClone(remote) }) as never,
    );
    vi.spyOn(FServiceAPI.Resource, 'getResourceTypeInfoByCode').mockResolvedValue({
      ret: 0,
      errCode: 0,
      data: { attrs: [], resourceConfig: { supportOptionalConfig: 2 } },
    } as never);
    vi.spyOn(FServiceAPI.Storage, 'filesInfo').mockResolvedValue({
      ret: 0,
      errCode: 0,
      data: { metaInfoArray: [] },
    } as never);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    resetEnvForTests();
    rmSync(cwd, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
  });

  it.each(['attr', 'option'] as const)('%s rm必须确认，非TTY缺yes保留原稿', async (kind) => {
    await authenticate();
    const before = readFileSync(draftFilePath(cwd, 1));
    const remove = kind === 'attr' ? () => attrRm(cwd, 'author') : () => optionRm(cwd, 'options_theme');
    await expect(remove()).rejects.toMatchObject({ code: 'FORM_NEED_YES' });
    expect(readFileSync(draftFilePath(cwd, 1))).toEqual(before);
  });

  it.each(['attr', 'option'] as const)('%s rm取消保留原稿，确认后仍重核线上状态', async (kind) => {
    await authenticate();
    const before = readFileSync(draftFilePath(cwd, 1));
    const remove = (prompts: typeof headlessPrompts) =>
      kind === 'attr' ? attrRm(cwd, 'author', { prompts }) : optionRm(cwd, 'options_theme', { prompts });
    await expect(
      remove({
        ...headlessPrompts,
        confirmWrite: async () => {
          throw Object.assign(new Error('取消'), { code: 'FORM_CANCELLED' });
        },
      }),
    ).rejects.toMatchObject({ code: 'FORM_CANCELLED' });
    expect(readFileSync(draftFilePath(cwd, 1))).toEqual(before);
    await expect(
      remove({
        ...headlessPrompts,
        confirmWrite: async () => {
          remote.status = 2;
          return 'confirmed';
        },
      }),
    ).rejects.toMatchObject({ code: 'RESOURCE_FROZEN' });
    expect(readFileSync(draftFilePath(cwd, 1))).toEqual(before);
  });

  for (const [name, action] of actions) {
    it(`${name} 未登录拒绝且原稿字节不变`, async () => {
      const before = readFileSync(draftFilePath(cwd, 1));
      await expect(Promise.resolve().then(action)).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
      expect(readFileSync(draftFilePath(cwd, 1))).toEqual(before);
      expect(FServiceAPI.Resource.info).not.toHaveBeenCalled();
    });
    it.each([
      [{ userId: 8 }, 'RESOURCE_NOT_OWNER'],
      [{ status: 2 }, 'RESOURCE_FROZEN'],
      [{ subjectType: 4 }, 'VERSION_SUBJECT_INVALID'],
      [{ resourceId: 'other' }, 'VERSION_INFO_INVALID'],
      [{ status: undefined }, 'VERSION_INFO_INVALID'],
      [{ latestVersion: 1 }, 'VERSION_INFO_INVALID'],
      [{ latestVersion: '' }, 'GATE_USE_CREATE'],
    ])(`${name} 拒绝不可写前态 %j`, async (patch, code) => {
      await authenticate();
      Object.assign(remote, patch);
      const before = readFileSync(draftFilePath(cwd, 1));
      await expect(Promise.resolve().then(action)).rejects.toMatchObject({ code });
      expect(readFileSync(draftFilePath(cwd, 1))).toEqual(before);
    });
    it(`${name} 合法旧底更新稿可编辑`, async () => {
      await authenticate();
      remote.latestVersion = '2.0.0';
      await action();
      expect(readDraft(cwd, 1)?.fromVersion).toBe('1.0.0');
    });
    it(`${name} 首版残稿遇线上版本必须先pull`, async () => {
      await authenticate();
      writeDraft(cwd, 1, { baseUpcastResources: [], authExcludedItems: [] });
      const before = readFileSync(draftFilePath(cwd, 1));
      await expect(Promise.resolve().then(action)).rejects.toMatchObject({ code: 'DRAFT_PULL_REQUIRED' });
      expect(readFileSync(draftFilePath(cwd, 1))).toEqual(before);
    });
    it(`${name} 无稿但线上有版本不创建空更新稿`, async () => {
      await authenticate();
      unlinkSync(draftFilePath(cwd, 1));
      await expect(Promise.resolve().then(action)).rejects.toMatchObject({ code: 'DRAFT_PULL_REQUIRED' });
      expect(existsSync(draftFilePath(cwd, 1))).toBe(false);
    });
  }

  it.each(['attr', 'option'])('%s add 无稿无latest创建完整首版稿', async (kind) => {
    await authenticate();
    remote.latestVersion = '';
    unlinkSync(draftFilePath(cwd, 1));
    if (kind === 'attr') await attrAdd(cwd, { line: '名称=作者 键=author 值=first', yes: true });
    else
      await optionAdd(cwd, { line: '名称=主题 键=theme 方式=文本 默认=first', yes: true, supportOptionalConfig: true });
    expect(readDraft(cwd, 1)).toMatchObject({
      schemaVersion: 1,
      draftKind: 'initial',
      resourceId: 'res_edit',
      resourceTypeCode: 'RT001',
      fileSha1: null,
      description: '',
      baseUpcastResources: [],
      authExcludedItems: [],
    });
  });

  it('首版稿描述拒绝编辑且不被补成更新稿', async () => {
    await authenticate();
    remote.latestVersion = '';
    writeDraft(cwd, 1, { baseUpcastResources: [], authExcludedItems: [] });
    const before = readFileSync(draftFilePath(cwd, 1));
    await expect(setDraftDescription(cwd, 'changed')).rejects.toMatchObject({ code: 'DRAFT_DESCRIPTION_FIRST' });
    expect(readFileSync(draftFilePath(cwd, 1))).toEqual(before);
  });

  it('编辑期间初次发行完成，首版添加不覆盖稿', async () => {
    await authenticate();
    remote.latestVersion = '';
    writeDraft(cwd, 1, { baseUpcastResources: [], authExcludedItems: [] });
    const before = readFileSync(draftFilePath(cwd, 1));
    await expect(
      attrAdd(cwd, {
        line: '名称=新增 键=added',
        prompts: {
          ...headlessPrompts,
          confirmWrite: async () => {
            remote.latestVersion = '1.0.0';
            return 'confirmed';
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'DRAFT_PULL_REQUIRED' });
    expect(readFileSync(draftFilePath(cwd, 1))).toEqual(before);
  });

  it('首次详情查询期间外部改稿，不能覆盖新稿', async () => {
    await authenticate();
    vi.mocked(FServiceAPI.Resource.info).mockImplementationOnce(async () => {
      writeDraft(cwd, 1, { ...readDraft(cwd, 1)!, description: 'external' });
      return { ret: 0, errCode: 0, data: remote } as never;
    });
    await expect(attrAdd(cwd, { line: '名称=新增 键=newValue', yes: true })).rejects.toMatchObject({
      code: 'DRAFT_CHANGED',
    });
    expect(readDraft(cwd, 1)?.description).toBe('external');
  });

  it('确认后资源冻结则保留完整原稿', async () => {
    await authenticate();
    const before = readFileSync(draftFilePath(cwd, 1));
    await expect(
      attrAdd(cwd, {
        line: '名称=新增 键=newValue',
        prompts: {
          ...headlessPrompts,
          confirmWrite: async () => {
            remote.status = 2;
            return 'confirmed';
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'RESOURCE_FROZEN' });
    expect(readFileSync(draftFilePath(cwd, 1))).toEqual(before);
  });

  it('最后详情查询期间稿被改坏，拒绝覆盖且保留原始坏字节', async () => {
    await authenticate();
    vi.mocked(FServiceAPI.Resource.info)
      .mockResolvedValueOnce({ ret: 0, errCode: 0, data: remote } as never)
      .mockImplementationOnce(async () => {
        writeFileSync(draftFilePath(cwd, 1), '{external');
        return { ret: 0, errCode: 0, data: remote } as never;
      });
    await expect(attrRm(cwd, 'author', { yes: true })).rejects.toThrow();
    expect(readFileSync(draftFilePath(cwd, 1), 'utf8')).toBe('{external');
  });

  it('无稿等待期间新增外部稿，不能把新稿当空表覆盖', async () => {
    await authenticate();
    remote.latestVersion = '';
    unlinkSync(draftFilePath(cwd, 1));
    vi.mocked(FServiceAPI.Resource.info).mockImplementationOnce(async () => {
      writeDraft(cwd, 1, {
        customPropertyDescriptors: [{ key: 'outside', name: '外部', type: 'readonlyText', defaultValue: 'keep' }],
        baseUpcastResources: [],
        authExcludedItems: [],
      });
      return { ret: 0, errCode: 0, data: remote } as never;
    });
    await expect(attrAdd(cwd, { line: '名称=新增 键=added', yes: true })).rejects.toMatchObject({
      code: 'DRAFT_CHANGED',
    });
    expect(readDraft(cwd, 1)?.customPropertyDescriptors).toEqual([
      { key: 'outside', name: '外部', type: 'readonlyText', defaultValue: 'keep' },
    ]);
  });

  it('最后详情查询期间身份变更，即使稿字节未变也拒绝', async () => {
    await authenticate();
    const before = readFileSync(draftFilePath(cwd, 1));
    vi.mocked(FServiceAPI.Resource.info)
      .mockResolvedValueOnce({ ret: 0, errCode: 0, data: remote } as never)
      .mockImplementationOnce(async () => {
        updateIdentity(cwd, 1, { title: 'external title' });
        return { ret: 0, errCode: 0, data: remote } as never;
      });
    await expect(optionRm(cwd, 'options_theme', { yes: true })).rejects.toMatchObject({
      code: 'DRAFT_IDENTITY_CHANGED',
    });
    expect(readFileSync(draftFilePath(cwd, 1))).toEqual(before);
    expect(readIdentity(cwd, 1).title).toBe('external title');
  });

  it('异步属性查询后外部改稿，原稿之外的新输入仍保留', async () => {
    await authenticate();
    await expect(
      attrAdd(cwd, {
        line: '名称=新增 键=added',
        yes: true,
        apis: {
          getByCode: async () => {
            writeDraft(cwd, 1, { ...readDraft(cwd, 1)!, description: 'external metadata wait' });
            return { ret: 0, errCode: 0, data: { attrs: [] } };
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'DRAFT_CHANGED' });
    expect(readDraft(cwd, 1)?.description).toBe('external metadata wait');
  });

  it('取消失效属性丢弃不写盘，纯本地review/list无需登录或平台', async () => {
    const before = readFileSync(draftFilePath(cwd, 1));
    expect(attrReview(cwd)).toContain('retired');
    expect(optionList(cwd)).toContain('options_theme');
    expect(FServiceAPI.Resource.info).not.toHaveBeenCalled();
    await authenticate();
    await expect(
      attrReviewDiscard(cwd, {
        key: 'retired',
        prompts: { ...headlessPrompts, confirmDestructive: async () => false },
      }),
    ).resolves.toMatchObject({ action: 'discard', key: 'retired', saved: false, cancelled: true, published: false });
    expect(readFileSync(draftFilePath(cwd, 1))).toEqual(before);
    expect(readFileSync(identityFilePath(cwd, 1), 'utf8')).toContain('res_edit');
  });

  it('失败信封即使带合法详情也不能授权改稿', async () => {
    await authenticate();
    const before = readFileSync(draftFilePath(cwd, 1));
    vi.mocked(FServiceAPI.Resource.info).mockResolvedValueOnce({ ret: 0, errCode: 1, data: remote } as never);
    await expect(setDraftDescription(cwd, 'changed')).rejects.toMatchObject({ code: 'PLATFORM_RESPONSE_INVALID' });
    expect(readFileSync(draftFilePath(cwd, 1))).toEqual(before);
  });
});

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { headlessPrompts } from '../../../../src/core/headlessInteraction';
import { confirmDestructive } from '../../../../src/core/tty';
import {
  importStorageMetadata,
  type StorageMetadataInput,
} from '../../../../src/domain/resource/version/storageMetadata';
import { readDraft, writeDraft } from '../../../../src/local/draft';
import { createIdentity } from '../../../../src/local/identity';
import { loginDomainWorkspace, useDomainWorkspace } from '../../../helpers/domain-workspace';

vi.mock('../../../../src/platform/api', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../../src/platform/api')>();
  return {
    ...original,
    FServiceAPI: {
      ...original.FServiceAPI,
      Resource: { ...original.FServiceAPI.Resource },
      Storage: { ...original.FServiceAPI.Storage },
      Contract: { ...original.FServiceAPI.Contract },
      Payment: { ...original.FServiceAPI.Payment },
    },
  };
});

describe('显式存储元数据导入', () => {
  let cwd: string, homeDir: string, object: Record<string, unknown>, input: StorageMetadataInput;
  useDomainWorkspace((workspace) => {
    cwd = workspace.cwd;
    homeDir = workspace.homeDir;
  });
  beforeEach(async () => {
    await loginDomainWorkspace(cwd, homeDir);
    writeFileSync(path.join(cwd, 'asset.png'), 'asset');
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'own',
      resourceName: 'alice/own',
      name: 'own',
      title: 'own',
      typeCode: 'IMAGE',
      filePath: 'asset.png',
      env: 'test',
    });
    writeDraft(cwd, 1, {
      fileSha1: 'a'.repeat(40),
      filename: 'asset.png',
      baseUpcastResources: [],
      authExcludedItems: [],
      customPropertyDescriptors: [
        { key: 'old', name: 'old', type: 'readonlyText', defaultValue: 'old' },
        { key: 'options_keep', name: 'keep', type: 'editableText', defaultValue: '' },
      ],
      dependencies: [],
    });
    object = {
      objectId: 'obj',
      bucketId: 'bucket-id',
      bucketName: 'bucket',
      objectName: 'asset',
      userId: 7,
      sha1: 'b'.repeat(40),
      systemPropertyDescriptors: [],
      customPropertyDescriptors: [{ key: 'new', name: 'new', type: 'readonlyText', defaultValue: '' }],
      dependencies: [],
    };
    input = {
      cwd,
      homeDir,
      objectId: 'obj',
      groups: 'attributes',
      yes: true,
      apis: {
        getAttrsInfoByKey: async () => ({ ret: 0, errCode: 0, data: null }),
        objectDetails: async () => ({ ret: 0, errCode: 0, data: structuredClone(object) }),
        bucketDetails: async () => ({ ret: 0, errCode: 0, data: { bucketName: 'bucket', userId: 7 } }),
        info: async () => ({
          ret: 0,
          errCode: 0,
          data: { resourceId: 'own', userId: 7, status: 4, subjectType: 1, latestVersion: '' },
        }),
        getByCode: async () => ({
          ret: 0,
          errCode: 0,
          data: {
            code: 'IMAGE',
            name: '图片',
            status: 1,
            isTerminate: true,
            subjectType: 1,
            attrs: [],
            resourceConfig: { supportOptionalConfig: 2 },
          },
        }),
        filesInfo: async () => ({ ret: 0, errCode: 0, data: { metaInfoArray: [] } }),
      },
    };
  });
  const bytes = () => readFileSync(path.join(cwd, '.freelog', '1.version.json'), 'utf8');
  it.each([false, true])('交互确认结果为 %s 时完整差异仅输出一次', async (accepted) => {
    object.customPropertyDescriptors = [];
    const before = bytes();
    const log = vi.fn();
    const ask = vi.fn(async () => accepted);
    const result = await importStorageMetadata({
      ...input,
      groups: 'options',
      yes: false,
      reporter: { log, warn: vi.fn(), error: vi.fn() },
      prompts: {
        ...headlessPrompts,
        isInteractive: () => true,
        confirmDestructive,
        confirmQuestion: ask,
      },
    });
    expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('移除字段 options_keep'));
    expect(log.mock.calls[0]?.[0]).toContain('"before"');
    expect(log.mock.calls[0]?.[0]).toContain('"after"');
    expect(ask).toHaveBeenCalledExactlyOnceWith('确认导入所选元数据？', false);
    expect(ask.mock.invocationCallOrder[0]).toBeGreaterThan(log.mock.invocationCallOrder[0]!);
    expect(result).toEqual({ imported: accepted, groups: ['options'] });
    if (accepted) expect(readDraft(cwd, 1)?.customPropertyDescriptors?.map(({ key }) => key)).toEqual(['old']);
    else expect(bytes()).toBe(before);
  });
  it('未提供报告器时确认仍显示移除的字段', async () => {
    object.customPropertyDescriptors = [];
    const before = bytes();
    const ask = vi.fn(async () => false);
    await importStorageMetadata({
      ...input,
      groups: 'options',
      yes: false,
      prompts: { ...headlessPrompts, isInteractive: () => true, confirmDestructive, confirmQuestion: ask },
    });
    expect(ask).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('移除字段 options_keep'), false);
    expect(bytes()).toBe(before);
  });
  it.each([{ groups: 'attributes,options', kept: 'dependencies' }])(
    '导入预览将所选$groups与保留$kept分开，避免确认反向覆盖',
    async ({ groups, kept }) => {
      const log = vi.fn();
      await importStorageMetadata({ ...input, groups, reporter: { log, warn: vi.fn(), error: vi.fn() } });
      const preview = log.mock.calls
        .map(([message]) => String(message))
        .find((message) => message.startsWith('导入存储元数据：'));
      expect(preview).toContain(`所选组：${groups}`);
      expect(preview).toContain(`未选组保留：${kept}\n`);
    },
  );
  it('未知旧手录标准属性转补充，保留空串和可靠名称', async () => {
    object.customPropertyDescriptors = [];
    object.systemPropertyDescriptors = [{ key: 'legacy', name: '旧说明', insertMode: 2, valueDisplay: '' }];
    await importStorageMetadata(input);
    expect(readDraft(cwd, 1)?.customPropertyDescriptors).toContainEqual({
      key: 'legacy',
      name: '旧说明',
      type: 'readonlyText',
      defaultValue: '',
    });
  });
  it('补充属性同key转当前手录标准属性', async () => {
    input.apis!.filesInfo = async () => ({
      ret: 0,
      errCode: 0,
      data: { metaInfoArray: [{ key: 'caption', name: '当前说明', insertMode: 2 }] },
    });
    input.apis!.getAttrsInfoByKey = async () => ({
      ret: 0,
      errCode: 0,
      data: { key: 'caption', format: 6, contentRule: {} },
    });
    object.customPropertyDescriptors = [{ key: 'caption', name: '来源名称', type: 'readonlyText', defaultValue: '' }];
    await importStorageMetadata(input);
    expect(readDraft(cwd, 1)?.inputAttrs).toEqual([{ key: 'caption', value: '' }]);
    expect(readDraft(cwd, 1)?.customPropertyDescriptors?.some((row) => row.key === 'caption')).toBe(false);
  });
  it('来源手录匹配当前解析字段时不覆盖，只预览未导入', async () => {
    input.apis!.filesInfo = async () => ({
      ret: 0,
      errCode: 0,
      data: { metaInfoArray: [{ key: 'width', name: '宽度', insertMode: 1, valueDisplay: '100' }] },
    });
    object.customPropertyDescriptors = [];
    object.systemPropertyDescriptors = [{ key: 'width', name: '旧宽度', insertMode: 2, valueDisplay: '999' }];
    const log = vi.fn();
    await importStorageMetadata({ ...input, reporter: { log, warn: vi.fn(), error: vi.fn() } });
    expect(readDraft(cwd, 1)?.inputAttrs).toEqual([]);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('未导入'));
  });
  it('类型仅有保留key而当前SSE缺少模式时拒绝，不误判只读后丢值', async () => {
    input.apis!.getByCode = async () => ({
      ret: 0,
      errCode: 0,
      data: {
        code: 'IMAGE',
        name: '图片',
        status: 1,
        isTerminate: true,
        subjectType: 1,
        attrs: [{ key: 'caption', name: '说明' }],
        resourceConfig: { supportOptionalConfig: 2 },
      },
    });
    object.systemPropertyDescriptors = [{ key: 'caption', name: '来源说明', insertMode: 2, valueDisplay: '保留我' }];
    const before = bytes();
    await expect(importStorageMetadata(input)).rejects.toMatchObject({ code: 'STORAGE_METADATA_INVALID' });
    expect(bytes()).toBe(before);
  });
  it('转换缺少可靠名称整次拒绝，不拿key猜名称', async () => {
    object.systemPropertyDescriptors = [{ key: 'legacy', insertMode: 2, valueDisplay: 'value' }];
    const before = bytes();
    await expect(importStorageMetadata(input)).rejects.toMatchObject({ code: 'STORAGE_METADATA_INVALID' });
    expect(bytes()).toBe(before);
  });
  it('旧手录缺name时查询精确key权威名称，并在确认后重新核定义', async () => {
    object.customPropertyDescriptors = [];
    object.systemPropertyDescriptors = [{ key: 'legacy', insertMode: 2, valueDisplay: '' }];
    const read = vi.fn(async () => ({ ret: 0, errCode: 0, data: { key: 'legacy', name: '权威说明', format: 6 } }));
    input.apis!.getAttrsInfoByKey = read;
    await importStorageMetadata(input);
    expect(read).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenNthCalledWith(1, { key: 'legacy' });
    expect(readDraft(cwd, 1)?.customPropertyDescriptors).toContainEqual({
      key: 'legacy',
      name: '权威说明',
      type: 'readonlyText',
      defaultValue: '',
    });
  });
  it.each(['initial', 'recheck'] as const)('权威名称%s返回冲突信封不得落稿', async (stage) => {
    object.customPropertyDescriptors = [];
    object.systemPropertyDescriptors = [{ key: 'legacy', insertMode: 2, valueDisplay: 'keep' }];
    let reads = 0;
    const read = vi.fn(async () => ({
      ret: 0,
      errCode: 0,
      ...(stage === 'initial' || ++reads === 2 ? { errcode: 2 } : {}),
      data: { key: 'legacy', name: '权威说明', format: 6 },
    }));
    input.apis!.getAttrsInfoByKey = read;
    const before = bytes();
    await expect(importStorageMetadata(input)).rejects.toMatchObject({ code: 'STORAGE_METADATA_INVALID' });
    expect(bytes()).toBe(before);
    expect(read).toHaveBeenCalledTimes(stage === 'initial' ? 1 : 2);
  });
  it.each([{ errcode: 0 }, { errCode: 0, errcode: 0 }])('合法别名权威名称仍可导入并复核：%j', async (codes) => {
    object.customPropertyDescriptors = [];
    object.systemPropertyDescriptors = [{ key: 'legacy', insertMode: 2, valueDisplay: 'keep' }];
    const read = vi.fn(async () => ({ ret: 0, ...codes, data: { key: 'legacy', name: '权威说明', format: 6 } }));
    input.apis!.getAttrsInfoByKey = read;
    await importStorageMetadata(input);
    expect(read).toHaveBeenCalledTimes(2);
    expect(readDraft(cwd, 1)?.customPropertyDescriptors).toContainEqual({
      key: 'legacy',
      name: '权威说明',
      type: 'readonlyText',
      defaultValue: 'keep',
    });
  });
  it.each(['wrong-key', 'blank-name', 'failure-envelope'] as const)('权威旧名称%s不可信时拒绝', async (kind) => {
    object.systemPropertyDescriptors = [{ key: 'legacy', insertMode: 2, valueDisplay: 'value' }];
    input.apis!.getAttrsInfoByKey = async () => ({
      ret: kind === 'failure-envelope' ? 1 : 0,
      errCode: 0,
      data: { key: kind === 'wrong-key' ? 'other' : 'legacy', name: kind === 'blank-name' ? '' : '权威' },
    });
    const before = bytes();
    await expect(importStorageMetadata(input)).rejects.toMatchObject({ code: 'STORAGE_METADATA_INVALID' });
    expect(bytes()).toBe(before);
  });
  it('确认期间权威旧名称变化，不提交陈旧转换', async () => {
    object.systemPropertyDescriptors = [{ key: 'legacy', insertMode: 2, valueDisplay: 'value' }];
    let changed = false;
    input.apis!.getAttrsInfoByKey = async () => ({
      ret: 0,
      errCode: 0,
      data: { key: 'legacy', name: changed ? '后来名称' : '原来名称' },
    });
    const before = bytes();
    await expect(
      importStorageMetadata({
        ...input,
        prompts: {
          ...headlessPrompts,
          confirmDestructive: async () => {
            changed = true;
            return true;
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'STORAGE_METADATA_CHANGED' });
    expect(bytes()).toBe(before);
  });
  it('属性导入没有当前稿SHA时拒绝，配置单独导入则不要求SHA', async () => {
    const draft = readDraft(cwd, 1)!;
    delete draft.fileSha1;
    writeDraft(cwd, 1, draft);
    const before = bytes();
    await expect(importStorageMetadata(input)).rejects.toMatchObject({ code: 'STORAGE_METADATA_FILE_REQUIRED' });
    expect(bytes()).toBe(before);
    object.customPropertyDescriptors = [];
    await expect(importStorageMetadata({ ...input, groups: 'options' })).resolves.toMatchObject({ imported: true });
  });
  it('替换属性预览明确列旧字段及待复核值删除，未选配置保留', async () => {
    writeDraft(cwd, 1, {
      ...readDraft(cwd, 1)!,
      orphanedInputAttrs: [{ key: 'orphan', value: 'keep-until-confirmed' }],
    });
    const log = vi.fn();
    await importStorageMetadata({ ...input, reporter: { log, warn: vi.fn(), error: vi.fn() } });
    expect(log).toHaveBeenCalledWith(expect.stringContaining('移除字段 old'));
    expect(log).toHaveBeenCalledWith(expect.stringContaining('替换待复核附加值'));
    expect(readDraft(cwd, 1)?.customPropertyDescriptors).toContainEqual(
      expect.objectContaining({ key: 'options_keep' }),
    );
  });
  it('同key标准与补充双重来源拒绝，不猜优先级', async () => {
    input.apis!.filesInfo = async () => ({
      ret: 0,
      errCode: 0,
      data: { metaInfoArray: [{ key: 'caption', name: '说明', insertMode: 2 }] },
    });
    input.apis!.getAttrsInfoByKey = async () => ({
      ret: 0,
      errCode: 0,
      data: { key: 'caption', format: 6, contentRule: {} },
    });
    object.systemPropertyDescriptors = [{ key: 'caption', insertMode: 2, valueDisplay: 'one' }];
    object.customPropertyDescriptors = [{ key: 'caption', name: '来源', type: 'readonlyText', defaultValue: 'two' }];
    const before = bytes();
    await expect(importStorageMetadata(input)).rejects.toMatchObject({ code: 'STORAGE_METADATA_INVALID' });
    expect(bytes()).toBe(before);
  });
  it('转换值不合法整次拒绝，不清空或截断', async () => {
    input.apis!.filesInfo = async () => ({
      ret: 0,
      errCode: 0,
      data: { metaInfoArray: [{ key: 'amount', name: '数量', insertMode: 2 }] },
    });
    input.apis!.getAttrsInfoByKey = async () => ({
      ret: 0,
      errCode: 0,
      data: { key: 'amount', format: 8, contentRule: { min: 1, max: 10 } },
    });
    object.customPropertyDescriptors = [{ key: 'amount', name: '旧数量', type: 'readonlyText', defaultValue: 'abc' }];
    const before = bytes();
    await expect(importStorageMetadata(input)).rejects.toMatchObject({ code: 'ATTR_SYSTEM_VALUE' });
    expect(bytes()).toBe(before);
  });
  it('合法系统附加值与自定义属性分别导入，冒占系统名称拒绝', async () => {
    input.apis!.filesInfo = async () => ({
      ret: 0,
      errCode: 0,
      data: { metaInfoArray: [{ key: 'caption', name: '说明', insertMode: 2 }] },
    });
    input.apis!.getAttrsInfoByKey = async () => ({
      ret: 0,
      errCode: 0,
      data: { key: 'caption', format: 6, contentRule: {} },
    });
    object.systemPropertyDescriptors = [{ key: 'caption', insertMode: 2, valueDisplay: '' }];
    await importStorageMetadata(input);
    expect(readDraft(cwd, 1)?.inputAttrs).toEqual([{ key: 'caption', value: '' }]);
    const before = bytes();
    object.customPropertyDescriptors = [{ key: 'custom', name: '说明', type: 'readonlyText', defaultValue: '' }];
    await expect(importStorageMetadata(input)).rejects.toMatchObject({ code: 'ATTR_SYSTEM_CONFLICT' });
    expect(bytes()).toBe(before);
  });
  it('替换属性组，保留配置/文件/身份并保留文本空串', async () => {
    const identity = readFileSync(path.join(cwd, '.freelog', '1.json'), 'utf8');
    await importStorageMetadata(input);
    expect(readDraft(cwd, 1)).toMatchObject({
      fileSha1: 'a'.repeat(40),
      filename: 'asset.png',
      customPropertyDescriptors: [
        { key: 'options_keep', defaultValue: '' },
        { key: 'new', defaultValue: '' },
      ],
    });
    expect(readFileSync(path.join(cwd, '.freelog', '1.json'), 'utf8')).toBe(identity);
  });
  it('明确空组清空，缺失数组不能冒充空组', async () => {
    object.customPropertyDescriptors = [];
    await importStorageMetadata(input);
    expect(readDraft(cwd, 1)?.customPropertyDescriptors).toHaveLength(1);
    const before = bytes();
    delete object.customPropertyDescriptors;
    await expect(importStorageMetadata(input)).rejects.toMatchObject({ code: 'STORAGE_METADATA_INVALID' });
    expect(bytes()).toBe(before);
  });
  it.each(['', 'attributes,attributes', 'unknown', 'attributes,'])('拒绝非法组 %s', async (groups) => {
    const before = bytes();
    await expect(importStorageMetadata({ ...input, groups })).rejects.toMatchObject({
      code: 'STORAGE_METADATA_GROUPS',
    });
    expect(bytes()).toBe(before);
  });
  it.each(['radio', 'checkbox', 'select'])('不支持类型或非首项默认值%s整次拒绝', async (type) => {
    object.customPropertyDescriptors = [
      { key: 'options_x', name: 'x', type, defaultValue: 'b', candidateItems: ['a', 'b'] },
    ];
    const before = bytes();
    await expect(importStorageMetadata({ ...input, groups: 'attributes,options' })).rejects.toMatchObject({
      code: 'CUSTOM_PROPERTY_INVALID',
    });
    expect(bytes()).toBe(before);
  });
  it('确认期间对象变化不写盘', async () => {
    const before = bytes();
    await expect(
      importStorageMetadata({
        ...input,
        yes: false,
        prompts: {
          ...headlessPrompts,
          confirmDestructive: async () => {
            object.customPropertyDescriptors = [];
            return true;
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'STORAGE_METADATA_CHANGED' });
    expect(bytes()).toBe(before);
  });
  it('确认期间当前类型命名空间变化，旧预览不得写盘', async () => {
    let changed = false;
    input.apis!.getByCode = async () => ({
      ret: 0,
      errCode: 0,
      data: {
        code: 'IMAGE',
        name: '图片',
        status: 1,
        isTerminate: true,
        subjectType: 1,
        attrs: changed ? [{ key: 'reserved', name: '新标准' }] : [],
        resourceConfig: { supportOptionalConfig: 2 },
      },
    });
    const before = bytes();
    await expect(
      importStorageMetadata({
        ...input,
        prompts: {
          ...headlessPrompts,
          confirmDestructive: async () => {
            changed = true;
            return true;
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'STORAGE_METADATA_CHANGED' });
    expect(bytes()).toBe(before);
  });
  it('确认期间稿变化保留后来稿', async () => {
    await expect(
      importStorageMetadata({
        ...input,
        prompts: {
          ...headlessPrompts,
          confirmDestructive: async () => {
            writeDraft(cwd, 1, { ...readDraft(cwd, 1)!, filename: 'later.png' });
            return true;
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'DRAFT_CHANGED' });
    expect(readDraft(cwd, 1)?.filename).toBe('later.png');
  });
  it('非交互缺确认零写，取消零写', async () => {
    const before = bytes();
    await expect(importStorageMetadata({ ...input, yes: false })).rejects.toMatchObject({
      code: 'DRAFT_DESTRUCTIVE_NEED_YES',
      message: '有未提交工作稿；请加 --yes 确认导入所选元数据',
    });
    expect(
      await importStorageMetadata({ ...input, prompts: { ...headlessPrompts, confirmDestructive: async () => false } }),
    ).toMatchObject({ imported: false });
    expect(bytes()).toBe(before);
  });
});

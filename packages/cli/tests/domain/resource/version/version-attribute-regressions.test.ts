import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loginAccount } from '../../../../src/domain/account/login';
import { waitAnalyzeSse } from '../../../../src/domain/artifacts/analyze';
import { applyCliEnv, resetEnvForTests } from '../../../../src/domain/env';
import { draftPull } from '../../../../src/domain/resource/version/draftPull';
import { uploadAndAnalyze } from '../../../../src/domain/resource/version/file';
import { attrAdd, attrList, attrSet } from '../../../../src/domain/resource/version/form/attr';
import { optionAdd, optionList, optionSet } from '../../../../src/domain/resource/version/form/option';
import { buildVersionPayload, submitVersion } from '../../../../src/domain/resource/version/submit';
import { draftFilePath, readDraft, writeDraft } from '../../../../src/local/draft';
import { createIdentity } from '../../../../src/local/identity';
import { pendingOperationFilePath } from '../../../../src/local/pendingOperation';
import type { IdentityRecord } from '../../../../src/local/types';
import { FServiceAPI } from '../../../../src/platform/api';
import { filePreparationFixture, fileTypeFixture } from '../../../helpers/domain-workspace';
import { draftEditResourceInfo } from '../../../helpers/draft-edit-workspace';

vi.mock('../../../../src/platform/api', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../../src/platform/api')>();
  return {
    ...original,
    FServiceAPI: {
      ...original.FServiceAPI,
      Resource: { ...original.FServiceAPI.Resource },
      Storage: { ...original.FServiceAPI.Storage },
    },
  };
});

// Console 当前 utils/service.ts 的真实接口形态：类型 attrs 只保留 key/name，
// SSE/已发版本 descriptor 提供 insertMode，规则从 getAttrsInfoByKey 独立读取。
const meta = [
  { key: 'fileSize', name: '文件大小', insertMode: 1, valueDisplay: '12KB' },
  { key: 'bundleTool', name: '打包工具', insertMode: 2, valueDisplay: 'vite' },
  { key: 'noderuntime_target_version', name: '运行时目标版本', insertMode: 2, valueDisplay: '0.5' },
  { key: 'subtitle', name: '副标题', insertMode: 2, valueDisplay: '' },
  { key: 'width', name: '宽度', insertMode: 2, valueDisplay: '100' },
  { key: 'futureField', name: '未来字段', insertMode: 2, valueDisplay: '' },
];

function platformApis(items: Record<string, unknown>[] = meta, latestVersion?: string) {
  return {
    info: draftEditResourceInfo('resource-1', 7, latestVersion),
    getByCode: vi.fn(async () => ({
      ...fileTypeFixture('RT001'),
      data: {
        ...fileTypeFixture('RT001').data,
        code: 'RT001',
        isTerminate: true,
        status: 1,
        subjectType: 1,
        supportOptionalConfig: 2,
        attrs: items.map(({ key, name }) => ({ key, name })),
      },
    })),
    filesInfo: async () => ({ ret: 0, errCode: 0, data: { metaInfoArray: items } }),
    getAttrsInfoByKey: vi.fn(async ({ key }: Record<string, unknown>) => ({
      ret: 0,
      errCode: 0,
      data: {
        key,
        insertMode: 2,
        format: key === 'bundleTool' ? 10 : key === 'width' ? 8 : key === 'futureField' ? 99 : 6,
        contentRule:
          key === 'bundleTool'
            ? { allowedElements: ['vite', 'webpack'] }
            : key === 'width'
              ? { min: 0, max: 100 }
              : { maxLength: 140 },
      },
    })),
  };
}

describe('系统属性与自定义表单的跨流程回归', () => {
  let cwd: string;
  let identity: IdentityRecord;

  beforeEach(async () => {
    vi.spyOn(FServiceAPI.Resource, 'getResourceBySha1').mockResolvedValue({ ret: 0, errCode: 0, data: [] } as never);
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-system-attrs-'));
    applyCliEnv({ flag: 'test' });
    // 本组所有平台事实均显式注入；漏注入应立即失败，不能意外请求真实环境。
    vi.spyOn(FServiceAPI.Resource, 'getResourceTypeInfoByCode').mockImplementation(async () => {
      throw new Error('测试缺少资源类型 API 注入');
    });
    vi.spyOn(FServiceAPI.Resource, 'getAttrsInfoByKey').mockImplementation(async () => {
      throw new Error('测试缺少系统属性规则 API 注入');
    });
    for (const method of ['lookDraft', 'saveVersionsDraft', 'deleteResourceDraft'] as const) {
      vi.spyOn(FServiceAPI.Resource, method).mockImplementation(async () => {
        throw new Error('CLI 版本流程不能读写网页草稿');
      });
    }
    await loginAccount({
      cwd,
      homeDir: cwd,
      loginName: 'alice',
      password: 'x',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 't' } }),
    });
    identity = createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'resource-1',
      name: 'theme',
      typeCode: 'RT001',
      filePath: 'artifact.bin',
      env: 'test',
    });
    writeDraft(cwd, identity.n, {
      fileSha1: 'sha-current',
      analyzedSha1: 'sha-current',
      filename: 'artifact.bin',
      baseUpcastResources: [],
      authExcludedItems: [],
    });
  });

  afterEach(() => {
    expect(FServiceAPI.Resource.lookDraft).not.toHaveBeenCalled();
    expect(FServiceAPI.Resource.saveVersionsDraft).not.toHaveBeenCalled();
    expect(FServiceAPI.Resource.deleteResourceDraft).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    resetEnvForTests();
    rmSync(cwd, { recursive: true, force: true });
  });

  const bytes = () => readFileSync(draftFilePath(cwd, identity.n), 'utf8');

  it('真实 author JSON空对象规则贯通文件分析、规则展示和附加值编辑，响应与只读稿不变', async () => {
    const author = { key: 'author', name: '作者', insertMode: 2, valueDisplay: '' };
    const definition = Object.freeze({ key: 'author', format: 6, contentRule: ' { } ' });
    const apis = {
      ...platformApis([author]),
      getAttrsInfoByKey: vi.fn(async () => ({ ret: 0, errCode: 0, data: definition })),
      fileIsExist: async () => ({ ret: 0, errCode: 0, data: { isExisting: true } }),
    };
    writeFileSync(path.join(cwd, 'artifact.bin'), 'author fixture bytes');
    await uploadAndAnalyze({ cwd, identity, yes: true, apis });
    const beforeList = bytes();
    const output = await attrList(cwd, undefined, apis);
    expect(output).toContain('作者 (author) = （未填写）');
    expect(output).toContain('规则={}');
    expect(output).not.toContain('规则="');
    expect(bytes()).toBe(beforeList);
    await attrSet(cwd, { line: '键=author 值=张三', yes: true, apis });
    expect(readDraft(cwd, identity.n)).toMatchObject({
      inputAttrs: [{ key: 'author', value: '张三' }],
    });
    expect(definition.contentRule).toBe(' { } ');
  });

  it.each([
    ['JSON零长度约束', '{"maxLength":0}', 'ATTR_SYSTEM_VALUE'],
    ['非法JSON规则', 'FAKE_PRIVATE_RULE', 'ATTR_SYSTEM_LOAD'],
    ['JSON数组规则', '[]', 'ATTR_SYSTEM_LOAD'],
  ])('%s拒绝附加值编辑且保留原稿', async (_label, contentRule, code) => {
    const definition = Object.freeze({ key: 'author', format: 6, contentRule });
    const apis = {
      ...platformApis([{ key: 'author', name: '作者', insertMode: 2, valueDisplay: '' }]),
      getAttrsInfoByKey: vi.fn(async () => ({ ret: 0, errCode: 0, data: definition })),
    };
    const before = bytes();
    await expect(attrSet(cwd, { line: '键=author 值=张三', yes: true, apis })).rejects.toMatchObject({ code });
    expect(bytes()).toBe(before);
    expect(definition.contentRule).toBe(contentRule);
  });

  it('文件分析遇到非法字符串规则不写回SHA或覆盖原稿', async () => {
    writeFileSync(path.join(cwd, 'artifact.bin'), 'invalid author fixture');
    const before = bytes();
    await expect(
      uploadAndAnalyze({
        cwd,
        identity,
        yes: true,
        apis: {
          ...platformApis([{ key: 'author', name: '作者', insertMode: 2 }]),
          getAttrsInfoByKey: async () => ({
            ret: 0,
            errCode: 0,
            data: { key: 'author', format: 6, contentRule: 'FAKE_PRIVATE_RULE' },
          }),
          fileIsExist: async () => ({ ret: 0, errCode: 0, data: { isExisting: true } }),
        },
      }),
    ).rejects.toMatchObject({ code: 'ATTR_SYSTEM_LOAD' });
    expect(bytes()).toBe(before);
  });

  async function pullPublishedVersion() {
    const apis = {
      info: vi.fn(async () => ({
        ret: 0,
        errCode: 0,
        data: {
          baseUpcastResources: [],
          resourceId: identity.resourceId,
          userId: 7,
          latestVersion: '1.0.0',
          status: 4,
          subjectType: 1,
        },
      })),
      resourceVersionInfo1: vi.fn(async () => ({
        ret: 0,
        errCode: 0,
        data: {
          resourceId: identity.resourceId,
          version: '1.0.0',
          fileSha1: 'sha-published',
          filename: 'theme.zip',
          systemPropertyDescriptors: meta.slice(0, 4),
          // 真实版本以 systemPropertyDescriptors 为准；即便异常带了这个字段也不能猜测继承。
          inputAttrs: [{ key: 'poison', value: 'not-a-published-descriptor' }],
          customPropertyDescriptors: [
            { key: 'author', name: '作者', type: 'readonlyText', defaultValue: '张三', remark: '' },
            { key: 'theme', name: '主题', type: 'editableText', defaultValue: '', remark: '' },
          ],
          dependencies: [{ resourceId: 'dep-1', versionRange: '^1.0.0' }],
        },
      })),
    };
    await draftPull({ cwd, homeDir: cwd, yes: true, apis });
    expect(apis.info).toHaveBeenCalledTimes(2);
    for (const call of [1, 2])
      expect(apis.info).toHaveBeenNthCalledWith(call, {
        resourceIdOrName: identity.resourceId,
        isLoadLatestVersionInfo: 1,
      });
    expect(apis.resourceVersionInfo1).toHaveBeenCalledWith({ resourceId: identity.resourceId, version: '1.0.0' });
    return readDraft(cwd, identity.n)!;
  }

  it('旧版本真实 descriptor 恢复附加值含空值，原始属性不进入 inputAttrs，也不请求网页草稿', async () => {
    const draft = await pullPublishedVersion();
    expect(draft.analyzedSha1).toBeNull();
    expect(draft.inputAttrs).toEqual([
      { key: 'bundleTool', value: 'vite' },
      { key: 'noderuntime_target_version', value: '0.5' },
      { key: 'subtitle', value: '' },
    ]);
    expect(buildVersionPayload({ resourceId: identity.resourceId!, version: '1.0.1', draft })).toEqual({
      resourceId: identity.resourceId,
      version: '1.0.1',
      fileSha1: 'sha-published',
      filename: 'theme.zip',
      description: '',
      customPropertyDescriptors: [
        { key: 'author', name: '作者', type: 'readonlyText', defaultValue: '张三', remark: '' },
        { key: 'theme', name: '主题', type: 'editableText', defaultValue: '', remark: '' },
      ],
      dependencies: [{ resourceId: 'dep-1', versionRange: '^1.0.0' }],
      inputAttrs: draft.inputAttrs,
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    expect(optionList(cwd)).toContain('theme= 主题');
  });

  it('已发版本 pull 后按类型定义填写附加值，不要求或伪写文件分析标记', async () => {
    await pullPublishedVersion();
    const apis = platformApis(
      meta.filter((item) => item.key !== 'futureField'),
      '1.0.0',
    );
    const definitions = vi.fn(apis.filesInfo);
    await attrSet(cwd, { line: '键=bundleTool 值=webpack', yes: true, apis: { ...apis, filesInfo: definitions } });
    expect(definitions).toHaveBeenCalledWith({ resourceTypeCode: 'RT001' });
    expect(readDraft(cwd, identity.n)).toMatchObject({
      analyzedSha1: null,
      inputAttrs: expect.arrayContaining([{ key: 'bundleTool', value: 'webpack' }]),
    });
  });

  it.each([
    ['不存在的键', '键=notRegistered 值=1'],
    ['原始属性', '键=fileSize 值=100'],
    ['未知格式', '键=futureField 值=1'],
    ['下拉非法值', '键=bundleTool 值=rollup'],
    ['整数越界', '键=width 值=101'],
    ['整数非整数', '键=width 值=1.5'],
    ['缺少显式值', '键=bundleTool'],
    ['系统名称不可改', '键=bundleTool 名称=自定义 值=vite'],
    ['系统说明不可改', '键=bundleTool 说明=自定义 值=vite'],
  ])('%s被拒绝，原稿字节不变', async (_label, line) => {
    const before = bytes();
    await expect(attrSet(cwd, { line, yes: true, apis: platformApis() })).rejects.toMatchObject({
      code: expect.stringMatching(/^ATTR_SYSTEM_/),
    });
    expect(bytes()).toBe(before);
  });

  it('附加值允许明确清空，不能把缺少值当成清空', async () => {
    writeDraft(cwd, identity.n, { ...readDraft(cwd, identity.n)!, inputAttrs: [{ key: 'bundleTool', value: 'vite' }] });
    await attrSet(cwd, { line: '键=bundleTool 值=', yes: true, apis: platformApis() });
    expect(readDraft(cwd, identity.n)?.inputAttrs).toContainEqual({ key: 'bundleTool', value: '' });
  });

  it('编辑一项时同步复核其他继承值，规则收紧的另一项转入待复核而非冒充有效', async () => {
    writeDraft(cwd, identity.n, {
      ...readDraft(cwd, identity.n)!,
      analyzedSha1: null,
      inputAttrs: [
        { key: 'bundleTool', value: 'vite' },
        { key: 'width', value: '101' },
      ],
    });
    await attrSet(cwd, { line: '键=bundleTool 值=webpack', yes: true, apis: platformApis() });
    const draft = readDraft(cwd, identity.n)!;
    expect(draft.analyzedSha1).toBeNull();
    expect(draft.inputAttrs).toEqual([{ key: 'bundleTool', value: 'webpack' }]);
    expect(draft.orphanedInputAttrs).toEqual([{ key: 'width', value: '101' }]);
  });

  it.each([
    ['attr key', 'attr', '名称=自定义 键=bundleTool 值=vite'],
    ['attr name', 'attr', '名称=打包工具 键=custom 值=vite'],
    ['option name', 'option', '名称=打包工具 键=custom 方式=文本'],
  ])('%s 不得占用系统字段，支持可选配置的注入不绕过冲突检查', async (_label, mode, line) => {
    const before = bytes();
    const input = { line, yes: true, supportOptionalConfig: true, apis: platformApis() };
    await expect(mode === 'attr' ? attrAdd(cwd, input) : optionAdd(cwd, input)).rejects.toMatchObject({
      code: 'ATTR_SYSTEM_CONFLICT',
    });
    expect(bytes()).toBe(before);
  });

  it.each(['attr', 'option'])('%s 改名不得与系统名称冲突', async (mode) => {
    writeDraft(cwd, identity.n, {
      ...readDraft(cwd, identity.n)!,
      customPropertyDescriptors: [
        {
          key: 'custom',
          name: '自己的名称',
          type: mode === 'attr' ? 'readonlyText' : 'editableText',
          defaultValue: '',
        },
      ],
    });
    const before = bytes();
    const input = { line: '键=custom 名称=打包工具', yes: true, supportOptionalConfig: true, apis: platformApis() };
    await expect(mode === 'attr' ? attrSet(cwd, input) : optionSet(cwd, input)).rejects.toMatchObject({
      code: 'ATTR_SYSTEM_CONFLICT',
    });
    expect(bytes()).toBe(before);
  });

  it.each([
    ['attr', 'key'],
    ['attr', 'name'],
    ['option', 'key'],
    ['option', 'name'],
    ['submit', 'key'],
    ['submit', 'name'],
  ] as const)('%s 消费者拒绝仅类型保留、未出现在当前SHA分析中的系统%s冲突', async (consumer, field) => {
    // 属性§1要求类型与当前SHA取完整命名空间；空raw可能不出现在SSE展示中。
    const apis = platformApis([]);
    apis.getByCode.mockResolvedValue({
      ...fileTypeFixture('RT001'),
      data: {
        ...fileTypeFixture('RT001').data,
        subjectType: 1,
        supportOptionalConfig: 2,
        attrs: [{ key: 'options_hidden', name: '隐藏系统项' }],
      },
    });
    const key = field === 'key' ? 'options_hidden' : 'mine';
    const name = field === 'name' ? '隐藏系统项' : '自己的名称';
    const createVersion = vi.fn(async (_payload: Record<string, unknown>) => ({ ret: 0, errCode: 0, data: {} }));
    if (consumer === 'submit') {
      writeDraft(cwd, identity.n, {
        ...readDraft(cwd, identity.n)!,
        customPropertyDescriptors: [{ key, name, type: 'readonlyText', defaultValue: '' }],
      });
    }
    const before = bytes();
    const action = () => {
      if (consumer === 'attr') return attrAdd(cwd, { line: `名称=${name} 键=${key} 值=`, yes: true, apis });
      if (consumer === 'option')
        return optionAdd(cwd, {
          line: `名称=${name} 键=${key} 方式=文本`,
          supportOptionalConfig: true,
          yes: true,
          apis,
        });
      return submitVersion({
        cwd,
        preparation: filePreparationFixture(cwd, { userId: 7, env: 'test' }),
        homeDir: cwd,
        identity,
        version: '1.0.0',
        apis: { ...apis, createVersion },
      });
    };
    await expect(action()).rejects.toMatchObject({ code: 'ATTR_SYSTEM_CONFLICT' });
    expect(apis.getByCode).toHaveBeenCalledWith({ code: 'RT001' });
    expect(apis.getAttrsInfoByKey).not.toHaveBeenCalled();
    expect(createVersion).not.toHaveBeenCalled();
    expect(existsSync(pendingOperationFilePath(cwd))).toBe(false);
    expect(bytes()).toBe(before);
  });

  it('严格SSE分块仍保留中文名称；同一元数据作为类型定义不能绕过重名检查', async () => {
    const frame = Buffer.from(
      `data: ${JSON.stringify({ sha1: 'sha-current', metaAnalyzeStatus: 2, metaInfoArray: meta })}\n\n`,
    );
    const split = frame.indexOf(Buffer.from('具')) + 1;
    const metadata = await waitAnalyzeSse(
      Readable.from([frame.subarray(0, split), frame.subarray(split)]),
      'sha-current',
    );
    const apis = {
      ...platformApis(),
      filesInfo: async () => ({ ret: 0, errCode: 0, data: metadata }),
    };
    const before = bytes();
    await expect(attrAdd(cwd, { line: '名称=打包工具 键=custom 值=vite', yes: true, apis })).rejects.toMatchObject({
      code: 'ATTR_SYSTEM_CONFLICT',
    });
    expect(bytes()).toBe(before);
  });

  it.each(['attr', 'option'])('%s set 不得继续编辑已占用系统 key 的手改条目', async (mode) => {
    writeDraft(cwd, identity.n, {
      ...readDraft(cwd, identity.n)!,
      customPropertyDescriptors: [
        {
          key: 'bundleTool',
          name: '伪装自定义',
          type: mode === 'attr' ? 'readonlyText' : 'editableText',
          defaultValue: '',
        },
      ],
    });
    const before = bytes();
    const input = { line: '键=bundleTool 值=vite', yes: true, supportOptionalConfig: true, apis: platformApis() };
    await expect(mode === 'attr' ? attrSet(cwd, input) : optionSet(cwd, input)).rejects.toMatchObject({
      code: 'ATTR_SYSTEM_CONFLICT',
    });
    expect(bytes()).toBe(before);
  });

  it('attr list 展示尚未填写的附加字段与平台规则，查询不得写稿', async () => {
    const before = bytes();
    const output = await attrList(cwd, undefined, platformApis());
    expect(output).toContain('bundleTool');
    expect(output).toContain('打包工具');
    expect(output).toContain('vite');
    expect(output).toContain('webpack');
    expect(output).toContain('noderuntime_target_version');
    expect(output).toContain('subtitle');
    expect(bytes()).toBe(before);
  });

  it.each([
    ['自定义 key 冲突', [{ key: 'bundleTool', name: '伪装自定义', type: 'readonlyText', defaultValue: 'vite' }], []],
    ['自定义 name 冲突', [{ key: 'fake', name: '打包工具', type: 'editableText', defaultValue: '' }], []],
    ['不认识的附加 key', [], [{ key: 'notRegistered', value: '1' }]],
    ['原始属性伪装附加值', [], [{ key: 'fileSize', value: '1' }]],
    ['非法附加值', [], [{ key: 'bundleTool', value: 'rollup' }]],
    ['自定义超长值', [{ key: 'custom', name: '自己的属性', type: 'readonlyText', defaultValue: 'x'.repeat(141) }], []],
    [
      '自定义重复键',
      [
        { key: 'custom', name: '自己的属性1', type: 'readonlyText', defaultValue: '' },
        { key: 'custom', name: '自己的属性2', type: 'readonlyText', defaultValue: '' },
      ],
      [],
    ],
    [
      '自定义与配置重复名',
      [
        { key: 'custom', name: '重复名', type: 'readonlyText', defaultValue: '' },
        { key: 'config', name: '重复名', type: 'editableText', defaultValue: '' },
      ],
      [],
    ],
    [
      '重复附加键',
      [],
      [
        { key: 'bundleTool', value: 'vite' },
        { key: 'bundleTool', value: 'webpack' },
      ],
    ],
    ['附加值不是字符串', [], [{ key: 'width', value: 1 }]],
  ])('提交前重新检查人工 JSON 的%s，拒绝 POST 且保留原稿', async (_label, customPropertyDescriptors, inputAttrs) => {
    writeDraft(cwd, identity.n, { ...readDraft(cwd, identity.n)!, customPropertyDescriptors, inputAttrs });
    const before = bytes();
    const createVersion = vi.fn(async (_payload: Record<string, unknown>) => ({ ret: 0, errCode: 0, data: {} }));
    await expect(
      submitVersion({
        cwd,
        preparation: filePreparationFixture(cwd, { userId: 7, env: 'test' }),
        homeDir: cwd,
        identity,
        version: '1.0.0',
        apis: {
          ...platformApis(),
          createVersion,
        },
      }),
    ).rejects.toMatchObject({ code: expect.stringMatching(/^(ATTR_SYSTEM_|CUSTOM_PROPERTY_)/) });
    expect(createVersion).not.toHaveBeenCalled();
    expect(bytes()).toBe(before);
  });

  it.each([
    [
      '仍有待复核附加值',
      { orphanedInputAttrs: [{ key: 'retired', value: '保留待复核' }] },
      'SUBMIT_ORPHANED_INPUT_ATTRS',
    ],
  ])('%s时提交保留原稿且零POST、零marker', async (_label, change, code) => {
    // 类型定义可用不代表旧失效值已经处理，待复核门禁继续保留。
    writeDraft(cwd, identity.n, { ...readDraft(cwd, identity.n)!, ...change });
    const before = bytes();
    const createVersion = vi.fn(async (_payload: Record<string, unknown>) => ({ ret: 0, errCode: 0, data: {} }));
    await expect(
      submitVersion({
        cwd,
        preparation: filePreparationFixture(cwd, { userId: 7, env: 'test' }),
        homeDir: cwd,
        identity,
        version: '1.0.0',
        apis: { ...platformApis(), createVersion },
      }),
    ).rejects.toMatchObject({ code });
    expect(createVersion).not.toHaveBeenCalled();
    expect(existsSync(pendingOperationFilePath(cwd))).toBe(false);
    expect(bytes()).toBe(before);
  });

  it('重新准备按类型规则保留合法值，只恢复当前允许的 orphan；非法值留待复核', async () => {
    writeFileSync(path.join(cwd, 'artifact.bin'), 'current bytes');
    writeDraft(cwd, identity.n, {
      ...readDraft(cwd, identity.n)!,
      inputAttrs: [
        { key: 'bundleTool', value: 'vite' },
        { key: 'width', value: '101' },
      ],
      orphanedInputAttrs: [
        { key: 'subtitle', value: '' },
        { key: 'noderuntime_target_version', value: '0.5' },
        { key: 'futureField', value: 'unknown' },
        { key: 'gone', value: 'keep-for-review' },
      ],
    });
    await uploadAndAnalyze({
      cwd,
      identity,
      yes: true,
      apis: { ...platformApis(), fileIsExist: async () => ({ ret: 0, errCode: 0, data: { isExisting: true } }) },
    });
    const draft = readDraft(cwd, identity.n)!;
    expect(draft.inputAttrs).toEqual([
      { key: 'bundleTool', value: 'vite' },
      { key: 'subtitle', value: '' },
      { key: 'noderuntime_target_version', value: '0.5' },
    ]);
    expect(draft.orphanedInputAttrs).toEqual([
      { key: 'width', value: '101' },
      { key: 'futureField', value: 'unknown' },
      { key: 'gone', value: 'keep-for-review' },
    ]);
  });

  it('无文件分析标记也可回显和发行合法自定义表单，payload 无系统 descriptor 泄漏', async () => {
    writeDraft(cwd, identity.n, { ...readDraft(cwd, identity.n)!, analyzedSha1: null });
    const apis = platformApis(meta.filter((item) => item.key !== 'futureField'));
    await attrAdd(cwd, { line: '名称=作者 键=author 值=张三', yes: true, apis });
    await optionAdd(cwd, { line: '名称=文案 键=copy 方式=文本 默认=', supportOptionalConfig: true, yes: true, apis });
    expect(await attrList(cwd, undefined, apis)).toContain('author=张三 作者');
    expect(optionList(cwd)).toBe('options_copy= 文案');
    expect(readDraft(cwd, identity.n)?.analyzedSha1).toBeNull();
    const createVersion = vi.fn(async (_payload: Record<string, unknown>) => ({ ret: 0, errCode: 0, data: {} }));
    await submitVersion({
      cwd,
      preparation: filePreparationFixture(cwd, { userId: 7, env: 'test' }),
      homeDir: cwd,
      identity,
      version: '1.0.0',
      apis: {
        ...apis,
        createVersion,
      },
    });
    expect(createVersion).toHaveBeenCalledWith(
      expect.objectContaining({
        customPropertyDescriptors: [
          { key: 'author', name: '作者', remark: '', type: 'readonlyText', defaultValue: '张三' },
          { key: 'options_copy', name: '文案', remark: '', type: 'editableText', defaultValue: '' },
        ],
        inputAttrs: [],
      }),
    );
    expect(createVersion.mock.calls[0]?.[0]).not.toHaveProperty('systemPropertyDescriptors');
    expect(existsSync(draftFilePath(cwd, identity.n))).toBe(false);
  });

  it('线上 DTO 的非下拉 candidateItems 空数组不阻断合法继承提交', async () => {
    const customPropertyDescriptors = [
      { key: 'author', name: '作者', type: 'readonlyText', defaultValue: '张三', candidateItems: [] },
      { key: 'copy', name: '文案', type: 'editableText', defaultValue: '', candidateItems: [] },
    ];
    writeDraft(cwd, identity.n, { ...readDraft(cwd, identity.n)!, customPropertyDescriptors });
    const createVersion = vi.fn(async (_payload: Record<string, unknown>) => ({ ret: 0, errCode: 0, data: {} }));
    await submitVersion({
      cwd,
      preparation: filePreparationFixture(cwd, { userId: 7, env: 'test' }),
      homeDir: cwd,
      identity,
      version: '1.0.0',
      apis: {
        ...platformApis(),
        createVersion,
      },
    });
    expect(createVersion).toHaveBeenCalledWith(expect.objectContaining({ customPropertyDescriptors }));
  });
});

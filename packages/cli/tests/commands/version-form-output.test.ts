import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../../src/bin/program';
import { createVersionOptionCommand } from '../../src/commands/version/option';
import { CliError } from '../../src/core/errors';
import * as tty from '../../src/core/tty';
import { resetEnvForTests } from '../../src/domain/env';
import * as drafts from '../../src/local/draft';
import { createIdentity } from '../../src/local/identity';
import { FServiceAPI } from '../../src/platform/api';
import { fileTypeFixture, loginDomainWorkspace } from '../helpers/domain-workspace';
import { draftEditResourceInfo } from '../helpers/draft-edit-workspace';

vi.mock('../../src/platform/api', async (original) => {
  const actual = await original<typeof import('../../src/platform/api')>();
  return {
    ...actual,
    FServiceAPI: {
      ...actual.FServiceAPI,
      Resource: { ...actual.FServiceAPI.Resource },
      Storage: { ...actual.FServiceAPI.Storage },
    },
  };
});

// 契约用例防止把预览当成功回执、把缺值当空串、把原始字段混入附加字段，
// 同时核对真实runCli stdout及落稿事实；平台仅采用现有SSE/规则DTO形状的合成值。
describe('属性及可选配置的机器输出与保存提示', () => {
  let cwd: string;
  let out: string[];
  let err: string[];
  const author = { key: 'author', name: '作者', type: 'readonlyText', defaultValue: '张三', remark: '' };
  const option = { key: 'options_copy', name: '文案', type: 'editableText', defaultValue: '', remark: '' };
  const writes = [
    ['add', ['add', '名称=标题 键=title 方式=文本 默认=标题值'], 'options_title'],
    ['set', ['set', '键=options_copy 默认=新文案'], 'options_copy'],
    ['rm', ['rm', 'options_copy'], 'options_copy'],
  ] as const;
  const bytes = () => readFileSync(drafts.draftFilePath(cwd, 1), 'utf8');
  const execute = (args: readonly string[]) =>
    runCli(['version', ...args, '--cwd', cwd, '--env', 'test'], {
      writeOut: (value) => out.push(value.trimEnd()),
      writeErr: (value) => err.push(value),
    });
  const receipt = (key: string, draftCreated = false) => ({
    key,
    saved: true,
    published: false,
    draftFile: '.freelog/1.version.json',
    draftCreated,
  });

  beforeEach(async () => {
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-form-output-'));
    await loginDomainWorkspace(cwd, cwd);
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'form-resource',
      name: 'form',
      typeCode: 'TEXT',
      filePath: 'artifact.txt',
      env: 'test',
    });
    drafts.writeDraft(cwd, 1, { customPropertyDescriptors: [author, option] });
    vi.spyOn(FServiceAPI.Resource, 'info').mockImplementation(draftEditResourceInfo('form-resource', 7) as never);
    vi.spyOn(FServiceAPI.Resource, 'getResourceTypeInfoByCode').mockResolvedValue({
      ...fileTypeFixture('TEXT'),
      data: { ...fileTypeFixture('TEXT').data, supportOptionalConfig: 2 },
    } as never);
    vi.spyOn(FServiceAPI.Storage, 'filesInfo').mockResolvedValue({
      ret: 0,
      errCode: 0,
      data: { metaInfoArray: [] },
    } as never);
    out = [];
    err = [];
    vi.spyOn(console, 'log').mockImplementation((value) => out.push(String(value)));
    vi.spyOn(tty, 'isInteractive').mockReturnValue(true);
    vi.spyOn(tty, 'selectQuestion').mockRejectedValue(new Error('不应进入终端选择'));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    resetEnvForTests();
    rmSync(cwd, { recursive: true, force: true });
  });

  it('attr list JSON无文件稿时保留自定义描述符并显式返回能力空态，零请求零写入', async () => {
    const before = bytes();
    expect(await execute(['attr', 'list', '--json'])).toBe(0);
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]!)).toEqual({
      customAttributes: [author],
      systemAttributes: [],
      definitionsAvailable: false,
    });
    expect(FServiceAPI.Resource.info).not.toHaveBeenCalled();
    expect(FServiceAPI.Resource.getResourceTypeInfoByCode).not.toHaveBeenCalled();
    expect(bytes()).toBe(before);
    expect(err).toEqual([]);
  });

  it('attr list只输出当前类型附加字段，区分未填与空串并沿用格式规则', async () => {
    drafts.writeDraft(cwd, 1, {
      ...drafts.readDraft(cwd, 1)!,
      fileSha1: 'form-sha',
      inputAttrs: [{ key: 'subtitle', value: '' }],
    });
    vi.spyOn(FServiceAPI.Storage, 'filesInfo').mockImplementation(
      async () =>
        ({
          ret: 0,
          errCode: 0,
          data: {
            metaInfoArray: [
              { key: 'fileSize', name: '文件大小', insertMode: 1, valueDisplay: '10KB' },
              { key: 'width', name: '宽度', insertMode: 2, valueDisplay: '99' },
              { key: 'subtitle', name: '副标题', insertMode: 2 },
              { key: 'future', name: '未来字段', insertMode: 2 },
            ],
          },
        }) as never,
    );
    const definitions = {
      width: { key: 'width', format: 8, contentRule: '{"min":0,"max":100}' },
      subtitle: { key: 'subtitle', format: 6, contentRule: {} },
      future: { key: 'future', format: 99, contentRule: {} },
    };
    vi.spyOn(FServiceAPI.Resource, 'getAttrsInfoByKey').mockImplementation(
      async ({ key }) => ({ ret: 0, errCode: 0, data: definitions[key as keyof typeof definitions] }) as never,
    );
    const before = bytes();
    expect(await execute(['attr', 'list', '--json'])).toBe(0);
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]!)).toEqual({
      customAttributes: [author],
      systemAttributes: [
        { key: 'width', name: '宽度', value: null, format: 8, editable: true, contentRule: { min: 0, max: 100 } },
        { key: 'subtitle', name: '副标题', value: '', format: 6, editable: true, contentRule: {} },
        { key: 'future', name: '未来字段', value: null, format: 99, editable: false, contentRule: {} },
      ],
      definitionsAvailable: true,
    });
    expect(FServiceAPI.Storage.filesInfo).toHaveBeenCalledExactlyOnceWith({
      resourceTypeCode: 'TEXT',
    });
    expect(FServiceAPI.Resource.getAttrsInfoByKey).toHaveBeenCalledTimes(3);
    expect(FServiceAPI.Resource.getResourceTypeInfoByCode).not.toHaveBeenCalled();
    expect(bytes()).toBe(before);
    expect(err).toEqual([]);
  });

  it.each([false, true])('option list JSON保留描述符，empty=%s', async (empty) => {
    if (empty) drafts.writeDraft(cwd, 1, { customPropertyDescriptors: [author] });
    const before = bytes();
    expect(await execute(['option', 'list', '--json'])).toBe(0);
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]!)).toEqual(empty ? [] : [option]);
    expect(bytes()).toBe(before);
    expect(FServiceAPI.Resource.info).not.toHaveBeenCalled();
  });

  it('attr list类型定义可用且无附加字段仍表达definitionsAvailable=true，不伪造系统字段', async () => {
    drafts.writeDraft(cwd, 1, { ...drafts.readDraft(cwd, 1)!, fileSha1: 'empty-system-sha' });
    vi.spyOn(FServiceAPI.Storage, 'filesInfo').mockImplementation(
      async () => ({ ret: 0, errCode: 0, data: { metaInfoArray: [] } }) as never,
    );
    expect(await execute(['attr', 'list', '--json'])).toBe(0);
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]!)).toEqual({
      customAttributes: [author],
      systemAttributes: [],
      definitionsAvailable: true,
    });
  });

  it('attr list系统附加规则缺format仍沿用既有加载门禁，不能生成成功结果', async () => {
    drafts.writeDraft(cwd, 1, { ...drafts.readDraft(cwd, 1)!, fileSha1: 'invalid-format-sha' });
    vi.spyOn(FServiceAPI.Storage, 'filesInfo').mockImplementation(
      async () =>
        ({
          ret: 0,
          errCode: 0,
          data: { metaInfoArray: [{ key: 'subtitle', name: '副标题', insertMode: 2 }] },
        }) as never,
    );
    vi.spyOn(FServiceAPI.Resource, 'getAttrsInfoByKey').mockResolvedValue({
      ret: 0,
      errCode: 0,
      data: { key: 'subtitle', contentRule: {} },
    } as never);
    const before = bytes();
    expect(await execute(['attr', 'list', '--json'])).toBe(1);
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]!)).toEqual({
      code: 'ATTR_SYSTEM_LOAD',
      message: '读取系统属性失败：附加属性 subtitle 的格式定义无效',
      category: 'other',
      outcome: 'error',
    });
    expect(bytes()).toBe(before);
  });

  it.each(writes)('option %s JSON只在落盘后输出唯一准确回执，无终端问答', async (action, args, key) => {
    vi.spyOn(tty, 'confirmWrite').mockRejectedValue(new Error('不应进入终端确认'));
    const before = drafts.readDraft(cwd, 1)!;
    expect(await execute(['option', ...args, '--json', '--yes'])).toBe(0);
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]!)).toEqual(receipt(key));
    const properties = {
      add: [
        author,
        option,
        { key: 'options_title', name: '标题', type: 'editableText', defaultValue: '标题值', remark: '' },
      ],
      set: [author, { ...option, defaultValue: '新文案' }],
      rm: [author],
    };
    expect(drafts.readDraft(cwd, 1)).toEqual({ ...before, customPropertyDescriptors: properties[action] });
    expect(tty.confirmWrite).not.toHaveBeenCalled();
    expect(err).toEqual([]);
  });

  it('option首次add回执只在实际创建新稿时标记draftCreated', async () => {
    unlinkSync(drafts.draftFilePath(cwd, 1));
    expect(await execute(['option', ...writes[0][1], '--json', '--yes'])).toBe(0);
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]!)).toEqual(receipt('options_title', true));
    expect(drafts.readDraft(cwd, 1)?.draftKind).toBe('initial');
  });

  it.each(writes)('option %s文本保存明确本地稿与尚未发行', async (_action, args) => {
    expect(await execute(['option', ...args, '--yes'])).toBe(0);
    expect(out.join('\n')).toContain('已保存至本地工作稿，尚未发行：.freelog/1.version.json');
    expect(out.join('\n')).not.toContain('已创建首版工作稿');
  });

  it.each(writes)('option %s JSON缺yes在恢复/选择/领域调用前拒绝', async (_action, args) => {
    const before = bytes();
    expect(await execute(['option', ...args, '--json'])).toBe(2);
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]!)).toEqual({
      code: 'FORM_NEED_YES',
      message: 'JSON可选配置写操作必须同时提供 --yes；未修改工作稿',
      category: 'input',
      outcome: 'error',
    });
    expect(FServiceAPI.Resource.info).not.toHaveBeenCalled();
    expect(FServiceAPI.Resource.getResourceTypeInfoByCode).not.toHaveBeenCalled();
    expect(bytes()).toBe(before);
    expect(tty.selectQuestion).not.toHaveBeenCalled();
  });

  it.each(writes)('独立装配option %s action也在领域调用前拒绝JSON缺yes', async (_action, args) => {
    const before = bytes();
    await expect(
      createVersionOptionCommand().parseAsync([...args, '--cwd', cwd, '--json'], { from: 'user' }),
    ).rejects.toMatchObject({ code: 'FORM_NEED_YES' });
    expect(out).toEqual([]);
    expect(FServiceAPI.Resource.info).not.toHaveBeenCalled();
    expect(bytes()).toBe(before);
  });

  it.each(['add', 'set'])('option %s JSON缺少行参数时受控失败且不进入终端问答', async (action) => {
    const before = bytes();
    expect(await execute(['option', action, '--json', '--yes'])).toBe(1);
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]!)).toEqual({
      code: 'FORM_LINE_INVALID',
      message: '请提供字段',
      category: 'other',
      outcome: 'error',
    });
    expect(tty.selectQuestion).not.toHaveBeenCalled();
    expect(bytes()).toBe(before);
  });

  it.each(writes)('option %s写盘失败不输出成功且原稿不变', async (_action, args) => {
    const before = bytes();
    vi.spyOn(drafts, 'writeDraft').mockImplementation(() => {
      throw new CliError('模拟写盘失败', 'DRAFT_WRITE_FAILED');
    });
    expect(await execute(['option', ...args, '--json', '--yes'])).toBe(1);
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]!)).toEqual({
      code: 'DRAFT_WRITE_FAILED',
      message: '模拟写盘失败',
      category: 'other',
      outcome: 'error',
    });
    expect(bytes()).toBe(before);
    expect(err).toEqual([]);
  });

  it('首次add取消不创建工作稿且不输出保存成功', async () => {
    unlinkSync(drafts.draftFilePath(cwd, 1));
    vi.spyOn(tty, 'confirmWrite').mockRejectedValue(new CliError('已取消', 'FORM_CANCELLED'));
    expect(await execute(['option', ...writes[0][1]])).toBe(8);
    expect(out).toEqual([]);
    expect(err.join('')).toContain('已取消');
    expect(existsSync(drafts.draftFilePath(cwd, 1))).toBe(false);
  });
});

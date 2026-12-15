import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../../../../src/bin/program';
import { CliError } from '../../../../src/core/errors';
import { headlessPrompts } from '../../../../src/core/headlessInteraction';
import * as tty from '../../../../src/core/tty';
import { applyCliEnv, resetEnvForTests } from '../../../../src/domain/env';
import { attrAdd, attrReviewDiscard, attrRm, attrSet } from '../../../../src/domain/resource/version/form/attr';
import * as drafts from '../../../../src/local/draft';
import { createIdentity } from '../../../../src/local/identity';
import { FServiceAPI } from '../../../../src/platform/api';
import { loginDomainWorkspace } from '../../../helpers/domain-workspace';
import { draftEditResourceInfo } from '../../../helpers/draft-edit-workspace';

vi.mock('../../../../src/platform/api', async (original) => {
  const actual = await original<typeof import('../../../../src/platform/api')>();
  return {
    ...actual,
    FServiceAPI: {
      ...actual.FServiceAPI,
      Resource: { ...actual.FServiceAPI.Resource },
      Storage: { ...actual.FServiceAPI.Storage },
    },
  };
});

describe('属性写入回执绑定真实本地工作稿', () => {
  let cwd: string;
  let out: string[];
  let err: string[];
  const expected = (action: string, key: string, draftCreated = false) => ({
    action,
    key,
    resourceId: 'receipt-resource',
    draftFile: '.freelog/1.version.json',
    draftCreated,
    saved: true,
    published: false,
  });
  const bytes = () => readFileSync(drafts.draftFilePath(cwd, 1), 'utf8');
  const commands = [
    ['add', ['add', '名称=标题 键=title 值=标题值'], 'title'],
    ['set', ['set', '名称=作者 值=新作者'], 'author'],
    ['rm', ['rm', 'author'], 'author'],
    ['discard', ['review', 'discard', 'retired'], 'retired'],
  ] as const;
  const execute = (args: readonly string[]) =>
    runCli(['version', 'attr', ...args, '--cwd', cwd, '--env', 'test'], {
      writeOut: (text) => out.push(text.trimEnd()),
      writeErr: (text) => err.push(text),
    });

  beforeEach(async () => {
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-attribute-receipt-'));
    applyCliEnv({ flag: 'test' });
    await loginDomainWorkspace(cwd, cwd);
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'receipt-resource',
      name: 'receipt',
      typeCode: 'TEXT',
      filePath: 'artifact.txt',
      env: 'test',
    });
    drafts.writeDraft(cwd, 1, {
      customPropertyDescriptors: [{ key: 'author', name: '作者', type: 'readonlyText', defaultValue: '原作者' }],
      orphanedInputAttrs: [{ key: 'retired', value: '保留待复核' }],
    });
    vi.spyOn(FServiceAPI.Resource, 'info').mockImplementation(draftEditResourceInfo('receipt-resource', 7) as never);
    vi.spyOn(FServiceAPI.Resource, 'getResourceTypeInfoByCode').mockResolvedValue({
      ret: 0,
      errCode: 0,
      data: { attrs: [] },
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

  it.each([false, true])('add只在实际创建新稿时标记draftCreated=%s', async (draftCreated) => {
    if (draftCreated) unlinkSync(drafts.draftFilePath(cwd, 1));
    const receipt = await attrAdd(cwd, { line: '名称=标题 键=title 值=标题值', yes: true });
    expect(receipt).toEqual({ ...expected('add', 'title', draftCreated), preview: expect.stringContaining('预览：') });
    expect(drafts.readDraft(cwd, 1)?.customPropertyDescriptors).toContainEqual(
      expect.objectContaining({ key: 'title', defaultValue: '标题值' }),
    );
  });

  it('set按名称定位返回实际字段key，系统附加值也返回保存回执', async () => {
    expect(await attrSet(cwd, { line: '名称=作者 值=新作者', yes: true })).toEqual({
      ...expected('set', 'author'),
      preview: expect.stringContaining('新作者'),
    });
    expect(drafts.readDraft(cwd, 1)?.customPropertyDescriptors?.[0]?.defaultValue).toBe('新作者');
    drafts.writeDraft(cwd, 1, { ...drafts.readDraft(cwd, 1)!, fileSha1: 'current-sha', filename: 'artifact.txt' });
    const receipt = await attrSet(cwd, {
      line: '键=width 值=0',
      yes: true,
      apis: {
        filesInfo: async () => ({
          ret: 0,
          errCode: 0,
          data: { metaInfoArray: [{ key: 'width', name: '宽度', insertMode: 2 }] },
        }),
        getAttrsInfoByKey: async () => ({
          ret: 0,
          errCode: 0,
          data: { key: 'width', format: 8, contentRule: { min: 0, max: 10 } },
        }),
      },
    });
    expect(receipt).toMatchObject(expected('set', 'width'));
    expect(drafts.readDraft(cwd, 1)?.inputAttrs).toEqual([{ key: 'width', value: '0' }]);
  });

  it('rm和discard确认保存后返回准确目标', async () => {
    expect(await attrRm(cwd, 'author', { yes: true })).toEqual({
      ...expected('rm', 'author'),
      preview: expect.stringContaining('删除自定义属性'),
    });
    expect(drafts.readDraft(cwd, 1)?.customPropertyDescriptors).toEqual([]);
    expect(await attrReviewDiscard(cwd, { key: ' retired ', yes: true })).toEqual({
      ...expected('discard', 'retired'),
      preview: '即将丢弃待复核附加属性：retired',
    });
    expect(drafts.readDraft(cwd, 1)?.orphanedInputAttrs).toEqual([]);
  });

  it('discard取消返回未保存回执且保持原稿字节', async () => {
    const before = bytes();
    const write = vi.spyOn(drafts, 'writeDraft');
    expect(
      await attrReviewDiscard(cwd, {
        key: 'retired',
        prompts: { ...headlessPrompts, confirmDestructive: async () => false },
      }),
    ).toEqual({
      ...expected('discard', 'retired'),
      saved: false,
      cancelled: true,
      preview: '即将丢弃待复核附加属性：retired',
    });
    expect(bytes()).toBe(before);
    expect(write).not.toHaveBeenCalled();
  });

  it.each(['set', 'rm', 'discard'])('%s无稿仍拒绝且不自动建稿', async (action) => {
    unlinkSync(drafts.draftFilePath(cwd, 1));
    const call =
      action === 'set'
        ? attrSet(cwd, { line: '键=author 值=x', yes: true })
        : action === 'rm'
          ? attrRm(cwd, 'author', { yes: true })
          : attrReviewDiscard(cwd, { key: 'retired', yes: true });
    await expect(call).rejects.toMatchObject({ code: 'DRAFT_MISSING' });
    expect(existsSync(drafts.draftFilePath(cwd, 1))).toBe(false);
  });

  it.each(commands)('真实runCli %s JSON仅输出唯一回执且不调用终端确认', async (action, args, key) => {
    const before = drafts.readDraft(cwd, 1)!;
    const author = { key: 'author', name: '作者', type: 'readonlyText', defaultValue: '原作者' };
    const properties = {
      add: [author, { key: 'title', name: '标题', type: 'readonlyText', defaultValue: '标题值', remark: '' }],
      set: [{ ...author, defaultValue: '新作者' }],
      rm: [],
      discard: [author],
    };
    vi.spyOn(tty, 'confirmWrite').mockRejectedValue(new Error('不应进入终端确认'));
    vi.spyOn(tty, 'confirmDestructive').mockRejectedValue(new Error('不应进入终端确认'));
    expect(await execute([...args, '--yes', '--json'])).toBe(0);
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]!)).toEqual(expected(action, key));
    expect(drafts.readDraft(cwd, 1)).toEqual({
      ...before,
      customPropertyDescriptors: properties[action],
      orphanedInputAttrs: action === 'discard' ? [] : [{ key: 'retired', value: '保留待复核' }],
    });
    expect(err).toEqual([]);
  });

  it('真实runCli JSON首次add精确标记新建首版稿', async () => {
    unlinkSync(drafts.draftFilePath(cwd, 1));
    expect(await execute(['add', '名称=标题 键=title 值=标题值', '--yes', '--json'])).toBe(0);
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]!)).toEqual(expected('add', 'title', true));
    expect(drafts.readDraft(cwd, 1)?.draftKind).toBe('initial');
  });

  it.each(commands)('文本%s保存回执保留预览且不谎称新建或发行', async (_action, args) => {
    expect(await execute([...args, '--yes'])).toBe(0);
    expect(out.join('\n')).toContain('已保存至本地工作稿，尚未发行：.freelog/1.version.json');
    expect(out.join('\n')).not.toContain('已创建首版工作稿');
    expect(out.join('\n')).toContain(
      args[0] === 'review' ? '即将丢弃' : args[0] === 'rm' ? '删除自定义属性' : '预览：',
    );
  });

  it('首次add取消不创建稿且不返回成功回执', async () => {
    unlinkSync(drafts.draftFilePath(cwd, 1));
    await expect(
      attrAdd(cwd, {
        line: '名称=标题 键=title 值=x',
        prompts: {
          ...headlessPrompts,
          confirmWrite: async () => {
            throw new CliError('已取消', 'FORM_CANCELLED');
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'FORM_CANCELLED' });
    expect(existsSync(drafts.draftFilePath(cwd, 1))).toBe(false);
  });

  it('JSON写前并发复核失败只返回错误并保留外部工作稿', async () => {
    vi.mocked(FServiceAPI.Resource.info)
      .mockResolvedValueOnce({
        ret: 0,
        errCode: 0,
        data: { resourceId: 'receipt-resource', userId: 7, subjectType: 1, status: 4, baseUpcastResources: [] },
      } as never)
      .mockImplementationOnce(async () => {
        drafts.writeDraft(cwd, 1, { ...drafts.readDraft(cwd, 1)!, customPropertyDescriptors: [] });
        return {
          ret: 0,
          errCode: 0,
          data: { resourceId: 'receipt-resource', userId: 7, subjectType: 1, status: 4, baseUpcastResources: [] },
        } as never;
      });
    expect(await execute(['rm', 'author', '--yes', '--json'])).toBe(1);
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]!)).toEqual({
      code: 'DRAFT_CHANGED',
      message: '编辑期间工作稿已变化，未覆盖当前稿',
      category: 'other',
      outcome: 'error',
    });
    expect(drafts.readDraft(cwd, 1)?.customPropertyDescriptors).toEqual([]);
  });

  it.each(commands)('真实runCli %s JSON缺yes在领域调用前拒绝且零写', async (_action, args) => {
    const before = bytes();
    expect(await execute([...args, '--json'])).toBe(2);
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]!)).toEqual({
      code: 'FORM_NEED_YES',
      message: 'JSON属性写操作必须同时提供 --yes；未修改工作稿',
      category: 'input',
      outcome: 'error',
    });
    expect(FServiceAPI.Resource.info).not.toHaveBeenCalled();
    expect(bytes()).toBe(before);
    expect(err).toEqual([]);
  });

  it('多身份JSON缺yes也不进入身份问答', async () => {
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'other-resource',
      name: 'other',
      typeCode: 'TEXT',
      filePath: 'other.txt',
      env: 'test',
    });
    expect(await execute(['rm', 'author', '--json'])).toBe(2);
    expect(JSON.parse(out[0]!)).toEqual({
      code: 'FORM_NEED_YES',
      message: 'JSON属性写操作必须同时提供 --yes；未修改工作稿',
      category: 'input',
      outcome: 'error',
    });
    expect(tty.selectQuestion).not.toHaveBeenCalled();
  });

  it.each(commands)('真实runCli %s写盘失败不得返回成功回执', async (_action, args) => {
    const before = bytes();
    vi.spyOn(drafts, 'writeDraft').mockImplementation(() => {
      throw new CliError('模拟写盘失败', 'DRAFT_WRITE_FAILED');
    });
    expect(await execute([...args, '--yes', '--json'])).toBe(1);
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

  it('文本首次add保留预览且明确首版稿已保存、尚未发行', async () => {
    unlinkSync(drafts.draftFilePath(cwd, 1));
    expect(await execute(['add', '名称=标题 键=title 值=标题值', '--yes'])).toBe(0);
    expect(out.join('\n')).toContain('预览：');
    expect(out.join('\n')).toContain('已保存至本地工作稿，尚未发行');
    expect(out.join('\n')).toContain('已创建首版工作稿');
    expect(out.join('\n')).toContain('.freelog/1.version.json');
  });

  it('文本discard取消只显示取消且不声称已保存', async () => {
    const before = bytes();
    vi.spyOn(tty, 'confirmDestructive').mockResolvedValue(false);
    expect(await execute(['review', 'discard', 'retired'])).toBe(0);
    expect(out).toEqual(['已取消']);
    expect(bytes()).toBe(before);
  });
});

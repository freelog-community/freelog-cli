import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { updateListing } from '../../../../src/domain/resource/listing';
import { attrAdd, attrSet } from '../../../../src/domain/resource/version/form/attr';
import { optionAdd, optionSet } from '../../../../src/domain/resource/version/form/option';
import { assertKeyUnchanged, parseLine } from '../../../../src/domain/resource/version/form/parseLine';
import { previewLine } from '../../../../src/domain/resource/version/form/preview';
import { setDraftDescription } from '../../../../src/domain/resource/version/draftDescription';
import { readDraft, writeDraft } from '../../../../src/local/draft';
import { createIdentity } from '../../../../src/local/identity';
import { useDomainWorkspace, loginDomainWorkspace as login } from '../../../helpers/domain-workspace';
import { draftEditResourceInfo } from '../../../helpers/draft-edit-workspace';
import { FServiceAPI } from '../../../../src/platform/api';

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

describe('版本表单与字段契约', () => {
  let cwd: string;
  let resourceId: string;
  let latestVersion: string | undefined;
  useDomainWorkspace((workspace) => {
    cwd = workspace.cwd;
  });
  beforeEach(async () => {
    resourceId = 'res_attr';
    latestVersion = undefined;
    await login(cwd, cwd);
    vi.spyOn(FServiceAPI.Resource, 'info').mockImplementation(
      (params) =>
        draftEditResourceInfo(resourceId, 7, latestVersion)(params as unknown as Record<string, unknown>) as never,
    );
  });

  it('一行式与预览，键不能改', () => {
    const parsed = parseLine('名称=宽 键=width 值=1920');
    expect(parsed).toMatchObject({ name: '宽', key: 'width', value: '1920' });
    expect(previewLine(parsed)).toBe('预览：\n  名称=宽\n  键=width\n  值=1920');
    expect(() => assertKeyUnchanged('width', 'w')).toThrow(/键不能改/);
  });

  it('attr / option 写稿', async () => {
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'res_attr',
      name: 'a',
      typeCode: 'VIDEO',
      filePath: 'attr.mp4',
      env: 'test',
    });
    await attrAdd(cwd, { line: '名称=宽 键=width 值=1', yes: true });
    expect(readDraft(cwd, 1)?.customPropertyDescriptors?.[0]?.key).toBe('width');
    writeDraft(cwd, 1, {
      ...readDraft(cwd, 1)!,
      fileSha1: 'abc',
    });
    await optionAdd(cwd, {
      line: '名称=颜色 键=color 方式=文本 默认=red',
      supportOptionalConfig: true,
      yes: true,
    });
    expect(readDraft(cwd, 1)?.customPropertyDescriptors?.some((item) => item.key === 'options_color')).toBe(true);
    await expect(
      optionAdd(cwd, { line: '名称=x 键=x', supportOptionalConfig: false, yes: true }),
    ).rejects.toMatchObject({
      message: '当前类型不支持可选配置',
    });
  });

  it('字段校验对齐 Console：稿描述/attr 长度/option 选项/listing 标签', async () => {
    resourceId = 'res_fields';
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'res_fields',
      name: 'n',
      typeCode: 'RT001',
      filePath: 'dist',
      env: 'test',
    });

    // 首版稿不能改描述（规格 05：首版稿失败）
    writeDraft(cwd, 1, { baseUpcastResources: [], authExcludedItems: [] });
    await expect(setDraftDescription(cwd, 'x')).rejects.toThrow(/首版稿不能改描述/);
    writeDraft(cwd, 1, {
      fromVersion: '1.0.0',
      baseUpcastResources: [],
      authExcludedItems: [],
    });
    latestVersion = '1.0.0';
    await setDraftDescription(cwd, '更新稿描述');
    expect(readDraft(cwd, 1)?.description).toBe('更新稿描述');

    // attr：name ≤50、remark ≤50、value ≤140（对照 Console 版本创建页 140；创建向导为 100，取宽者）
    await attrAdd(cwd, { line: `名称=${'长'.repeat(50)} 键=k1`, yes: true });
    await expect(attrAdd(cwd, { line: `名称=${'长'.repeat(51)} 键=k2`, yes: true })).rejects.toMatchObject({
      code: 'ATTR_NAME_LONG',
    });
    await expect(attrAdd(cwd, { line: `名称=a2 键=k3 说明=${'长'.repeat(51)}`, yes: true })).rejects.toMatchObject({
      code: 'ATTR_REMARK_LONG',
    });
    await expect(attrAdd(cwd, { line: `名称=a3 键=k4 值=${'值'.repeat(141)}`, yes: true })).rejects.toMatchObject({
      code: 'ATTR_VALUE_LONG',
    });
    await attrAdd(cwd, { line: `名称=a3 键=k4 值=${'值'.repeat(140)}`, yes: true });
    // 名称与已有条目撞（key 不同）→ 拒；改名撞别人 → 拒
    await expect(attrAdd(cwd, { line: `名称=${'长'.repeat(50)} 键=k5`, yes: true })).rejects.toMatchObject({
      code: 'ATTR_NAME_DUPLICATE',
    });
    await expect(attrSet(cwd, { line: `键=k1 名称=a3`, yes: true })).rejects.toMatchObject({
      code: 'ATTR_NAME_DUPLICATE',
    });

    // option：选项值 ≤140、去重（对照 alert_cutstom_option_value_exist）
    writeDraft(cwd, 1, { ...readDraft(cwd, 1)!, fileSha1: 'abc' });
    await expect(
      optionAdd(cwd, {
        line: `名称=主题 键=theme 方式=下拉 选项=${'a'.repeat(141)}`,
        supportOptionalConfig: true,
        yes: true,
      }),
    ).rejects.toMatchObject({ code: 'OPTION_VALUE_LONG' });
    await expect(
      optionAdd(cwd, {
        line: '名称=语言 键=lang 方式=下拉 选项=中文|中文',
        supportOptionalConfig: true,
        yes: true,
      }),
    ).rejects.toMatchObject({ code: 'OPTION_DUPLICATE_OPTION' });
    await expect(
      optionAdd(cwd, {
        line: '名称=语言 键=lang 方式=下拉 选项=',
        supportOptionalConfig: true,
        yes: true,
      }),
    ).rejects.toMatchObject({ code: 'OPTION_OPTIONS' });
    await expect(
      optionAdd(cwd, {
        line: `名称=${'长'.repeat(51)} 键=copy 方式=文本 默认=dark`,
        supportOptionalConfig: true,
        yes: true,
      }),
    ).rejects.toMatchObject({ code: 'OPTION_NAME_LONG' });
    await expect(
      optionAdd(cwd, {
        line: `名称=文案 键=copy 方式=文本 默认=${'长'.repeat(141)}`,
        supportOptionalConfig: true,
        yes: true,
      }),
    ).rejects.toMatchObject({ code: 'OPTION_VALUE_LONG' });
    // 名称与已有 attr/option 撞 → 拒（对照 Console disabledNames 全局唯一）
    await expect(
      optionAdd(cwd, {
        line: '名称=a3 键=size 方式=文本',
        supportOptionalConfig: true,
        yes: true,
      }),
    ).rejects.toMatchObject({ code: 'OPTION_NAME_DUPLICATE' });
    await optionAdd(cwd, {
      line: '名称=语言 键=lang 方式=下拉 选项=中文|英文',
      supportOptionalConfig: true,
      yes: true,
    });
    await expect(
      optionSet(cwd, { line: `键=options_lang 名称=a3`, yes: true, supportOptionalConfig: true }),
    ).rejects.toMatchObject({ code: 'OPTION_NAME_DUPLICATE' });

    // listing：title ≤100、intro ≤200、tags 20×20 去重禁#
    const listingCwd = mkdtempSync(path.join(tmpdir(), 'freelog-listing-'));
    const listingHome = mkdtempSync(path.join(tmpdir(), 'freelog-listing-home-'));
    await login(listingCwd, listingHome);
    createIdentity(listingCwd, {
      subject: 'resource',
      name: 'm',
      typeCode: 'VIDEO',
      filePath: 'field.mp4',
      resourceId: 'res_field',
      env: 'test',
    });
    const fieldListing: Record<string, unknown> = {
      resourceId: 'res_field',
      userId: 7,
      status: 4,
      resourceName: 'owner/m',
      resourceTitle: '字段',
      intro: '',
      tags: [],
      coverImages: [],
    };
    const ownListingInfo = async () => ({ ret: 0, errCode: 0, data: structuredClone(fieldListing) });
    await expect(
      updateListing({
        cwd: listingCwd,
        homeDir: listingHome,
        title: '标'.repeat(101),
        yes: true,
        apis: { info: ownListingInfo, update: async () => ({ ret: 0, errCode: 0, data: { baseUpcastResources: [] } }) },
      }),
    ).rejects.toMatchObject({ code: 'UPDATE_TITLE_LONG' });
    await expect(
      updateListing({
        cwd: listingCwd,
        homeDir: listingHome,
        intro: '简'.repeat(201),
        yes: true,
        apis: { info: ownListingInfo, update: async () => ({ ret: 0, errCode: 0, data: { baseUpcastResources: [] } }) },
      }),
    ).rejects.toMatchObject({ code: 'UPDATE_INTRO_LONG' });
    await expect(
      updateListing({
        cwd: listingCwd,
        homeDir: listingHome,
        tags: `a,${'标'.repeat(21)}`,
        yes: true,
        apis: { info: ownListingInfo, update: async () => ({ ret: 0, errCode: 0, data: { baseUpcastResources: [] } }) },
      }),
    ).rejects.toMatchObject({ code: 'UPDATE_TAG_LONG' });
    await expect(
      updateListing({
        cwd: listingCwd,
        homeDir: listingHome,
        tags: 'x,y,x',
        yes: true,
        apis: { info: ownListingInfo, update: async () => ({ ret: 0, errCode: 0, data: { baseUpcastResources: [] } }) },
      }),
    ).rejects.toMatchObject({ code: 'UPDATE_TAG_DUPLICATE' });
    await expect(
      updateListing({
        cwd: listingCwd,
        homeDir: listingHome,
        tags: Array.from({ length: 21 }, (_, i) => `t${i}`).join(','),
        yes: true,
        apis: { info: ownListingInfo, update: async () => ({ ret: 0, errCode: 0, data: { baseUpcastResources: [] } }) },
      }),
    ).rejects.toMatchObject({ code: 'UPDATE_TAGS_TOO_MANY' });
    const okPayload = await updateListing({
      cwd: listingCwd,
      homeDir: listingHome,
      tags: ' 标签一, #colour ,t2',
      yes: true,
      apis: {
        info: ownListingInfo,
        update: async (body) => {
          Object.assign(fieldListing, body);
          return { ret: 0, errCode: 0, data: { baseUpcastResources: [] } };
        },
      },
    });
    expect(okPayload.listing.tags).toEqual(['标签一', 'colour', 't2']);
    rmSync(listingCwd, { recursive: true, force: true });
    rmSync(listingHome, { recursive: true, force: true });
  });
});

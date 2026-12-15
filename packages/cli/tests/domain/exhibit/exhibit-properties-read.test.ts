import { describe, expect, it } from 'vitest';
import { readExhibitProperties } from '../../../src/domain/exhibit/properties';
import { applyCliEnv } from '../../../src/domain/env';
import { editFixture, editOk, useExhibitEditWorkspace } from './exhibit-edit-fixture';

describe('展品属性的来源、默认和覆盖只读投影', () => {
  let cwd: string, homeDir: string;
  useExhibitEditWorkspace((workspace) => ({ cwd, homeDir } = workspace));
  const input = () => ({ cwd, homeDir, exhibitId: 'edit-exhibit' });

  it('空串覆盖与无覆盖默认不同，只读显示来源值并单列保留的旧覆盖', async () => {
    const f = editFixture();
    const result = await readExhibitProperties({ ...input(), apis: f.apis });
    expect(result).toMatchObject({
      exhibitId: 'edit-exhibit',
      nodeId: 12,
      subjectType: 1,
      source: { resourceId: 'edit-source', resourceTypeCode: 'RT006', version: '1.0.0' },
      info: {
        presentableTitle: '原展品标题',
        presentableIntro: '原展品简介',
        tags: ['原标签'],
        coverImages: ['https://image.example/old.png'],
      },
      readOnly: { custom: [{ key: 'Author', defaultValue: '来源作者' }] },
      readOnlyOverrides: [{ key: 'Author', name: '旧作者覆盖', value: '历史作者', remark: '保留旧行' }],
      custom: [{ key: 'RetiredFlag', name: '旧来源字段', value: '历史值', remark: '已无描述符' }],
      intent: {
        options: [{ key: 'options_caption', value: '' }],
        custom: [{ key: 'RetiredFlag', name: '旧来源字段', value: '历史值', remark: '已无描述符' }],
      },
    });
    expect(result.options.find((row) => row.key === 'options_caption')).toMatchObject({
      effectiveValue: '',
      valueSource: 'override',
      defaultValue: '来源说明',
      override: { value: '' },
    });
    expect(result.options.find((row) => row.key === 'options_layout')).toMatchObject({
      effectiveValue: 'list',
      valueSource: 'default',
      defaultValue: 'list',
      override: null,
    });
    expect(result.readOnly.system).toContainEqual(
      expect.objectContaining({ key: 'fileSize', defaultValue: 17884, valueDisplay: '17.46kb' }),
    );
    expect(f.apis.presentableDetails).toHaveBeenCalledWith(
      expect.objectContaining({
        presentableId: 'edit-exhibit',
        isLoadCustomPropertyDescriptors: 1,
        isLoadVersionProperty: 1,
      }),
    );
    expect(f.updatePresentable).not.toHaveBeenCalled();
    expect(f.updateRewriteProperty).not.toHaveBeenCalled();
    expect(f.uploadImage).not.toHaveBeenCalled();
  });

  it('自建合集来源明确不适用，不伪造ID或版本', async () => {
    const f = editFixture();
    f.patch({
      subjectType: 5,
      resourceInfo: {},
      version: '',
      resourceSystemPropertyDescriptors: [],
      resourceCustomPropertyDescriptors: [],
      presentableRewriteProperty: [],
    });
    expect(await readExhibitProperties({ ...input(), apis: f.apis })).toMatchObject({
      subjectType: 5,
      source: { resourceId: null, resourceTypeCode: null, version: null },
      readOnly: { system: [], custom: [] },
      options: [],
      custom: [],
      intent: { options: [], custom: [] },
    });
  });

  it.each([
    {
      subject: '图片null元字段',
      resourceInfo: { resourceId: 'edit-source', resourceTypeCode: 'RT006', resourceType: ['图片'] },
      descriptor: {
        insertMode: 2,
        key: 'Title',
        defaultValue: '图片一',
        name: '标题',
        remark: null,
        valueUnit: null,
        valueDisplay: '图片一',
      },
    },
    {
      subject: '主题省略remark',
      resourceInfo: { resourceId: 'edit-source', resourceTypeCode: 'RT001', resourceType: ['主题'] },
      descriptor: {
        insertMode: 2,
        key: 'bundleTool',
        defaultValue: 'vite',
        name: '打包工具',
        valueUnit: '',
        valueDisplay: 'vite',
      },
    },
    {
      subject: '省略两个只读元字段',
      resourceInfo: { resourceId: 'edit-source', resourceTypeCode: 'RT006', resourceType: ['图片'] },
      descriptor: { key: 'fileSize', defaultValue: 0, name: '大小', valueDisplay: '0' },
    },
  ])('来源系统展示元字段$subject保留null/缺项，不补空串', async ({ resourceInfo, descriptor }) => {
    const f = editFixture();
    f.patch({ resourceInfo, resourceSystemPropertyDescriptors: [descriptor] });
    const result = await readExhibitProperties({ ...input(), apis: f.apis });
    expect(result.readOnly.system).toEqual([descriptor]);
    expect(f.updatePresentable).not.toHaveBeenCalled();
    expect(f.updateRewriteProperty).not.toHaveBeenCalled();
  });

  it.each([{ remark: 1 }, { remark: {} }, { valueUnit: 1 }, { valueUnit: {} }])(
    '来源系统展示元字段错误类型%o仍拒绝',
    async (patch) => {
      const f = editFixture();
      f.patch({
        resourceSystemPropertyDescriptors: [
          {
            key: 'Title',
            defaultValue: '图片一',
            name: '标题',
            remark: null,
            valueUnit: null,
            valueDisplay: '图片一',
            ...patch,
          },
        ],
      });
      await expect(readExhibitProperties({ ...input(), apis: f.apis })).rejects.toMatchObject({
        code: 'EXHIBIT_EDIT_RESPONSE_INVALID',
      });
      expect(f.updatePresentable).not.toHaveBeenCalled();
      expect(f.updateRewriteProperty).not.toHaveBeenCalled();
    },
  );

  it.each([
    { ret: 1, errCode: 900, data: {} },
    { ret: 0, errCode: 9, data: {} },
    { ret: '0', errCode: 0, data: {} },
  ])('失败或错误类型信封不信任其data：%o', async (envelope) => {
    const f = editFixture();
    f.apis.presentableDetails = async () => ({ ...envelope, data: f.state() });
    await expect(readExhibitProperties({ ...input(), apis: f.apis })).rejects.toThrow();
  });

  it.each([
    { presentableRewriteProperty: [{ key: 'x', value: 'x', remark: '' }] },
    { presentableRewriteProperty: [{ key: 'x', name: 'x', value: null, remark: '' }] },
    { presentableRewriteProperty: [{ key: 'x', name: 'x', value: '', remark: null }] },
    { resourceCustomPropertyDescriptors: null },
    {
      resourceCustomPropertyDescriptors: [
        { key: 'x', name: 'x', type: 'unknown', defaultValue: '', candidateItems: [], remark: '' },
      ],
    },
    {
      resourceSystemPropertyDescriptors: [
        { key: 'x', name: 'x', defaultValue: null, valueDisplay: '', valueUnit: '', remark: '' },
      ],
    },
  ])('缺失/null/未知来源信息%o拒绝，不猜默认或四字段', async (patch) => {
    const f = editFixture();
    f.patch(patch);
    await expect(readExhibitProperties({ ...input(), apis: f.apis })).rejects.toThrow();
  });

  it('重复覆盖key拒绝，不让find静默选第一条', async () => {
    const f = editFixture();
    f.patch({
      presentableRewriteProperty: [
        { key: 'options_caption', name: '说明', value: 'a', remark: '' },
        { key: 'options_caption', name: '说明', value: 'b', remark: '' },
      ],
    });
    await expect(readExhibitProperties({ ...input(), apis: f.apis })).rejects.toThrow();
  });

  it('最后的归属读取成功但环境改变，不能返回旧账号的结果', async () => {
    const f = editFixture();
    f.apis.nodeDetails = async () => {
      applyCliEnv({ flag: 'dev' });
      return editOk({ nodeId: 12, ownerUserId: 7, status: 1 });
    };
    await expect(readExhibitProperties({ ...input(), apis: f.apis })).rejects.toMatchObject({
      code: 'NODE_CONTEXT_CHANGED',
    });
  });
});

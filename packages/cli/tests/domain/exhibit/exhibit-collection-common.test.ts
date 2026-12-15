import { describe, expect, it, vi } from 'vitest';
import { exhibitTemplates } from '../../../src/domain/exhibit/policy';
import { readExhibitProperties } from '../../../src/domain/exhibit/properties';
import { setExhibitVersion } from '../../../src/domain/exhibit/version';
import { listExhibitCollectionTypes } from '../../../src/domain/exhibit/collection/types';
import { readCollection, readCollectionDetails } from '../../../src/domain/exhibit/collection/access';
import { applyCliEnv } from '../../../src/domain/env';
import { editFixture, editOk, useExhibitEditWorkspace } from './exhibit-edit-fixture';

describe('自建展品合集复用通用展品能力但没有作者来源', () => {
  let cwd: string, homeDir: string;
  useExhibitEditWorkspace((workspace) => ({ cwd, homeDir } = workspace));
  const input = () => ({ cwd, homeDir, exhibitId: 'edit-exhibit', yes: true });

  it('EC02从真实详情字段读取主体5的资料，不改变创建与恢复使用的身份投影', async () => {
    const f = editFixture();
    const metadata = {
      presentableIntro: '节点策展简介',
      tags: ['专栏', '精选'],
      coverImages: ['https://example.com/collection-cover.png'],
    };
    f.patch({
      subjectType: 5,
      resourceInfo: { subjectType: 5, resourceTypeCode: 'RT031', presentableIntro: '不是节点资料' },
      ...metadata,
    });
    const context = { ...input(), apis: f.apis };
    const detail = await readCollectionDetails(context, 'edit-exhibit');
    expect(f.apis.presentableDetails).toHaveBeenCalledTimes(1);
    expect(detail).toMatchObject({
      exhibit: { presentableId: 'edit-exhibit', subjectType: 5 },
      resourceTypeCode: 'RT031',
      ...metadata,
    });
    const identity = await readCollection(context, 'edit-exhibit');
    expect(identity).not.toHaveProperty('coverImages');
    expect(f.updatePresentable).not.toHaveBeenCalled();
  });

  it('EC02分别报告已知为空与未提供的资料，拒绝格式错误并保留主体限制', async () => {
    const f = editFixture();
    f.patch({
      subjectType: 5,
      resourceInfo: { resourceTypeCode: 'RT031' },
      presentableIntro: '',
      tags: [],
      coverImages: undefined,
    });
    const context = { ...input(), apis: f.apis };
    const read = () => readCollectionDetails(context, 'edit-exhibit');
    await expect(read()).resolves.toMatchObject({ presentableIntro: '', tags: [], coverImages: null });
    f.patch({ tags: [5] });
    await expect(read()).rejects.toMatchObject({ code: 'EXHIBIT_COLLECTION_METADATA_INVALID' });
    f.patch({ subjectType: 4, tags: [] });
    await expect(read()).rejects.toMatchObject({ code: 'EXHIBIT_COLLECTION_REQUIRED' });
    expect(f.updatePresentable).not.toHaveBeenCalled();
  });

  it('EC07真实type5形状的类型来自resourceInfo，模板用collection，来源属性仍明确不适用', async () => {
    // 2026-11-15 dev只读type5代表：只有本身类型元数据，没有resourceId；ID/名称均合成。
    const f = editFixture();
    f.patch({
      subjectType: 5,
      resourceInfo: { subjectType: 5, resourceTypeCode: 'RT031', resourceType: ['展品合集类型'] },
      resourceSystemPropertyDescriptors: [],
      resourceCustomPropertyDescriptors: [],
      presentableRewriteProperty: [],
    });
    const templates = vi.fn(async () =>
      editOk([
        {
          _id: 'normal',
          title: '普通模板',
          compileType: 'normal',
          policyText: 'FOR PUBLIC',
          policyReport: '普通',
          policyReportUiTemplate: [],
        },
        {
          _id: 'collection',
          title: '合集模板',
          compileType: 'collection',
          policyText: 'FOR PUBLIC',
          policyReport: '合集',
          policyReportUiTemplate: [],
        },
      ]),
    );
    const result = await exhibitTemplates({ ...input(), apis: { ...f.apis, templates } });
    expect(result.templates.map((template) => template.id)).toEqual(['collection']);
    expect(templates).toHaveBeenCalledExactlyOnceWith({ resourceTypeCodes4Presentable: ['RT031'] });
    expect(await readExhibitProperties({ ...input(), apis: f.apis })).toMatchObject({
      subjectType: 5,
      source: { resourceId: null, resourceTypeCode: null, version: null },
      intent: { options: [], custom: [] },
    });
    expect(f.updatePresentable).not.toHaveBeenCalled();
  });

  it('EC07新增节点合集管理不会放开资源换版或伪造来源', async () => {
    const f = editFixture();
    f.patch({
      subjectType: 5,
      resourceInfo: { subjectType: 5, resourceTypeCode: 'RT031', resourceType: ['展品合集类型'] },
    });
    const setVersion = vi.fn(async () => editOk(true));
    await expect(
      setExhibitVersion({ ...input(), version: '2.0.0', apis: { ...f.apis, setVersion } }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_VERSION_UNSUPPORTED' });
    expect(setVersion).not.toHaveBeenCalled();
  });

  it('EC01公开类型发现固定主体5路径，并在等待期间环境变化后拒绝旧结果', async () => {
    const tree = [
      {
        code: 'RT003',
        name: '阅读',
        subjectType: [1],
        status: 1,
        children: [{ code: 'RT003012', name: '专栏', status: 1, subjectType: [4, 5], children: [] }],
      },
    ];
    const resourceTypes = vi.fn(async () => editOk(tree));
    expect(await listExhibitCollectionTypes({ cwd, homeDir, apis: { resourceTypes } })).toEqual({
      data: [
        {
          code: 'RT003',
          name: '阅读',
          path: ['阅读'],
          children: [{ code: 'RT003012', name: '专栏', path: ['阅读', '专栏'], children: [] }],
        },
      ],
    });
    expect(resourceTypes).toHaveBeenCalledExactlyOnceWith({ category: 1, status: 1, subjectType: 5 });
    resourceTypes.mockImplementationOnce(async () => {
      applyCliEnv({ flag: 'dev' });
      return editOk(tree);
    });
    await expect(listExhibitCollectionTypes({ cwd, homeDir, apis: { resourceTypes } })).rejects.toMatchObject({
      code: 'NODE_CONTEXT_CHANGED',
    });
  });
});

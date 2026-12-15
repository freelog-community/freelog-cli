import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { updateExhibitInfo } from '../../../src/domain/exhibit/info';
import { headlessPrompts } from '../../../src/core/headlessInteraction';
import { applyCliEnv } from '../../../src/domain/env';
import { listRemoteOperations } from '../../../src/local/remoteOperations';
import { editFixture, editOk, useExhibitEditWorkspace } from './exhibit-edit-fixture';

describe('展品基础资料的明确字段写入', () => {
  let cwd: string, homeDir: string;
  useExhibitEditWorkspace((workspace) => ({ cwd, homeDir } = workspace));
  const input = () => ({ cwd, homeDir, exhibitId: 'edit-exhibit', yes: true });
  const scope = () => ({ env: 'test' as const, userId: 7, homeDir });

  it.each([1, 4, 5] as const)('主体%s只提交明确字段，保留来源、版本、配置、策略和上下架', async (subjectType) => {
    const f = editFixture();
    if (subjectType !== 1)
      f.patch({
        subjectType,
        resourceInfo:
          subjectType === 5
            ? {}
            : {
                resourceId: 'edit-source',
                resourceTypeCode: 'RT006',
                resourceType: ['合集'],
              },
      });
    const before = f.state();
    expect(
      await updateExhibitInfo({ ...input(), apis: f.apis, title: ' 新标题 ', intro: '', tags: ['#新标签', ' 空白 '] }),
    ).toMatchObject({ exhibitId: 'edit-exhibit', changed: true });
    expect(f.updatePresentable).toHaveBeenCalledExactlyOnceWith({
      presentableId: 'edit-exhibit',
      presentableTitle: ' 新标题 ',
      presentableIntro: '',
      tags: ['新标签', ' 空白 '],
    });
    expect(f.state()).toEqual({
      ...before,
      presentableTitle: ' 新标题 ',
      presentableIntro: '',
      tags: ['新标签', ' 空白 '],
    });
    expect(f.updateRewriteProperty).not.toHaveBeenCalled();
    expect(f.uploadImage).not.toHaveBeenCalled();
    expect(listRemoteOperations(scope())).toEqual([]);
  });

  it('同值不发PUT、不上传，明确清标签只发tags空数组', async () => {
    const f = editFixture();
    expect(
      await updateExhibitInfo({ ...input(), apis: f.apis, title: '原展品标题', intro: '原展品简介' }),
    ).toMatchObject({ changed: false });
    expect(f.updatePresentable).not.toHaveBeenCalled();
    await updateExhibitInfo({ ...input(), apis: f.apis, clearTags: true });
    expect(f.updatePresentable).toHaveBeenCalledExactlyOnceWith({ presentableId: 'edit-exhibit', tags: [] });
  });

  it.each([
    {},
    { title: '' },
    { title: 'x'.repeat(101) },
    { intro: 'x'.repeat(201) },
    { tags: ['#'] },
    { tags: ['a', '#a'] },
    { tags: ['x'.repeat(21)] },
    { tags: Array.from({ length: 21 }, (_, index) => `tag${index}`) },
    { tags: ['a'], clearTags: true },
  ])('空更新或非法字段%o在任何写入前拒绝', async (changes) => {
    const f = editFixture();
    await expect(updateExhibitInfo({ ...input(), apis: f.apis, ...changes })).rejects.toThrow();
    expect(f.updatePresentable).not.toHaveBeenCalled();
    expect(f.uploadImage).not.toHaveBeenCalled();
    expect(listRemoteOperations(scope())).toEqual([]);
  });

  it('标题100、简介200、20个20字符标签均可精确保存', async () => {
    const f = editFixture();
    const tags = Array.from({ length: 20 }, (_, index) => `${index}`.padEnd(20, 'x'));
    await updateExhibitInfo({ ...input(), apis: f.apis, title: 'x'.repeat(100), intro: 'x'.repeat(200), tags });
    expect(f.updatePresentable).toHaveBeenCalledExactlyOnceWith({
      presentableId: 'edit-exhibit',
      presentableTitle: 'x'.repeat(100),
      presentableIntro: 'x'.repeat(200),
      tags,
    });
  });

  it('主题资料入口拒绝，缺真实类型也不默认普通资源', async () => {
    for (const resourceInfo of [
      { resourceId: 'edit-source', resourceTypeCode: 'RT001', resourceType: ['主题'] },
      { resourceId: 'edit-source', resourceTypeCode: 'RT001' },
    ]) {
      const f = editFixture();
      f.patch({ resourceInfo });
      await expect(updateExhibitInfo({ ...input(), apis: f.apis, title: '新标题' })).rejects.toThrow();
      expect(f.updatePresentable).not.toHaveBeenCalled();
    }
  });

  it.each([
    { presentableId: 'other' },
    { presentableIntro: null },
    { tags: null },
    { coverImages: undefined },
    { presentableRewriteProperty: null },
    { resourceCustomPropertyDescriptors: undefined },
  ])('不可信完整详情%o不会覆盖线上数据', async (patch) => {
    const f = editFixture();
    f.patch(patch);
    await expect(updateExhibitInfo({ ...input(), apis: f.apis, title: '新标题' })).rejects.toThrow();
    expect(f.updatePresentable).not.toHaveBeenCalled();
  });

  it.each([{ ownerUserId: 8 }, { status: 4 }, { status: -1 }])('非本人或冻结/删除节点%o不能改资料', async (patch) => {
    const f = editFixture();
    f.patchNode(patch);
    await expect(updateExhibitInfo({ ...input(), apis: f.apis, title: '新标题' })).rejects.toThrow();
    expect(f.updatePresentable).not.toHaveBeenCalled();
  });

  it.each([
    { version: '2.0.0' },
    { presentableIntro: '同时修改' },
    { presentableRewriteProperty: [] },
    { resourceCustomPropertyDescriptors: [] },
  ])('确认期间未改字段%o变化也阻止PUT', async (patch) => {
    const f = editFixture();
    const prompts = {
      ...headlessPrompts,
      confirmWrite: vi.fn(async () => {
        f.patch(patch);
        return '';
      }),
    };
    await expect(updateExhibitInfo({ ...input(), apis: f.apis, prompts, title: '新标题' })).rejects.toMatchObject({
      code: 'EXHIBIT_CHANGED',
    });
    expect(f.updatePresentable).not.toHaveBeenCalled();
    expect(listRemoteOperations(scope())).toEqual([]);
  });

  it('取消和坏图片在上传及展品PUT前停止', async () => {
    const f = editFixture();
    const cover = path.join(cwd, 'cover.png');
    writeFileSync(cover, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]));
    const prompts = {
      ...headlessPrompts,
      confirmWrite: vi.fn(async () => {
        throw new Error('cancel');
      }),
    };
    await expect(updateExhibitInfo({ ...input(), apis: f.apis, prompts, cover })).rejects.toThrow('cancel');
    writeFileSync(cover, 'invalid');
    await expect(updateExhibitInfo({ ...input(), apis: f.apis, cover })).rejects.toThrow();
    expect(f.uploadImage).not.toHaveBeenCalled();
    expect(f.updatePresentable).not.toHaveBeenCalled();
    expect(listRemoteOperations(scope())).toEqual([]);
  });

  it('确认前固定封面字节，确认后上传同一快照，不裁剪或清其它字段', async () => {
    const f = editFixture();
    const cover = path.join(homeDir, 'explicit-outside-project.png');
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
    writeFileSync(cover, bytes);
    const prompts = {
      ...headlessPrompts,
      confirmWrite: vi.fn(async () => {
        writeFileSync(cover, 'changed-local-file');
        return '';
      }),
    };
    await updateExhibitInfo({ ...input(), apis: f.apis, prompts, cover });
    expect(f.uploadImage).toHaveBeenCalledExactlyOnceWith({ file: bytes });
    expect(f.updatePresentable).toHaveBeenCalledExactlyOnceWith({
      presentableId: 'edit-exhibit',
      coverImages: ['https://image.example/new.png'],
    });
  });

  it('封面上传后快照变化，不发资料PUT、不建伪日志且说明素材阶段', async () => {
    const f = editFixture();
    const cover = path.join(cwd, 'cover.png');
    writeFileSync(cover, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]));
    f.uploadImage.mockImplementation(async () => {
      f.patch({ presentableIntro: '网页新简介' });
      return editOk({ url: 'https://image.example/new.png' });
    });
    await expect(updateExhibitInfo({ ...input(), apis: f.apis, cover })).rejects.toMatchObject({
      code: 'EXHIBIT_CHANGED',
      message: expect.stringContaining('exhibitUpdateSent=false'),
    });
    expect(f.updatePresentable).not.toHaveBeenCalled();
    expect(listRemoteOperations(scope())).toEqual([]);
  });

  it('最后一个归属请求失败且环境切换时仍以主体变化拒绝', async () => {
    const f = editFixture();
    f.apis.nodeDetails = async () => {
      applyCliEnv({ flag: 'dev' });
      throw new Error('synthetic-private');
    };
    await expect(updateExhibitInfo({ ...input(), apis: f.apis, title: '新标题' })).rejects.toMatchObject({
      code: 'NODE_CONTEXT_CHANGED',
    });
    expect(f.updatePresentable).not.toHaveBeenCalled();
  });

  it('上传期间主体变化仍明确展品PUT未发送，不留下伪sending', async () => {
    const f = editFixture();
    const cover = path.join(cwd, 'cover.png');
    writeFileSync(cover, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]));
    f.uploadImage.mockImplementation(async () => {
      applyCliEnv({ flag: 'dev' });
      return editOk({ url: 'https://image.example/new.png' });
    });
    await expect(updateExhibitInfo({ ...input(), apis: f.apis, cover })).rejects.toMatchObject({
      code: 'NODE_CONTEXT_CHANGED',
      message: expect.stringContaining('exhibitUpdateSent=false'),
    });
    expect(f.updatePresentable).not.toHaveBeenCalled();
    expect(listRemoteOperations(scope())).toEqual([]);
  });
});

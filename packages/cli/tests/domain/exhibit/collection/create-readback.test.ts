import { describe, expect, it, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { createExhibitCollection } from '../../../../src/domain/exhibit/collection/create';
import { recoverExhibit } from '../../../../src/domain/exhibit/manage';
import { listRemoteOperations } from '../../../../src/local/remoteOperations';
import * as remoteOperations from '../../../../src/local/remoteOperations';
import { headlessPrompts } from '../../../../src/core/headlessInteraction';
import { applyCliEnv } from '../../../../src/domain/env';
import { editFixture, editOk, useExhibitEditWorkspace } from '../exhibit-edit-fixture';

describe('创建身份不与可选查询元数据耦合', () => {
  let cwd: string, homeDir: string;
  useExhibitEditWorkspace((workspace) => ({ cwd, homeDir } = workspace));
  function fixture() {
    const f = editFixture();
    let created = false;
    const response: Record<string, unknown> = {
      ...f.state(),
      presentableName: 'featured',
      presentableTitle: '精选',
      subjectType: 5,
      resourceInfo: { subjectType: 5, resourceTypeCode: 'RT031', resourceType: ['展品合集类型'] },
    };
    const createCollection = vi.fn(async () => {
      created = true;
      return editOk({ presentableId: 'edit-exhibit' });
    });
    const apis = {
      ...f.apis,
      createCollection,
      updatePresentable: vi.fn(async (body: Record<string, unknown>): Promise<unknown> => {
        Object.assign(response, body);
        return editOk(true);
      }),
      resourceTypes: vi.fn(async () =>
        editOk([{ code: 'RT031', name: '展品合集类型', status: 1, subjectType: [5], children: [] }]),
      ),
      getTypeInfo: vi.fn(async () => editOk({ code: 'RT031', status: 1, isTerminate: true, subjectType: [5] })),
      // 2026-11-15 dev同一type5对象：按名称不含此字段，按ID＋isLoadAuthContract含[]。
      presentableDetails: vi.fn(async (params: Record<string, unknown>) => {
        if (!created) return editOk(null);
        const { resolveResourceContracts: _ignored, ...base } = response;
        return editOk({ ...base, ...(params.isLoadAuthContract === 1 ? { resolveResourceContracts: [] } : {}) });
      }),
    };
    return { apis, createCollection, uploadImage: f.uploadImage };
  }

  const createArgs = { node: 12, title: '精选', name: 'featured', type: 'RT031' };
  const cover = Buffer.from('89504e470d0a1a0a1122', 'hex');

  it('FLCLI-72 一次确认后以固定封面快照创建并持久化三项资料', async () => {
    const f = fixture();
    const imagePath = path.join(cwd, 'cover.png');
    writeFileSync(imagePath, cover);
    const confirmWrite = vi.fn(async (preview: string) => {
      expect(f.createCollection).not.toHaveBeenCalled();
      expect(f.uploadImage).not.toHaveBeenCalled();
      expect(preview).toContain('精选简介');
      expect(preview).toContain('最新');
      expect(preview).toContain('cover.png');
      writeFileSync(imagePath, Buffer.from('改动后的文件'));
      return preview;
    });
    const result = await createExhibitCollection({
      cwd,
      homeDir,
      ...createArgs,
      cover: 'cover.png',
      intro: '精选简介',
      tags: ['#最新', '推荐'],
      apis: f.apis,
      prompts: { ...headlessPrompts, confirmWrite },
    });
    expect(confirmWrite).toHaveBeenCalledOnce();
    expect(f.createCollection).toHaveBeenCalledExactlyOnceWith({
      nodeId: 12,
      presentableName: 'featured',
      presentableTitle: '精选',
      resourceTypeCode: 'RT031',
    });
    expect(f.uploadImage).toHaveBeenCalledExactlyOnceWith({ file: cover });
    expect(f.apis.updatePresentable).toHaveBeenCalledExactlyOnceWith({
      presentableId: 'edit-exhibit',
      presentableIntro: '精选简介',
      tags: ['最新', '推荐'],
      coverImages: ['https://image.example/new.png'],
    });
    expect(f.createCollection.mock.invocationCallOrder[0]).toBeLessThan(f.uploadImage.mock.invocationCallOrder[0]);
    expect(result).toMatchObject({
      exhibit: { presentableId: 'edit-exhibit' },
      details: {
        status: 'saved',
        presentableIntro: '精选简介',
        tags: ['最新', '推荐'],
        coverImages: ['https://image.example/new.png'],
      },
    });
    expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
  });

  it.each([
    [{ cover: 'missing.png' }, 'EXHIBIT_COVER_INVALID'],
    [{ intro: '字'.repeat(201) }, 'EXHIBIT_INTRO_INVALID'],
    [{ tags: ['最新', '#最新'] }, 'EXHIBIT_TAGS_INVALID'],
  ])('不合法资料 %j 在创建及上传前拒绝', async (fields, code) => {
    const f = fixture();
    await expect(
      createExhibitCollection({ cwd, homeDir, ...createArgs, ...fields, apis: f.apis, yes: true }),
    ).rejects.toMatchObject({ code });
    expect(f.createCollection).not.toHaveBeenCalled();
    expect(f.uploadImage).not.toHaveBeenCalled();
    expect(f.apis.updatePresentable).not.toHaveBeenCalled();
    expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
  });

  it.each([
    { fields: { cover: 'cover.png' }, patch: { coverImages: ['https://image.example/new.png'] } },
    { fields: { intro: '仅改简介' }, patch: { presentableIntro: '仅改简介' } },
    { fields: { tags: ['推荐'] }, patch: { tags: ['推荐'] } },
  ])('单独指定资料 $fields 时只提交相应字段', async ({ fields, patch }) => {
    const f = fixture();
    writeFileSync(path.join(cwd, 'cover.png'), cover);
    const result = await createExhibitCollection({ cwd, homeDir, ...createArgs, ...fields, apis: f.apis, yes: true });
    expect(result).toMatchObject({
      exhibit: { presentableId: 'edit-exhibit' },
      details: { status: 'saved', ...patch },
    });
    expect(f.apis.updatePresentable).toHaveBeenCalledExactlyOnceWith({ presentableId: 'edit-exhibit', ...patch });
    expect(f.uploadImage).toHaveBeenCalledTimes(fields.cover ? 1 : 0);
  });

  it('资料保存被平台明确拒绝时仍返回原ID、拒绝类别和待核验记录', async () => {
    const f = fixture();
    f.apis.updatePresentable.mockResolvedValueOnce({ ret: 0, errCode: 2, msg: '展品资料不允许修改', data: null });
    const result = await createExhibitCollection({
      cwd,
      homeDir,
      ...createArgs,
      tags: ['推荐'],
      apis: f.apis,
      yes: true,
    });
    const records = listRemoteOperations({ env: 'test', userId: 7, homeDir });
    expect(records.map(({ operation }) => [operation.kind, operation.targetId, operation.state])).toEqual([
      ['exhibit-edit', 'edit-exhibit', 'rejected'],
    ]);
    expect(result).toMatchObject({
      exhibit: { presentableId: 'edit-exhibit' },
      details: {
        status: 'failed',
        code: 'EXHIBIT_WRITE_REJECTED',
        category: 'rejected',
        outcome: 'error',
        message: expect.stringContaining('展品资料不允许修改'),
      },
    });
    expect(result).toMatchObject({ details: { message: expect.stringContaining(records[0]!.operation.operationId) } });
    expect(f.createCollection).toHaveBeenCalledOnce();
    expect(f.apis.updatePresentable).toHaveBeenCalledOnce();
  });

  it('创建已确认但资料写入失去回执，保留已创建 ID 和独立的资料未决记录', async () => {
    const f = fixture();
    f.apis.updatePresentable.mockImplementationOnce(async () => {
      throw new Error('uncaught transport headers');
    });
    const result = await createExhibitCollection({
      cwd,
      homeDir,
      ...createArgs,
      intro: '仅改简介',
      apis: f.apis,
      yes: true,
    });
    const records = listRemoteOperations({ env: 'test', userId: 7, homeDir });
    expect(records.map(({ operation }) => [operation.kind, operation.targetId, operation.editAction])).toEqual([
      ['exhibit-edit', 'edit-exhibit', 'info'],
    ]);
    expect(result).toMatchObject({
      exhibit: { presentableId: 'edit-exhibit' },
      details: {
        status: 'failed',
        code: 'EXHIBIT_WRITE_UNKNOWN',
        category: 'result_unknown',
        outcome: 'unknown',
        message: expect.stringContaining(records[0]!.operation.operationId),
      },
    });
    expect(JSON.stringify(result)).not.toContain('uncaught transport headers');
    expect(f.createCollection).toHaveBeenCalledOnce();
    expect(f.apis.updatePresentable).toHaveBeenCalledOnce();
  });

  it('已创建后在资料预检中切换环境时保留ID且零上传和PUT', async () => {
    const f = fixture();
    writeFileSync(path.join(cwd, 'cover.png'), cover);
    const read = f.apis.presentableDetails.getMockImplementation()!;
    f.apis.presentableDetails.mockImplementation(async (params) => {
      const result = await read(params);
      if (params.isLoadCustomPropertyDescriptors === 1) applyCliEnv({ flag: 'dev' });
      return result;
    });
    const result = await createExhibitCollection({
      cwd,
      homeDir,
      ...createArgs,
      cover: 'cover.png',
      apis: f.apis,
      yes: true,
    });
    expect(result).toMatchObject({ exhibit: { presentableId: 'edit-exhibit' }, details: { status: 'failed' } });
    expect(f.createCollection).toHaveBeenCalledOnce();
    expect(f.uploadImage).not.toHaveBeenCalled();
    expect(f.apis.updatePresentable).not.toHaveBeenCalled();
    expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
  });

  it('创建日志关闭后立刻切换环境，仍返回已确认的展品 ID', async () => {
    const f = fixture();
    writeFileSync(path.join(cwd, 'cover.png'), cover);
    const close = remoteOperations.closeRemoteOperation;
    const switchAfterClose = vi
      .spyOn(remoteOperations, 'closeRemoteOperation')
      .mockImplementationOnce((scope, record) => {
        close(scope, record);
        applyCliEnv({ flag: 'dev' });
      });
    try {
      const result = await createExhibitCollection({
        cwd,
        homeDir,
        ...createArgs,
        cover: 'cover.png',
        apis: f.apis,
        yes: true,
      });
      expect(result).toMatchObject({
        exhibit: { presentableId: 'edit-exhibit' },
        details: { status: 'failed', code: 'NODE_CONTEXT_CHANGED' },
      });
      expect(f.createCollection).toHaveBeenCalledOnce();
      expect(f.uploadImage).not.toHaveBeenCalled();
      expect(f.apis.updatePresentable).not.toHaveBeenCalled();
      expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
    } finally {
      switchAfterClose.mockRestore();
    }
  });

  it('EC01两条GET身份一致、可选合同元数据不同仍可精确确认创建', async () => {
    const f = fixture();
    const result = await createExhibitCollection({
      cwd,
      homeDir,
      yes: true,
      node: 12,
      title: '精选',
      name: 'featured',
      type: 'RT031',
      apis: f.apis,
    });
    expect(result).toMatchObject({ exhibit: { presentableId: 'edit-exhibit', subjectType: 5, nodeId: 12 } });
    expect(result).not.toHaveProperty('details');
    expect(f.apis.updatePresentable).not.toHaveBeenCalled();
    expect(f.createCollection).toHaveBeenCalledTimes(1);
    expect(listRemoteOperations({ env: 'test', userId: 7, homeDir })).toEqual([]);
  });

  it('EC08丢ACK后的原创建可只读恢复，元数据差异不诱导再POST', async () => {
    const f = fixture();
    writeFileSync(path.join(cwd, 'cover.png'), cover);
    const send = f.apis.createCollection;
    f.apis.createCollection = vi.fn(async () => {
      await send();
      throw new Error('lost response');
    });
    await expect(
      createExhibitCollection({
        cwd,
        homeDir,
        yes: true,
        node: 12,
        title: '精选',
        name: 'featured',
        type: 'RT031',
        cover: 'cover.png',
        apis: f.apis,
      }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_COLLECTION_CREATE_UNKNOWN' });
    expect(f.uploadImage).not.toHaveBeenCalled();
    expect(f.apis.updatePresentable).not.toHaveBeenCalled();
    const [record] = listRemoteOperations({ env: 'test', userId: 7, homeDir });
    expect(
      await recoverExhibit({ cwd, homeDir, apis: f.apis, operationId: record.operation.operationId }),
    ).toMatchObject({ confirmed: true, closed: false });
    expect(
      await recoverExhibit({
        cwd,
        homeDir,
        apis: f.apis,
        operationId: record.operation.operationId,
        apply: true,
        yes: true,
      }),
    ).toMatchObject({ confirmed: true, closed: true });
    expect(f.apis.createCollection).toHaveBeenCalledTimes(1);
  });
});

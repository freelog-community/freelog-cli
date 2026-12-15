import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { digest } from '../../../src/domain/exhibit/access';
import { recoverExhibit } from '../../../src/domain/exhibit/manage';
import { createRemoteOperation, listRemoteOperations } from '../../../src/local/remoteOperations';
import { updateExhibitInfo } from '../../../src/domain/exhibit/info';
import { setExhibitProperties } from '../../../src/domain/exhibit/properties';
import { applyCliEnv } from '../../../src/domain/env';
import { editFixture, useExhibitEditWorkspace } from './exhibit-edit-fixture';

describe('展品资料与配置的已有日志恢复入口', () => {
  let cwd: string, homeDir: string;
  useExhibitEditWorkspace((workspace) => ({ cwd, homeDir } = workspace));

  it.each(['info', 'rewrite'] as const)('prepared %s属于已支持动作，只读确认后显式收尾，不重发', async (action) => {
    const f = editFixture();
    const scope = { env: 'test' as const, userId: 7, homeDir };
    const record = createRemoteOperation(scope, {
      kind: 'exhibit-edit',
      targetType: 2,
      targetId: 'edit-exhibit',
      sourceId: '12',
      editAction: action,
      policyIds: [],
      previousIds: [],
      requestSha256: digest('request'),
      previousStateSha256: digest('old'),
      desiredStateSha256: digest('new'),
    });
    const input = { cwd, homeDir, apis: f.apis, operationId: record.operation.operationId, yes: true };
    expect(await recoverExhibit(input)).toMatchObject({ confirmed: true, closed: false, exhibitId: 'edit-exhibit' });
    expect(listRemoteOperations(scope)).toHaveLength(1);
    expect(await recoverExhibit({ ...input, apply: true })).toMatchObject({ confirmed: true, closed: true });
    expect(listRemoteOperations(scope)).toEqual([]);
    expect(f.updatePresentable).not.toHaveBeenCalled();
    expect(f.updateRewriteProperty).not.toHaveBeenCalled();
    expect(f.uploadImage).not.toHaveBeenCalled();
  });

  it.each(['info', 'rewrite'] as const)('%s超时保留sending，迟到成功只读确认并显式收尾，绝不重发', async (action) => {
    const f = editFixture();
    const scope = { env: 'test' as const, userId: 7, homeDir };
    const input = { cwd, homeDir, apis: f.apis, exhibitId: 'edit-exhibit', yes: true };
    const send = action === 'info' ? f.updatePresentable : f.updateRewriteProperty;
    send.mockImplementation(async () => {
      throw new Error('synthetic-private-timeout');
    });
    const file = path.join(cwd, 'intent.json');
    writeFileSync(file, JSON.stringify({ options: [], custom: [] }));
    const write = () =>
      action === 'info' ? updateExhibitInfo({ ...input, title: '延迟标题' }) : setExhibitProperties({ ...input, file });
    await expect(write()).rejects.toMatchObject({ code: 'EXHIBIT_WRITE_UNKNOWN' });
    const [record] = listRemoteOperations(scope);
    expect(record!.operation).toMatchObject({ kind: 'exhibit-edit', editAction: action, state: 'sending' });
    expect(await recoverExhibit({ ...input, operationId: record!.operation.operationId, apply: true })).toMatchObject({
      confirmed: false,
      closed: false,
    });
    if (action === 'info') f.patch({ presentableTitle: '延迟标题' });
    else
      f.patch({
        presentableRewriteProperty: [{ key: 'Author', name: '旧作者覆盖', value: '历史作者', remark: '保留旧行' }],
      });
    expect(await recoverExhibit({ ...input, operationId: record!.operation.operationId })).toMatchObject({
      confirmed: true,
      closed: false,
    });
    expect(listRemoteOperations(scope)).toHaveLength(1);
    expect(await recoverExhibit({ ...input, operationId: record!.operation.operationId, apply: true })).toMatchObject({
      confirmed: true,
      closed: true,
    });
    expect(send).toHaveBeenCalledOnce();
    expect(listRemoteOperations(scope)).toEqual([]);
  });

  it.each(['info', 'rewrite'] as const)('%s明确拒绝只在完整原状态未变时关闭；原资料变化仍保留', async (action) => {
    const f = editFixture();
    const scope = { env: 'test' as const, userId: 7, homeDir };
    const input = { cwd, homeDir, apis: f.apis, exhibitId: 'edit-exhibit', yes: true };
    const send = action === 'info' ? f.updatePresentable : f.updateRewriteProperty;
    send.mockResolvedValue({ ret: 1, errCode: 94001, data: null, msg: 'synthetic-private-platform' });
    const file = path.join(cwd, 'intent.json');
    writeFileSync(file, JSON.stringify({ options: [], custom: [] }));
    await expect(
      action === 'info' ? updateExhibitInfo({ ...input, title: '拒绝标题' }) : setExhibitProperties({ ...input, file }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_WRITE_REJECTED' });
    const [record] = listRemoteOperations(scope);
    expect(record!.operation.state).toBe('rejected');
    f.patch({ presentableIntro: '网页后来修改' });
    expect(await recoverExhibit({ ...input, operationId: record!.operation.operationId, apply: true })).toMatchObject({
      confirmed: false,
      closed: false,
    });
    f.patch({ presentableIntro: '原展品简介' });
    expect(await recoverExhibit({ ...input, operationId: record!.operation.operationId, apply: true })).toMatchObject({
      confirmed: true,
      closed: true,
    });
    expect(send).toHaveBeenCalledOnce();
  });

  it('平台返回成功但未改字段被同时改变，保留sending而不谎称成功或回滚', async () => {
    const f = editFixture();
    const input = { cwd, homeDir, apis: f.apis, exhibitId: 'edit-exhibit', yes: true };
    f.updatePresentable.mockImplementation(async () => {
      f.patch({ presentableTitle: '本次标题', tags: ['其它改动'] });
      return { ret: 0, errCode: 0, data: true };
    });
    await expect(updateExhibitInfo({ ...input, title: '本次标题' })).rejects.toMatchObject({
      code: 'EXHIBIT_WRITE_UNKNOWN',
    });
    const [record] = listRemoteOperations({ env: 'test', userId: 7, homeDir });
    expect(record!.operation.state).toBe('sending');
    expect(await recoverExhibit({ ...input, operationId: record!.operation.operationId, apply: true })).toMatchObject({
      confirmed: false,
      closed: false,
    });
    expect(f.updatePresentable).toHaveBeenCalledOnce();
  });

  it.each(['info', 'rewrite'] as const)(
    '%s已发送后环境漂移保留UNKNOWN操作ID，不被公开入口finally覆盖',
    async (action) => {
      const f = editFixture();
      const input = { cwd, homeDir, apis: f.apis, exhibitId: 'edit-exhibit', yes: true };
      const send = action === 'info' ? f.updatePresentable : f.updateRewriteProperty;
      send.mockImplementation(async () => {
        applyCliEnv({ flag: 'dev' });
        return { ret: 0, errCode: 0, data: true };
      });
      const file = path.join(cwd, 'intent.json');
      writeFileSync(file, JSON.stringify({ options: [], custom: [] }));
      const failure = await (
        action === 'info'
          ? updateExhibitInfo({ ...input, title: '本次标题' })
          : setExhibitProperties({ ...input, file })
      ).catch((error: unknown) => error);
      const [record] = listRemoteOperations({ env: 'test', userId: 7, homeDir });
      expect(record!.operation.state).toBe('sending');
      expect(failure).toMatchObject({
        code: 'EXHIBIT_WRITE_UNKNOWN',
        message: expect.stringContaining(record!.operation.operationId),
      });
      expect(send).toHaveBeenCalledOnce();
    },
  );
});

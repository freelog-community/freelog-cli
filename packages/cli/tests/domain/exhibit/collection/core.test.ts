import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { editFixture, editOk, useExhibitEditWorkspace } from '../exhibit-edit-fixture';
import { headlessPrompts } from '../../../../src/core/headlessInteraction';
import { createExhibitCollection } from '../../../../src/domain/exhibit/collection/create';
import {
  readCollection,
  listExhibitCollections,
  type CollectionInput,
} from '../../../../src/domain/exhibit/collection/access';
import { resolveExhibitCollectionType } from '../../../../src/domain/exhibit/collection/types';
import { collectionMutation } from '../../../../src/domain/exhibit/collection/mutation';
import { recoverExhibit } from '../../../../src/domain/exhibit/manage';
import { digest } from '../../../../src/domain/exhibit/access';
import {
  listRemoteOperations,
  markRemoteOperationSending,
  createRemoteOperation,
} from '../../../../src/local/remoteOperations';
import { assertNoNodePending } from '../../../../src/domain/node/pending';
import { loginAccount } from '../../../../src/domain/account/login';
import { logoutAccount } from '../../../../src/domain/account/logout';

let cwd: string, homeDir: string;
useExhibitEditWorkspace((workspace) => ({ cwd, homeDir } = workspace));
const scope = () => ({ env: 'test' as const, userId: 7, homeDir });

/** resourceInfo及version形状来自2026-11-15 dev type5读回；身份、标题和选项为隔离合成值。 */
function fixture(existing = true) {
  const edit = editFixture();
  edit.patch({
    subjectType: 5,
    presentableId: 'node-collection',
    presentableName: 'node_collection',
    presentableTitle: '节点合集',
    resourceInfo: { resourceTypeCode: 'RT031', resourceType: ['展品合集类型'], subjectType: 5 },
    resourceSystemPropertyDescriptors: [],
    resourceCustomPropertyDescriptors: [],
    presentableRewriteProperty: [],
    versionProperty: { selfNote: '保留自有字段' },
  });
  let found = existing;
  const presentableDetails = vi.fn(async () => editOk(found ? edit.state() : null));
  const createCollection = vi.fn(async () => {
    found = true;
    return editOk({ presentableId: 'node-collection' });
  });
  const input: CollectionInput = {
    cwd,
    homeDir,
    yes: true,
    apis: {
      ...edit.apis,
      presentableDetails,
      createCollection,
      resourceTypes: vi.fn(async () =>
        editOk([
          {
            code: 'ROOT',
            name: '父级',
            subjectType: [1],
            children: [{ code: 'RT031', name: '展品合集类型', subjectType: [5], status: 1 }],
          },
        ]),
      ),
      getTypeInfo: vi.fn(async () =>
        editOk({ code: 'RT031', name: '展品合集类型', isTerminate: true, status: 1, subjectType: [5] }),
      ),
    },
  };
  return {
    edit,
    input,
    createCollection,
    presentableDetails,
    found: (value: boolean) => {
      found = value;
    },
  };
}

const { AxiosError } = createRequire(new URL('../../../../../tools-lib/package.json', import.meta.url))('axios');

describe('节点自建展品合集读取与创建', () => {
  it('请求版本属性，按真实resourceInfo取类型并将缺省展示方向解释为ascending', async () => {
    const f = fixture();
    await expect(readCollection(f.input, 'node-collection')).resolves.toMatchObject({
      resourceTypeCode: 'RT031',
      sortDirection: 'ascending',
      exhibit: { subjectType: 5, nodeId: 12 },
    });
    expect(f.presentableDetails).toHaveBeenCalledWith(
      expect.objectContaining({ presentableId: 'node-collection', isLoadVersionProperty: 1 }),
    );
  });

  it.each([1, 4])('拒绝把主体%s当作节点自建合集', async (subjectType) => {
    const f = fixture();
    f.edit.patch({ subjectType });
    await expect(readCollection(f.input, 'node-collection')).rejects.toMatchObject({
      code: 'EXHIBIT_COLLECTION_REQUIRED',
    });
  });

  it('合集列表在请求端限定主体5并保留50条分页元数据', async () => {
    const f = fixture();
    const presentableList = vi.fn(async () => editOk({ dataList: [f.edit.state()], totalItem: 1 }));
    const result = await listExhibitCollections({ ...f.input, node: 12, apis: { ...f.input.apis, presentableList } });
    expect(result).toMatchObject({ total: 1, hasNext: false, pageSize: 50 });
    expect(presentableList).toHaveBeenCalledWith(
      expect.objectContaining({ nodeId: 12, subjectType: 5, skip: 0, limit: 50 }),
    );
  });

  it('父级可仅支持1，最终详情与叶子必须支持5', async () => {
    const f = fixture();
    await expect(resolveExhibitCollectionType(f.input, 'RT031')).resolves.toMatchObject({
      path: ['父级', '展品合集类型'],
    });
    f.input.apis!.getTypeInfo = async () => editOk({ code: 'RT031', isTerminate: true, status: 1, subjectType: [4] });
    await expect(resolveExhibitCollectionType(f.input, 'RT031')).rejects.toMatchObject({
      code: 'EXHIBIT_COLLECTION_TYPE_NOT_LEAF',
    });
  });

  it('只提交白名单创建字段，按名称与ID读回，不创建授权/作者工作稿', async () => {
    const f = fixture(false);
    const result = await createExhibitCollection({
      ...f.input,
      node: 12,
      title: '节点合集',
      name: 'node collection',
      type: 'RT031',
    });
    expect(result.exhibit.presentableId).toBe('node-collection');
    expect(f.createCollection).toHaveBeenCalledExactlyOnceWith({
      nodeId: 12,
      presentableName: 'node_collection',
      presentableTitle: '节点合集',
      resourceTypeCode: 'RT031',
    });
    expect(listRemoteOperations(scope())).toEqual([]);
    expect(existsSync(path.join(cwd, '.freelog', '1.json'))).toBe(false);
    expect(existsSync(path.join(cwd, '.freelog', '1.version.json'))).toBe(false);
  });

  it('已有同节点名称时不POST，非交互缺字段也不猜名称', async () => {
    const f = fixture();
    await expect(
      createExhibitCollection({ ...f.input, node: 12, title: '节点合集', name: 'node_collection', type: 'RT031' }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_COLLECTION_NAME_EXISTS' });
    await expect(
      createExhibitCollection({ ...f.input, node: 12, title: '节点合集', type: 'RT031' }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_COLLECTION_FIELDS_REQUIRED' });
    expect(f.createCollection).not.toHaveBeenCalled();
  });

  it('人工取消或确认期间出现同名目标时零POST、零日志', async () => {
    const f = fixture(false);
    await expect(
      createExhibitCollection({
        ...f.input,
        node: 12,
        title: '节点合集',
        name: 'node_collection',
        type: 'RT031',
        prompts: {
          ...headlessPrompts,
          confirmWrite: async () => {
            throw new Error('cancel');
          },
        },
      }),
    ).rejects.toThrow('cancel');
    await expect(
      createExhibitCollection({
        ...f.input,
        node: 12,
        title: '节点合集',
        name: 'node_collection',
        type: 'RT031',
        prompts: {
          ...headlessPrompts,
          confirmWrite: async () => {
            f.found(true);
            return '';
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_COLLECTION_CHANGED' });
    expect(f.createCollection).not.toHaveBeenCalled();
    expect(listRemoteOperations(scope())).toEqual([]);
  });

  it('创建ACK丢失后按原意图读回，recover只清已确认记录不再次创建', async () => {
    const f = fixture(false);
    f.input.apis!.createCollection = vi.fn(async () => {
      f.found(true);
      throw new Error('lost');
    });
    await expect(
      createExhibitCollection({ ...f.input, node: 12, title: '节点合集', name: 'node_collection', type: 'RT031' }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_COLLECTION_CREATE_UNKNOWN' });
    const [record] = listRemoteOperations(scope());
    expect(() => assertNoNodePending(scope(), 12)).toThrowError(
      expect.objectContaining({ code: 'REMOTE_OPERATION_PENDING' }),
    );
    await expect(recoverExhibit({ ...f.input, operationId: record!.operation.operationId })).resolves.toMatchObject({
      confirmed: true,
      closed: false,
    });
    await expect(
      recoverExhibit({ ...f.input, operationId: record!.operation.operationId, apply: true }),
    ).resolves.toMatchObject({ confirmed: true, closed: true });
    expect(f.input.apis!.createCollection).toHaveBeenCalledTimes(1);
  });

  it('明确拒绝创建后只在同名仍不存在时收尾', async () => {
    const f = fixture(false);
    f.input.apis!.createCollection = vi.fn(async () => ({
      ret: 1,
      errCode: 900,
      msg: '节点当前不允许创建展品合集',
      data: null,
    }));
    await expect(
      createExhibitCollection({ ...f.input, node: 12, title: '节点合集', name: 'node_collection', type: 'RT031' }),
    ).rejects.toMatchObject({
      code: 'EXHIBIT_COLLECTION_CREATE_REJECTED',
      message: expect.stringContaining('节点当前不允许创建展品合集'),
    });
    const [record] = listRemoteOperations(scope());
    expect(record!.operation.state).toBe('rejected');
    await expect(
      recoverExhibit({ ...f.input, operationId: record!.operation.operationId, apply: true }),
    ).resolves.toMatchObject({ confirmed: true, closed: true });
  });

  it.each([
    ['空标题', { title: '' }, 'EXHIBIT_COLLECTION_TITLE_INVALID'],
    ['标题101', { title: '标'.repeat(101) }, 'EXHIBIT_COLLECTION_TITLE_INVALID'],
    ['空名称', { name: '' }, 'EXHIBIT_COLLECTION_NAME_INVALID'],
    ['名称61', { name: 'n'.repeat(61) }, 'EXHIBIT_COLLECTION_NAME_INVALID'],
  ] as const)('%s在POST前拒绝且不留创建日志', async (_label, changes, code) => {
    const f = fixture(false);
    await expect(
      createExhibitCollection({
        ...f.input,
        node: 12,
        title: '节点合集',
        name: 'node_collection',
        type: 'RT031',
        ...changes,
      }),
    ).rejects.toMatchObject({ code });
    expect(f.createCollection).not.toHaveBeenCalled();
    expect(listRemoteOperations(scope())).toEqual([]);
  });

  it('交互按层级选叶子后仍复验，取消类型选择不创建', async () => {
    const f = fixture(false);
    const selectQuestion = vi.fn().mockResolvedValueOnce('node:ROOT').mockResolvedValueOnce('node:RT031');
    await createExhibitCollection({
      ...f.input,
      node: 12,
      title: '节点合集',
      name: 'node_collection',
      prompts: { ...headlessPrompts, isInteractive: () => true, selectQuestion },
    });
    expect(selectQuestion).toHaveBeenCalledTimes(2);
    expect(f.input.apis!.getTypeInfo).toHaveBeenCalledTimes(2);
    const g = fixture(false);
    await expect(
      createExhibitCollection({
        ...g.input,
        node: 12,
        title: '节点合集',
        name: 'node_collection',
        prompts: { ...headlessPrompts, isInteractive: () => true, selectQuestion: async () => 'cancel' },
      }),
    ).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(g.createCollection).not.toHaveBeenCalled();
  });

  it('未知创建带上安全 HTTP 原因，尚未读到目标时保留记录', async () => {
    const f = fixture(false);
    f.input.apis!.createCollection = vi.fn(async () => {
      throw new AxiosError('PRIVATE', 'ERR_BAD_REQUEST', {}, {}, { status: 403, data: { msg: '不能创建展品合集' } });
    });
    await expect(
      createExhibitCollection({ ...f.input, node: 12, title: '节点合集', name: 'node_collection', type: 'RT031' }),
    ).rejects.toMatchObject({
      code: 'EXHIBIT_COLLECTION_CREATE_UNKNOWN',
      message: expect.stringMatching(/不能创建展品合集.*exhibit recover/),
    });
    const [record] = listRemoteOperations(scope());
    await expect(
      recoverExhibit({ ...f.input, operationId: record!.operation.operationId, apply: true }),
    ).resolves.toMatchObject({ confirmed: false, closed: false });
    expect(listRemoteOperations(scope())).toHaveLength(1);
    expect(f.input.apis!.createCollection).toHaveBeenCalledTimes(1);
  });
});

describe('合集专用编辑ACK和恢复', () => {
  it('部分成功先存独立预期ACK；后续读回故障保留失败分区及同节点保护', async () => {
    const f = fixture();
    let count = 0;
    const before = { collectionId: 'node-collection', nodeId: 12, exhibitIds: ['old'] };
    const expected = { ...before, exhibitIds: ['new-a', 'old'] };
    const send = vi.fn(async () => editOk({ addFailedItems: [{ presentableId: 'new-b', reason: 'rejected' }] }));
    await expect(
      collectionMutation(f.input, {
        collectionId: 'node-collection',
        action: 'add',
        before,
        expected: { ...before, exhibitIds: ['new-a', 'new-b', 'old'] },
        read: async () => {
          if (++count > 1) throw new Error('readback lost');
          return before;
        },
        send,
        body: {
          presentableId: 'node-collection',
          addCollectionItems: [{ presentableId: 'new-a' }, { presentableId: 'new-b' }],
        },
        resolveOutcome: () => ({ expected, failedIds: ['new-b'] }),
      }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_COLLECTION_WRITE_UNKNOWN' });
    const [record] = listRemoteOperations(scope());
    expect(record!.operation.collectionOutcome).toEqual({
      requestSha256: record!.operation.requestSha256,
      expectedStateSha256: digest(expected),
      failedIds: ['new-b'],
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(() => assertNoNodePending(scope(), 12)).toThrow();
    expect(() => assertNoNodePending(scope(), 13)).not.toThrow();
  });

  it('快捷排序ACK未知时不能凭相同成员集合恢复为成功', async () => {
    const f = fixture();
    f.input.apis!.collectionItems = async () => editOk({ totalItem: 0, dataList: [] });
    const before = { collectionId: 'node-collection', nodeId: 12, exhibitIds: [] };
    const send = vi.fn(async () => {
      throw new AxiosError('PRIVATE', 'ERR_BAD_REQUEST', {}, {}, { status: 403, data: { msg: '不允许排序展品合集' } });
    });
    await expect(
      collectionMutation(f.input, {
        collectionId: 'node-collection',
        action: 'quick',
        before,
        expected: before,
        read: async () => before,
        send,
        body: { presentableId: 'node-collection', sortField: 'itemTitle', sortType: 1 },
        force: true,
      }),
    ).rejects.toMatchObject({
      code: 'EXHIBIT_COLLECTION_WRITE_UNKNOWN',
      message: expect.stringMatching(/不允许排序展品合集.*exhibit recover/),
    });
    const [record] = listRemoteOperations(scope());
    await expect(
      recoverExhibit({ ...f.input, operationId: record!.operation.operationId, apply: true }),
    ).resolves.toMatchObject({ confirmed: false, closed: false });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('确认后状态改变或账号切换时不发送、不新建日志', async () => {
    const f = fixture();
    const send = vi.fn(async () => editOk(true));
    await expect(
      collectionMutation(f.input, {
        collectionId: 'node-collection',
        action: 'direction',
        before: 'ascending',
        expected: 'descending',
        read: async () => 'descending',
        send,
        body: {},
      }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_COLLECTION_CHANGED' });
    await expect(
      collectionMutation(
        {
          ...f.input,
          prompts: {
            ...headlessPrompts,
            confirmWrite: async () => {
              logoutAccount({ cwd, homeDir });
              await loginAccount({
                cwd,
                homeDir,
                loginName: 'bob',
                password: 'synthetic',
                loginApi: async () => ({
                  ret: 0,
                  errCode: 0,
                  data: { userId: 8, username: 'bob', token: 'synthetic-token' },
                }),
              });
              return '';
            },
          },
        },
        {
          collectionId: 'node-collection',
          action: 'direction',
          before: 'ascending',
          expected: 'descending',
          read: async () => 'ascending',
          send,
          body: {},
        },
      ),
    ).rejects.toMatchObject({ code: 'NODE_CONTEXT_CHANGED' });
    expect(send).not.toHaveBeenCalled();
    expect(listRemoteOperations(scope())).toEqual([]);
  });

  it('prepared编辑记录可只读确认；apply前不删除，且不调用修改接口', async () => {
    const f = fixture();
    const record = createRemoteOperation(scope(), {
      kind: 'exhibit-collection-edit',
      targetType: 2,
      targetId: 'node-collection',
      sourceId: '12',
      policyIds: [],
      previousIds: [],
      requestSha256: 'a'.repeat(64),
      previousStateSha256: 'b'.repeat(64),
      desiredStateSha256: 'c'.repeat(64),
      collectionAction: 'rules',
      collectionSelectionIds: [],
    });
    await expect(recoverExhibit({ ...f.input, operationId: record.operation.operationId })).resolves.toMatchObject({
      confirmed: true,
      closed: false,
    });
    expect(listRemoteOperations(scope())).toHaveLength(1);
    markRemoteOperationSending(scope(), record);
  });
});

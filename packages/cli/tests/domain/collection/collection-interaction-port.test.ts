import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CliError } from '../../../src/core/errors';
import { headlessPrompts } from '../../../src/core/headlessInteraction';
import * as tty from '../../../src/core/tty';
import type { PromptChannel, PromptChoice } from '../../../src/ports/interaction';
import { loginAccount } from '../../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { resolveCollectionTarget } from '../../../src/domain/collection/target';
import { getCollectionPolicyList } from '../../../src/domain/collection/policy';
import { updateCollectionListing } from '../../../src/domain/collection/listing';

const info = {
  resourceId: 'collection_1',
  resourceName: 'alice/collection',
  resourceTitle: '合集',
  resourceTypeCode: 'CT001',
  subjectType: 4,
  userId: 7,
  status: 0,
  tags: [],
  policies: [],
};
const ok = (data: unknown) => ({ ret: 0, errCode: 0, data });

describe('合集显式交互边界', () => {
  let cwd: string;
  let homeDir: string;
  beforeEach(async () => {
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-collection-port-'));
    homeDir = mkdtempSync(path.join(tmpdir(), 'freelog-collection-port-home-'));
    applyCliEnv({ flag: 'test' });
    await loginAccount({
      cwd,
      homeDir,
      loginName: 'alice',
      password: 'synthetic',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 'synthetic' } }),
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    resetEnvForTests();
    rmSync(cwd, { recursive: true });
    rmSync(homeDir, { recursive: true });
  });

  it('未传端口时不探测宿主TTY，也不因宿主交互而自动选择', async () => {
    const host = vi.spyOn(tty, 'isInteractive').mockReturnValue(true);
    const select = vi.spyOn(tty, 'selectQuestion').mockRejectedValue(new Error('must not prompt'));
    const listCollections = vi.fn(async () => ok({ skip: 0, limit: 100, totalItem: 1, dataList: [info] }));
    await expect(resolveCollectionTarget({ cwd, homeDir, apis: { listCollections } })).rejects.toMatchObject({
      code: 'COLLECTION_SELECTOR_REQUIRED',
    });
    expect(host).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
    expect(listCollections).not.toHaveBeenCalled();
  });

  it('嵌套策略查询透传选择端口，菜单仍用stderr且选择后重读精确ID', async () => {
    const selected = vi.fn(
      async (_message: string, _choices: readonly PromptChoice[], _channel?: PromptChannel) => 'id:collection_1',
    );
    const detail = vi.fn(async () => ok(info));
    const list = vi.fn(async () => ok({ skip: 0, limit: 100, totalItem: 1, dataList: [info] }));
    await expect(
      getCollectionPolicyList({
        cwd,
        homeDir,
        prompts: { ...headlessPrompts, isInteractive: () => true, selectQuestion: selected },
        apis: { listCollections: list, info: detail },
      }),
    ).resolves.toEqual([]);
    expect(list).toHaveBeenCalledExactlyOnceWith({ skip: 0, limit: 100, isSelf: 1, subjectType: 4 });
    expect(selected).toHaveBeenCalledTimes(1);
    expect(selected.mock.calls[0]?.[2]).toBe('stderr');
    expect(detail).toHaveBeenCalledExactlyOnceWith({
      resourceIdOrName: 'collection_1',
      isLoadLatestVersionInfo: 1,
      isLoadPolicyInfo: 1,
    });
  });

  it('选择端口不能回传候选以外的ID，也不能据此读另一个详情', async () => {
    const detail = vi.fn(async () => ok(info));
    await expect(
      resolveCollectionTarget({
        cwd,
        homeDir,
        prompts: { ...headlessPrompts, isInteractive: () => true, selectQuestion: async () => 'id:not-offered' },
        apis: {
          listCollections: async () => ok({ skip: 0, limit: 100, totalItem: 1, dataList: [info] }),
          info: detail,
        },
      }),
    ).rejects.toMatchObject({ code: 'COLLECTION_SELECTOR_INVALID' });
    expect(detail).not.toHaveBeenCalled();
  });

  it('资料确认端口取消后没有上传或PUT', async () => {
    const writes = vi.fn(async () => ({ ret: 0, errCode: 0 }));
    const confirmWrite = vi.fn(async () => {
      throw new CliError('已取消', 'FORM_CANCELLED');
    });
    await expect(
      updateCollectionListing({
        cwd,
        homeDir,
        selector: 'id:collection_1',
        title: '新标题',
        prompts: { ...headlessPrompts, confirmWrite },
        apis: { info: async () => ok(info), update: writes },
      }),
    ).rejects.toMatchObject({ code: 'FORM_CANCELLED' });
    expect(confirmWrite).toHaveBeenCalledTimes(1);
    expect(writes).not.toHaveBeenCalled();
  });

  it('标签交互回调也不能绕过领域字段规则', async () => {
    const writes = vi.fn(async () => ({ ret: 0, errCode: 0 }));
    await expect(
      updateCollectionListing({
        cwd,
        homeDir,
        selector: 'id:collection_1',
        editTags: true,
        yes: true,
        prompts: { ...headlessPrompts, isInteractive: () => true },
        editTagsInteraction: async () => ['重复', '重复'],
        apis: { info: async () => ok(info), update: writes },
      }),
    ).rejects.toMatchObject({ code: 'COLLECTION_TAG_DUPLICATE' });
    expect(writes).not.toHaveBeenCalled();
  });
});

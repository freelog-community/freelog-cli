import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Command } from 'commander';
import { runCli } from '../../src/bin/program';
import { resetEnvForTests } from '../../src/domain/env';
import { getAuthSearchCwd, setAuthSearchCwd } from '../../src/local/auth';
import { createExhibitCommand } from '../../src/commands/exhibit';
import { commandExecution } from '../../src/commands/shared/execution';
import * as access from '../../src/domain/exhibit/collection/access';
import * as creation from '../../src/domain/exhibit/collection/create';
import * as items from '../../src/domain/exhibit/collection/items';
import * as sorting from '../../src/domain/exhibit/collection/sort';
import * as rules from '../../src/domain/exhibit/collection/autoCollect';
import * as types from '../../src/domain/exhibit/collection/types';
import { headlessPrompts } from '../../src/core/headlessInteraction';

const oldExitCode = process.exitCode;
afterEach(() => {
  vi.restoreAllMocks();
  resetEnvForTests();
  process.exitCode = oldExitCode;
});

function find(root: Command, path: string): Command | undefined {
  return path
    .split(' ')
    .reduce<Command | undefined>((parent, name) => parent?.commands.find((child) => child.name() === name), root);
}

describe('节点自建展品合集命令与作者合集分离', () => {
  it('EC01–08每个业务入口均在exhibit collection下，查询不阻塞未决且不选择作者身份', () => {
    const root = createExhibitCommand();
    const queries = ['type list', 'list', 'show', 'item list', 'auto show'];
    const writes = [
      'create',
      'item add',
      'item remove',
      'sort move',
      'sort quick',
      'sort direction',
      'auto set',
      'auto on',
      'auto off',
    ];
    for (const path of [...queries, ...writes]) {
      const command = find(root, `collection ${path}`);
      expect(command, path).toBeDefined();
      const execution = commandExecution(command!);
      expect(execution.scope, path).toBe('account');
      expect(execution.selector, path).toBe('reject');
      expect(execution.selection, path).toBe('none');
      expect(execution.pending, path).toBe(queries.includes(path) ? 'allow' : 'block');
      expect(execution.query, path).toBe(queries.includes(path) ? 'always' : 'never');
    }
  });

  it('EC02将明确节点及页码传给专用合集查询，JSON不打开选择器', async () => {
    const result = { page: 2, data: [] };
    const read = vi.spyOn(access, 'listExhibitCollections').mockResolvedValue(result as never);
    const stdout = vi.spyOn(console, 'log').mockImplementation(() => {});
    await createExhibitCommand().parseAsync(['collection', 'list', '--node', '12', '--page', '2', '--json'], {
      from: 'user',
    });
    expect(read).toHaveBeenCalledWith(expect.objectContaining({ node: 12, page: 2, prompts: headlessPrompts }));
    expect(stdout).toHaveBeenCalledExactlyOnceWith(JSON.stringify(result, null, 2));
  });

  it('EC02 show使用详情投影并保留与资料更新一致的JSON键', async () => {
    const result = { presentableIntro: '策展简介', tags: ['专栏'], coverImages: ['https://example.com/a.png'] };
    const read = vi.spyOn(access, 'readCollectionDetails').mockResolvedValue(result as never);
    const stdout = vi.spyOn(console, 'log').mockImplementation(() => {});
    await createExhibitCommand().parseAsync(['collection', 'show', 'group', '--json'], { from: 'user' });
    expect(read).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ prompts: headlessPrompts }), 'group');
    expect(stdout).toHaveBeenCalledExactlyOnceWith(JSON.stringify(result, null, 2));
  });

  it('EC01无需预知类型code即可用JSON发现完整合集类型树', async () => {
    const result = {
      data: [
        {
          code: 'RT003',
          name: '阅读',
          path: ['阅读'],
          children: [{ code: 'RT003012', name: '专栏', path: ['阅读', '专栏'], children: [] }],
        },
      ],
    };
    const read = vi.spyOn(types, 'listExhibitCollectionTypes').mockResolvedValue(result);
    const stdout = vi.spyOn(console, 'log').mockImplementation(() => {});
    await createExhibitCommand().parseAsync(['collection', 'type', 'list', '--json'], { from: 'user' });
    expect(read).toHaveBeenCalledWith(expect.objectContaining({ prompts: headlessPrompts }));
    expect(stdout).toHaveBeenCalledExactlyOnceWith(JSON.stringify(result, null, 2));
  });

  it.each([
    {
      details: { status: 'saved', presentableIntro: '合集简介', tags: ['标签一', '标签二'], coverImages: ['image'] },
      exit: 0,
    },
    {
      details: {
        status: 'failed',
        code: 'EXHIBIT_WRITE_REJECTED',
        message: '拒绝资料更新',
        category: 'rejected',
        outcome: 'error',
      },
      exit: 5,
    },
    {
      details: {
        status: 'failed',
        code: 'EXHIBIT_WRITE_UNKNOWN',
        message: '先核验原记录',
        category: 'result_unknown',
        outcome: 'unknown',
      },
      exit: 6,
    },
  ])('FLCLI-72保留创建ID和唯一JSON，资料保存结果为$details.status，退出$exit', async ({ details, exit }) => {
    const result = { exhibit: { presentableId: 'created' }, details };
    const send = vi.spyOn(creation, 'createExhibitCollection').mockResolvedValue(result as never);
    const stdout = vi.spyOn(console, 'log').mockImplementation(() => {});
    const cwd = mkdtempSync(path.join(tmpdir(), 'freelog-collection-routing-'));
    const previousCwd = getAuthSearchCwd();
    try {
      process.exitCode = undefined;
      expect(
        await runCli(
          [
            'exhibit',
            'collection',
            'create',
            '--node',
            '12',
            '--title',
            '精选',
            '--name',
            'featured',
            '--type',
            'RT031',
            '--cover',
            'cover.png',
            '--intro',
            '合集简介',
            '--tag',
            '标签一',
            '--tag',
            '标签二',
            '--yes',
            '--json',
            '--env',
            'test',
            '--cwd',
            cwd,
          ],
          { from: 'user' },
        ),
      ).toBe(exit);
    } finally {
      setAuthSearchCwd(previousCwd);
      rmSync(cwd, { recursive: true, force: true });
    }
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        node: 12,
        title: '精选',
        name: 'featured',
        type: 'RT031',
        cover: 'cover.png',
        intro: '合集简介',
        tags: ['标签一', '标签二'],
        yes: true,
      }),
    );
    expect(stdout).toHaveBeenCalledExactlyOnceWith(JSON.stringify(result, null, 2));
  });

  it.each([
    { status: 'complete', exhibitIds: ['a', 'b'], failedIds: [], exitCode: 0 },
    { status: 'partial', exhibitIds: ['a'], failedIds: ['b'], exitCode: 1 },
    { status: 'failed', exhibitIds: [], failedIds: ['a', 'b'], exitCode: 1 },
  ])('EC03 $status批量结果经过真实入口返回码，单JSON且不被覆盖', async (sample) => {
    const result = {
      changed: true,
      state: { exhibitIds: sample.exhibitIds },
      failedIds: sample.failedIds,
      status: sample.status,
    };
    const add = vi.spyOn(items, 'addCollectionItems').mockResolvedValue(result as never);
    const stdout = vi.spyOn(console, 'log').mockImplementation(() => {});
    const cwd = mkdtempSync(path.join(tmpdir(), 'freelog-collection-routing-'));
    const previousCwd = getAuthSearchCwd();
    try {
      process.exitCode = undefined;
      process.exitCode = await runCli(
        [
          'exhibit',
          'collection',
          'item',
          'add',
          'group',
          '--exhibit',
          'a',
          '--exhibit',
          'b',
          '--yes',
          '--json',
          '--env',
          'test',
          '--cwd',
          cwd,
        ],
        { from: 'user' },
      );
    } finally {
      setAuthSearchCwd(previousCwd);
      rmSync(cwd, { recursive: true, force: true });
    }
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({ collectionId: 'group', exhibitIds: ['a', 'b'], yes: true, prompts: headlessPrompts }),
    );
    expect(stdout).toHaveBeenCalledExactlyOnceWith(JSON.stringify(result, null, 2));
    expect(process.exitCode).toBe(sample.exitCode);
  });

  it('EC05方向必须明确且互斥；非法位置在进入领域前拒绝', async () => {
    const set = vi.spyOn(sorting, 'setCollectionDirection');
    await expect(
      createExhibitCommand().parseAsync(['collection', 'sort', 'direction', 'group'], { from: 'user' }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_COLLECTION_DIRECTION_REQUIRED' });
    const move = vi.spyOn(sorting, 'moveCollectionItems');
    await expect(
      createExhibitCommand().parseAsync(['collection', 'sort', 'move', 'group', '--item', 'one', '--position', '0'], {
        from: 'user',
      }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_COLLECTION_POSITION_INVALID' });
    expect(set).not.toHaveBeenCalled();
    expect(move).not.toHaveBeenCalled();
  });

  it('EC06规则文件是编辑意图，不能误当作者resource选择器', async () => {
    const save = vi.spyOn(rules, 'setAutoCollectRule').mockResolvedValue({ changed: true } as never);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await createExhibitCommand().parseAsync(
      ['collection', 'auto', 'set', 'group', '--file', 'rules.json', '--yes', '--json'],
      { from: 'user' },
    );
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ collectionId: 'group', file: 'rules.json', yes: true }),
    );
    await expect(
      createExhibitCommand().parseAsync(
        ['collection', 'auto', 'set', 'group', '--file', 'rules.json', '--resource', 'id:author'],
        { from: 'user' },
      ),
    ).rejects.toMatchObject({ code: 'NODE_RESOURCE_SELECTOR_UNSUPPORTED' });
    expect(save).toHaveBeenCalledTimes(1);
  });
});

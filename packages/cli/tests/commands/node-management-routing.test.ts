/** Command adapters preserve explicit IDs, JSON headless mode and domain ownership. */
import { afterEach, expect, it, vi } from 'vitest';
import { createNodeCommand } from '../../src/commands/node';
import * as details from '../../src/domain/node/details';
import * as update from '../../src/domain/node/update';
import * as theme from '../../src/domain/exhibit/theme';
import * as recovery from '../../src/domain/node/recover';
import * as access from '../../src/domain/node/access';
import * as deletion from '../../src/domain/node/delete';
import { terminalPrompts } from '../../src/adapters/terminalInteraction';

vi.mock('../../src/adapters/terminalInteraction', async (original) => {
  const actual = await original<typeof import('../../src/adapters/terminalInteraction')>();
  return { ...actual, terminalPrompts: { ...actual.terminalPrompts } };
});

afterEach(() => vi.restoreAllMocks());
it('show路由精确数字ID，JSON只有领域白名单输出', async () => {
  const result = {
    nodeId: 12,
    ownerUserId: 7,
    status: 1,
    nodeTitle: 'Node',
    nodeName: 'myNode',
    nodeDomain: 'my-node',
    nodeShortDescription: '',
    nodeLogo: '',
    coverImage: '',
    nodeThemeId: '',
    nodeSuspendInfo: null,
    exhibitMatchTags: null,
    accessMode: 'public' as const,
  };
  const show = vi.spyOn(details, 'readNodeInfo').mockResolvedValue(result);
  const out = vi.spyOn(console, 'log').mockImplementation(() => {});
  await createNodeCommand().parseAsync(['show', '12', '--json'], { from: 'user' });
  expect(show).toHaveBeenCalledWith(expect.objectContaining({ node: 12 }));
  expect(out).toHaveBeenCalledExactlyOnceWith(JSON.stringify(result, null, 2));
});
it('update保留空简介和明确图片路径，并把JSON设为无交互', async () => {
  const write = vi
    .spyOn(update, 'updateNode')
    .mockResolvedValue({ nodeId: 12, changed: false, fields: [], node: {} as details.NodeInfo });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await createNodeCommand().parseAsync(['update', '12', '--intro', '', '--logo', 'logo.png', '--yes', '--json'], {
    from: 'user',
  });
  expect(write).toHaveBeenCalledWith(expect.objectContaining({ node: 12, intro: '', logo: 'logo.png', yes: true }));
  expect(write.mock.calls[0]![0].prompts?.isInteractive()).toBe(false);
});
it('节点筛选标签按最终完整数组转发，保留空白和#；省略不构造空数组', async () => {
  const write = vi
    .spyOn(update, 'updateNode')
    .mockResolvedValue({ nodeId: 12, changed: false, fields: [], node: {} as details.NodeInfo });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await createNodeCommand().parseAsync(
    ['update', '12', '--filter-tag', ' #原值 ', '--filter-tag', '新值', '--json', '--yes'],
    { from: 'user' },
  );
  expect(write).toHaveBeenLastCalledWith(
    expect.objectContaining({ node: 12, filterTags: [' #原值 ', '新值'], yes: true }),
  );
  await createNodeCommand().parseAsync(['update', '12', '--clear-filter-tags', '--json', '--yes'], { from: 'user' });
  expect(write).toHaveBeenLastCalledWith(
    expect.objectContaining({ node: 12, clearFilterTags: true, filterTags: undefined }),
  );
  await createNodeCommand().parseAsync(['update', '12', '--title', '只改标题', '--json', '--yes'], { from: 'user' });
  expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ filterTags: undefined }));
});
it('dry-run与专用删除确认冲突在领域调用前拒绝', async () => {
  const preview = vi.spyOn(deletion, 'previewNodeDeletion');
  const remove = vi.spyOn(deletion, 'deleteOwnedNode');
  await expect(
    createNodeCommand().parseAsync(['delete', '12', '--dry-run', '--confirm-delete', 'name', '--yes', '--json'], {
      from: 'user',
    }),
  ).rejects.toMatchObject({ code: 'NODE_DELETE_MODE_CONFLICT' });
  expect(preview).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
});
it('access set保留明确mode与空公告，JSON不进入交互', async () => {
  const set = vi
    .spyOn(access, 'setNodeAccess')
    .mockResolvedValue({ nodeId: 12, changed: false, node: {} as details.NodeInfo });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await createNodeCommand().parseAsync(
    ['access', 'set', '12', '--mode', 'paused', '--message', '', '--yes', '--json'],
    { from: 'user' },
  );
  expect(set).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ node: 12, mode: 'paused', message: '', yes: true }),
  );
  expect(set.mock.calls[0]![0].prompts?.isInteractive()).toBe(false);
});
it('删除预检和真实删除严格分派，完整专用确认不trim且JSON无交互', async () => {
  const result = {
    dryRun: true,
    nodeId: 12,
    canDelete: false,
    reasons: ['先暂停'],
    alreadyDeleted: false,
    preview: { env: 'test' as const, userId: 7, node: {} as details.NodeInfo, exhibitCount: 0, warning: '不可恢复' },
  };
  const preview = vi.spyOn(deletion, 'previewNodeDeletion').mockResolvedValue(result);
  const remove = vi
    .spyOn(deletion, 'deleteOwnedNode')
    .mockResolvedValue({ nodeId: 12, deleted: true, alreadyDeleted: false, deleteSent: true });
  const out = vi.spyOn(console, 'log').mockImplementation(() => {});
  await createNodeCommand().parseAsync(['delete', '12', '--dry-run', '--json'], { from: 'user' });
  expect(remove).not.toHaveBeenCalled();
  expect(preview).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ node: 12 }));
  expect(out).toHaveBeenLastCalledWith(JSON.stringify(result, null, 2));
  await createNodeCommand().parseAsync(['delete', '12', '--confirm-delete', ' 精确节点 ', '--yes', '--json'], {
    from: 'user',
  });
  expect(preview).toHaveBeenCalledTimes(1);
  expect(remove).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ node: 12, confirmDelete: ' 精确节点 ', yes: true }),
  );
  expect(remove.mock.calls[0]![0].prompts?.isInteractive()).toBe(false);
});
it('theme list显式页码，JSON不自动翻页或打开终端选择', async () => {
  const list = vi.spyOn(theme, 'listNodeThemes').mockResolvedValue({
    nodeId: 12,
    nodeThemeId: null,
    page: 2,
    pageSize: 50,
    total: 51,
    hasPrevious: true,
    hasNext: true,
    data: [],
  });
  const select = vi.spyOn(terminalPrompts, 'selectQuestion');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await createNodeCommand().parseAsync(['theme', 'list', '--node', '12', '--page', '2', '--json'], { from: 'user' });
  expect(list).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ node: 12, page: 2 }));
  expect(select).not.toHaveBeenCalled();
});
it('theme current/use分别路由查询和指定展品，不混淆资源ID或节点ID', async () => {
  const current = vi.spyOn(theme, 'currentNodeTheme').mockResolvedValue({ nodeId: 12, nodeThemeId: null, theme: null });
  const use = vi
    .spyOn(theme, 'useNodeTheme')
    .mockResolvedValue({ exhibitId: 'target-theme', nodeId: 12, onlineStatus: 1, reused: true });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await createNodeCommand().parseAsync(['theme', 'current', '--node', '12', '--json'], { from: 'user' });
  await createNodeCommand().parseAsync(['theme', 'use', 'target-theme', '--yes', '--json'], { from: 'user' });
  expect(current).toHaveBeenCalledWith(expect.objectContaining({ node: 12 }));
  expect(use).toHaveBeenCalledWith(expect.objectContaining({ exhibitId: 'target-theme', yes: true }));
});
it.each(['list', 'current'])('JSON theme %s缺node时只报明确参数错误，不打开菜单', async (verb) => {
  const select = vi.spyOn(terminalPrompts, 'selectQuestion');
  await expect(createNodeCommand().parseAsync(['theme', verb, '--json'], { from: 'user' })).rejects.toMatchObject({
    code: 'NODE_REQUIRED',
  });
  expect(select).not.toHaveBeenCalled();
});
it('node recover转发合并恢复器，apply与yes均原样保留', async () => {
  const recover = vi.spyOn(recovery, 'recoverNode').mockResolvedValue({ operations: [] });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await createNodeCommand().parseAsync(['recover', 'operation-id', '--apply', '--yes', '--json'], { from: 'user' });
  expect(recover).toHaveBeenCalledWith(
    expect.objectContaining({ operationId: 'operation-id', apply: true, yes: true }),
  );
});
it.each([
  ['show', '12'],
  ['update', '12', '--title', 'New'],
  ['access', 'set', '12', '--mode', 'paused'],
  ['delete', '12', '--dry-run'],
  ['theme', 'list', '--node', '12'],
  ['theme', 'current', '--node', '12'],
  ['theme', 'use', 'target-theme'],
])('节点扩展拒绝作者--resource选择器：%j', async (...args) => {
  await expect(createNodeCommand().parseAsync([...args, '--resource', '1'], { from: 'user' })).rejects.toMatchObject({
    code: 'NODE_RESOURCE_SELECTOR_UNSUPPORTED',
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../src/domain/account/requireAuth', () => ({ requireAuth: vi.fn() }));
vi.mock('../../src/domain/init/scaffold', () => ({ initProject: vi.fn() }));
vi.mock('../../src/commands/shared/resourceTypePicker', () => ({ chooseLeafType: vi.fn() }));
import { createInitCommand } from '../../src/commands/project/init';
import { createTypeCommand } from '../../src/commands/project/type';
import { initProject } from '../../src/domain/init/scaffold';
import { chooseLeafType } from '../../src/commands/shared/resourceTypePicker';
import * as types from '../../src/domain/resourceTypes/service';
import * as tty from '../../src/core/tty';

describe('明确输入与真正类型选择不能被TTY掩盖', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.mocked(chooseLeafType).mockReset();
    vi.mocked(initProject).mockReset();
  });
  it.each([
    [['target', '--artifact', 'cover.png'], 'INIT_TYPE_REQUIRED'],
    [['theme', 'target'], 'INIT_TEMPLATE_REQUIRED'],
    [['widget', 'target'], 'INIT_TEMPLATE_REQUIRED'],
    [[], 'INIT_DIR_REQUIRED'],
    [['theme'], 'INIT_DIR_REQUIRED'],
    [['widget'], 'INIT_DIR_REQUIRED'],
    [['target', '--type', 'LEAF'], 'INIT_ARTIFACT_REQUIRED'],
  ] as const)('init %j --yes缺参数在任何选择或写盘前拒绝', async (argv, code) => {
    vi.spyOn(tty, 'isInteractive').mockReturnValue(true);
    const select = vi.spyOn(tty, 'selectQuestion').mockResolvedValue('vite-vue');
    const ask = vi.spyOn(tty, 'askInput').mockResolvedValue('target');
    await expect(
      createInitCommand().parseAsync([...argv, '--yes', '--cwd', process.cwd()], { from: 'user' }),
    ).rejects.toMatchObject({ code });
    expect(select).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
    expect(chooseLeafType).not.toHaveBeenCalled();
    expect(initProject).not.toHaveBeenCalled();
  });
  it('type pick非TTY缺--type拒绝且不列出列表', async () => {
    vi.spyOn(tty, 'isInteractive').mockReturnValue(false);
    const list = vi.spyOn(types, 'listLeafTypes').mockResolvedValue([]);
    await expect(createTypeCommand().parseAsync(['pick'], { from: 'user' })).rejects.toMatchObject({
      code: 'TYPE_CODE_REQUIRED',
    });
    expect(list).not.toHaveBeenCalled();
    expect(chooseLeafType).not.toHaveBeenCalled();
  });
  it('type pick在TTY调用已有最终叶子选择器并展示选定结果', async () => {
    vi.spyOn(tty, 'isInteractive').mockReturnValue(true);
    vi.mocked(chooseLeafType).mockResolvedValue({ code: 'LEAF', name: '叶子' });
    vi.spyOn(types, 'getTypeHierarchy').mockResolvedValue(['根', '叶子']);
    const list = vi.spyOn(types, 'listLeafTypes').mockResolvedValue([]);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await createTypeCommand().parseAsync(['pick'], { from: 'user' });
    expect(chooseLeafType).toHaveBeenCalledOnce();
    expect(list).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining('LEAF'));
  });
  it('type pick选择取消直接传播，不输出类型', async () => {
    vi.spyOn(tty, 'isInteractive').mockReturnValue(true);
    vi.mocked(chooseLeafType).mockRejectedValue(Object.assign(new Error('取消'), { code: 'TYPE_PICK_CANCELLED' }));
    vi.spyOn(types, 'listLeafTypes').mockResolvedValue([]);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await expect(createTypeCommand().parseAsync(['pick'], { from: 'user' })).rejects.toMatchObject({
      code: 'TYPE_PICK_CANCELLED',
    });
    expect(log).not.toHaveBeenCalled();
  });
});

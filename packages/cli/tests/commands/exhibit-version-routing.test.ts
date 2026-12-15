import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProgram } from '../../src/bin/program';
import * as versions from '../../src/domain/exhibit/version';
import { headlessPrompts } from '../../src/core/headlessInteraction';

afterEach(() => vi.restoreAllMocks());

describe('展品版本管理命令注册', () => {
  it('已有展品有独立切换版本和自动更新入口', () => {
    const exhibit = createProgram().commands.find((command) => command.name() === 'exhibit');
    const version = exhibit?.commands.find((command) => command.name() === 'version');
    expect(version?.commands.map((command) => command.name())).toEqual(['set', 'auto']);
  });
  it('JSON版本操作传入非交互端口', async () => {
    const set = vi.spyOn(versions, 'setExhibitVersion').mockResolvedValue({
      exhibitId: 'exhibit',
      version: '2.0.0',
      autoUpdateStatus: 0,
      reused: false,
      authorization: { status: 'checked', result: { exhibitId: 'exhibit', nodeId: 12, authType: 3, isAuth: false } },
      warnings: [],
    });
    const out = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const command = createProgram().commands.find((item) => item.name() === 'exhibit')!;
    await command.parseAsync(['version', 'set', 'exhibit', '--version', '2.0.0', '--json', '--yes'], { from: 'user' });
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ exhibitId: 'exhibit', version: '2.0.0', prompts: headlessPrompts, yes: true }),
    );
    expect(out).toHaveBeenCalledOnce();
    expect(JSON.parse(String(out.mock.calls[0]?.[0]))).toEqual(await set.mock.results[0]!.value);
  });
  it('auto成功但授权未确认仍输出一份完整JSON，不混入诊断文本', async () => {
    const result = {
      exhibitId: 'exhibit',
      version: '2.0.0',
      autoUpdateStatus: 1,
      reused: false,
      authorization: {
        status: 'unknown' as const,
        code: 'EXHIBIT_AUTH_OBSERVATION_FAILED' as const,
        message: '版本设置已核验，单独查询授权',
      },
      warnings: ['自动更新后续仍可能升级'],
    };
    vi.spyOn(versions, 'setExhibitAutoUpdate').mockResolvedValue(result);
    const out = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const command = createProgram().commands.find((item) => item.name() === 'exhibit')!;
    await command.parseAsync(['version', 'auto', 'exhibit', '--on', '--yes', '--json'], { from: 'user' });
    expect(out).toHaveBeenCalledOnce();
    expect(JSON.parse(String(out.mock.calls[0]?.[0]))).toEqual(result);
    expect(err).not.toHaveBeenCalled();
  });
  it.each([{ flags: [] }, { flags: ['--on', '--off'] }])('自动开关必须二选一：$flags', async ({ flags }) => {
    const set = vi.spyOn(versions, 'setExhibitAutoUpdate');
    const command = createProgram().commands.find((item) => item.name() === 'exhibit')!;
    await expect(command.parseAsync(['version', 'auto', 'exhibit', ...flags], { from: 'user' })).rejects.toMatchObject({
      code: 'EXHIBIT_AUTO_UPDATE_REQUIRED',
    });
    expect(set).not.toHaveBeenCalled();
  });
});

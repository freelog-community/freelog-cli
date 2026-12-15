import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCollectionItemCommand } from '../../src/commands/collection/item';
import { createCreateCommand } from '../../src/commands/create/create';
import { createTemplateCommand } from '../../src/commands/project/template';
import { createTypeCommand } from '../../src/commands/project/type';
import * as tty from '../../src/core/tty';
import * as items from '../../src/domain/collection/items';
import * as templates from '../../src/domain/init/templates';
import * as resources from '../../src/domain/resource/create';
import * as types from '../../src/domain/resourceTypes/service';

vi.mock('../../src/domain/account/requireAuth', () => ({ requireAuth: vi.fn() }));
afterEach(() => vi.restoreAllMocks());

function output() {
  const logs = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  return () => {
    expect(logs).toHaveBeenCalledTimes(1);
    return JSON.parse(String(logs.mock.calls[0]![0])) as unknown;
  };
}

describe('已声明查询和删除命令的机器成功协议', () => {
  for (const command of ['list', 'search'] as const) {
    it(`type ${command}在TTY的JSON结果包含全部51项，不打开分页`, async () => {
      const rows = Array.from({ length: 51 }, (_, i) => ({
        code: `T${i}`,
        name: `叶${i}`,
        nameChain: `祖 / 父 / 叶${i}`,
      }));
      vi.spyOn(types, command === 'list' ? 'listLeafTypes' : 'searchLeafTypes').mockResolvedValue(rows);
      vi.spyOn(tty, 'isInteractive').mockReturnValue(true);
      const choose = vi.spyOn(tty, 'selectQuestion').mockRejectedValue(new Error('JSON不得打开菜单'));
      const read = output();
      await createTypeCommand().parseAsync([command, '--json'], { from: 'user' });
      expect(read()).toEqual(rows);
      expect(choose).not.toHaveBeenCalled();
    });
  }

  it('类型详情使用完整层级和真实配置能力，不输出展示行', async () => {
    vi.spyOn(types, 'getTypeInfo').mockResolvedValue({
      code: 'RT001',
      name: '主题',
      isTerminate: true,
      status: 1,
      resourceConfig: { supportOptionalConfig: 2 },
    });
    vi.spyOn(types, 'getTypeHierarchy').mockResolvedValue(['顶级', '主题']);
    const read = output();
    await createTypeCommand().parseAsync(['info', 'RT001', '--json'], { from: 'user' });
    expect(read()).toEqual({
      code: 'RT001',
      name: '主题',
      nameChain: '顶级 / 主题',
      isTerminate: true,
      status: 1,
      supportsOptionalConfig: true,
    });
  });

  it('JSON type pick缺type在TTY也拒绝，不把选择流程混进机器输出', async () => {
    vi.spyOn(tty, 'isInteractive').mockReturnValue(true);
    const read = vi.spyOn(types, 'getTypeInfo');
    const choose = vi.spyOn(tty, 'selectQuestion').mockRejectedValue(new Error('JSON不得打开菜单'));
    await expect(createTypeCommand().parseAsync(['pick', '--json'], { from: 'user' })).rejects.toMatchObject({
      code: 'TYPE_CODE_REQUIRED',
    });
    expect(choose).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });

  it('模板空目录是JSON空数组', async () => {
    vi.spyOn(templates, 'listTemplates').mockReturnValue([]);
    const read = output();
    await createTemplateCommand().parseAsync(['list', '--json'], { from: 'user' });
    expect(read()).toEqual([]);
  });

  it('创建壳输出精确身份，不宣称发行或返回内部状态', async () => {
    vi.spyOn(resources, 'createResource').mockResolvedValue({
      schemaVersion: 1,
      subject: 'resource',
      n: 1,
      name: 'alice/article',
      typeCode: 'RT003001',
      resourceId: 'new-resource',
    });
    const read = output();
    await createCreateCommand().parseAsync(
      ['--title', '文章', '--type', 'RT003001', '--name', 'article', '--json', '--yes'],
      { from: 'user' },
    );
    expect(read()).toEqual({ resourceId: 'new-resource', name: 'alice/article', typeCode: 'RT003001' });
  });

  for (const rows of [[], [{ itemId: 'i', resourceId: 'r', itemTitle: 'A\tB\n', sortId: 1 }]]) {
    it(`目录JSON保留字段原值，条数${rows.length}`, async () => {
      vi.spyOn(items, 'listCollectionDraftItems').mockResolvedValue(rows);
      const read = output();
      await createCollectionItemCommand().parseAsync(['list', '--resource', 'id:collection', '--json'], {
        from: 'user',
      });
      expect(read()).toEqual(rows);
    });
  }
});

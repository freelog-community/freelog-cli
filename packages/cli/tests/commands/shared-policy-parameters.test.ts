import { describe, expect, it, vi } from 'vitest';
import { readTemplateParameter, templateInputs } from '../../src/commands/shared/policyTemplateParameters';
import { policyTemplatePage } from '../../src/domain/policy/templateCatalog';
import type { PolicyTemplate, TemplateValue } from '../../src/domain/policy/template';

describe('主体共用模板编辑能力，保留原交互协议', () => {
  const field: PolicyTemplate['fields'][number] = {
    slot: 1,
    fieldId: 'choice',
    type: 'select',
    options: [
      { label: '是', value: true },
      { label: '否', value: false },
    ],
  };
  it('作者保留定义值类型及默认通道，展品保留字符串与stderr', async () => {
    const prompts = { askInput: vi.fn(), selectQuestion: vi.fn(async () => 'false') };
    expect(
      await readTemplateParameter(field, prompts, {
        message: '参数 [1]',
        optionLabel: (item) => `${item.label} (${item.value})`,
        selectionValue: 'definition',
      }),
    ).toBe(false);
    expect(prompts.selectQuestion).toHaveBeenLastCalledWith(
      '参数 [1]',
      [
        { name: '是 (true)', value: 'true' },
        { name: '否 (false)', value: 'false' },
      ],
      undefined,
    );
    expect(
      await readTemplateParameter(field, prompts, {
        message: '参数[1]',
        optionLabel: (item) => item.label,
        selectionValue: 'input',
        channel: 'stderr',
      }),
    ).toBe('false');
    expect(prompts.selectQuestion).toHaveBeenLastCalledWith(
      '参数[1]',
      [
        { name: '是', value: 'true' },
        { name: '否', value: 'false' },
      ],
      'stderr',
    );
    expect(prompts.askInput).not.toHaveBeenCalled();
  });
  it.each(['number', 'datetime'] as const)('保留%s的非法中间输入，到原提交时机再校验', async (type) => {
    const prompts = { askInput: vi.fn(async () => 'not-yet-valid'), selectQuestion: vi.fn() };
    expect(
      await readTemplateParameter({ ...field, type }, prompts, {
        message: '原提示',
        optionLabel: (item) => item.label,
        selectionValue: 'input',
        channel: 'stderr',
      }),
    ).toBe('not-yet-valid');
    expect(prompts.askInput).toHaveBeenCalledWith('原提示', 'stderr');
    expect(prompts.selectQuestion).not.toHaveBeenCalled();
  });
  it('槽位保持编辑顺序且false/0不丢失', () => {
    expect(
      templateInputs(
        new Map<number, TemplateValue>([
          [2, false],
          [1, 0],
        ]),
      ),
    ).toEqual([
      { slot: 2, value: 'false' },
      { slot: 1, value: '0' },
    ]);
  });
  it('同一快照保留作者20及展品50条边界，空列表有一页', () => {
    const templates = Array.from({ length: 51 }, (_, index) => ({ id: String(index) }) as PolicyTemplate);
    expect(policyTemplatePage(templates, 2).items.map((x) => x.id)).toEqual(
      Array.from({ length: 20 }, (_, i) => String(i + 20)),
    );
    expect(policyTemplatePage(templates, 2, 50)).toMatchObject({
      pageCount: 2,
      total: 51,
      items: [{ id: '50' }],
      hasNext: false,
      hasPrevious: true,
    });
    expect(policyTemplatePage([], 1, 50)).toMatchObject({
      pageCount: 1,
      items: [],
      hasPrevious: false,
      hasNext: false,
    });
    expect(() => policyTemplatePage(templates, 3, 50)).toThrowError(
      expect.objectContaining({ code: 'POLICY_TEMPLATE_PAGE' }),
    );
  });
});

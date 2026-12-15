import { describe, expect, it, vi } from 'vitest';
import { preparePolicyWithSettlement } from '../../../src/domain/policy/settlement';
import { ApiResponseError } from '../../../src/platform/api';
import {
  normalizePolicyTemplate,
  parseTemplateParam,
  renderTemplateReport,
  resolveTemplateValues,
  templateJson,
  compilePolicyTemplate,
  policyHasPaymentEvent,
} from '../../../src/domain/policy/template';

describe('平台支付事件标记与模板绑定', () => {
  it.each(['contract.TransactionEvent', 'Event.Transaction.Pay(0.1, 1)', 'Event.Transaction.PayForRank(1, 2)'])(
    '%s按Console标记识别，不需要自写DSL解析器',
    (text) => {
      expect(policyHasPaymentEvent(text)).toBe(true);
    },
  );
  it('付费字样、金额参数不替代平台正文；收费类别变化使指纹变化', () => {
    const raw = rawTemplate();
    const free = normalizePolicyTemplate(raw);
    const paid = normalizePolicyTemplate({ ...raw, policyText: 'Event.Transaction.Pay(0.1, 1)' });
    expect(free.requiresSettlement).toBe(false);
    expect(paid.requiresSettlement).toBe(true);
    expect(paid.fingerprint).not.toBe(free.fingerprint);
    expect(policyHasPaymentEvent(undefined)).toBe(false);
  });
  it('收费参数本地不合法时不查结算，也不编译/翻译', async () => {
    const template = normalizePolicyTemplate({ ...rawTemplate(), policyText: 'Event.Transaction.Pay(1, 1)' });
    const reCompile = vi.fn(),
      translate = vi.fn(),
      withdrawStatus = vi.fn();
    await expect(
      preparePolicyWithSettlement(
        {
          template,
          params: [
            { slot: 1, value: '0' },
            { slot: 2, value: '30' },
            { slot: 3, value: 'day' },
          ],
          requireEveryParam: true,
          reCompile,
          translate,
        },
        { ownerId: 7, accountType: 1, withdrawStatus },
      ),
    ).rejects.toMatchObject({ code: 'POLICY_TEMPLATE_PARAM_INVALID' });
    expect(withdrawStatus).not.toHaveBeenCalled();
    expect(reCompile).not.toHaveBeenCalled();
    expect(translate).not.toHaveBeenCalled();
  });
});

function rawTemplate() {
  return {
    _id: 'template-paid',
    title: '按时长授权',
    compileType: 'normal',
    policyText: 'FOR PUBLIC\nInitial[active]:\n  terminate',
    policyReport: '支付 ${price} 元，可使用 ${duration} ${unit}。',
    policyReportText: '按金额与时长授权',
    policyReportUiTemplate: [
      { id: 'price', uiSectionType: 'number', uiSectionDefaultValue: 9.9 },
      { id: 'duration', uiSectionType: 'number', uiSectionDefaultValue: 30 },
      {
        id: 'unit',
        uiSectionType: 'select',
        uiSectionDefaultValue: 'day',
        selectOptions: [
          { value: 'day', label: '天' },
          { value: 'month', label: '月' },
        ],
      },
    ],
  };
}

describe('参数化策略模板描述符', () => {
  it('保留字段顺序作为槽位，渲染可读说明且 JSON 不泄露内部 field id 或 DSL', () => {
    const template = normalizePolicyTemplate(rawTemplate());
    expect(template.fields.map((field) => field.slot)).toEqual([1, 2, 3]);
    expect(
      renderTemplateReport(
        template,
        new Map<number, string | number>([
          [1, 10],
          [2, 7],
          [3, 'month'],
        ]),
      ),
    ).toBe('支付 [1: 10] 元，可使用 [2: 7] [3: 月]。');
    const json = JSON.stringify(templateJson(template));
    expect(json).toContain('"slot":1');
    expect(json).not.toContain('fieldId');
    expect(json).not.toContain('policyText');
  });

  it('指纹只约束表单编号；模板正文缺失不阻断模板目录', () => {
    const original = rawTemplate();
    const changed = { ...original, policyText: `${original.policyText}\n  // changed` };
    expect(normalizePolicyTemplate(changed).fingerprint).toBe(normalizePolicyTemplate(original).fingerprint);
    expect(normalizePolicyTemplate({ ...original, policyText: undefined }).fields).toHaveLength(3);
    expect(
      normalizePolicyTemplate({ ...original, policyReport: '改为支付 ${price} 元，可使用 ${duration} ${unit}。' })
        .fingerprint,
    ).not.toBe(normalizePolicyTemplate(original).fingerprint);
  });

  it('number 只接受普通十进制，不接受十六进制或科学计数法', () => {
    const template = normalizePolicyTemplate(rawTemplate());
    for (const value of ['0x10', '1e2', 'Infinity']) {
      expect(() =>
        resolveTemplateValues(
          template,
          [
            { slot: 1, value },
            { slot: 2, value: '7' },
            { slot: 3, value: 'day' },
          ],
          true,
        ),
      ).toThrow(/十进制数字/);
    }
  });

  it('脚本参数必须完整且 select 只能使用 value', () => {
    const template = normalizePolicyTemplate(rawTemplate());
    expect(() => resolveTemplateValues(template, [{ slot: 1, value: '10' }], true)).toThrow(/每个参数/);
    expect(() =>
      resolveTemplateValues(
        template,
        [
          { slot: 1, value: '10' },
          { slot: 2, value: '7' },
          { slot: 3, value: '月' },
        ],
        true,
      ),
    ).toThrow(/option|value/);
    expect(
      resolveTemplateValues(
        template,
        [
          { slot: 1, value: '10' },
          { slot: 2, value: '7' },
          { slot: 3, value: 'month' },
        ],
        true,
      ).get(3),
    ).toBe('month');
  });

  it('复用 Console 的金额与相对时长数字约束', () => {
    const template = normalizePolicyTemplate({
      ...rawTemplate(),
      policyReport: '授权 ${time.Relative} 天',
      policyReportUiTemplate: [{ id: 'time.Relative', uiSectionType: 'number', uiSectionDefaultValue: 1 }],
    });
    expect(() => resolveTemplateValues(template, [{ slot: 1, value: '0.5' }], true)).toThrow(/不能小于/);
    expect(() => resolveTemplateValues(template, [{ slot: 1, value: '1.1' }], true)).toThrow(/最多保留 0 位/);
    expect(resolveTemplateValues(template, [{ slot: 1, value: '2' }], true).get(1)).toBe(2);
  });

  it('保留平台内置说明变量，但拒绝看不见的 UI 字段和未知 UI 类型', () => {
    const reserved = normalizePolicyTemplate({
      ...rawTemplate(),
      policyReport: '支付 ${price}，${internal} 由平台处理。',
      policyReportUiTemplate: [{ id: 'price', uiSectionType: 'number', uiSectionDefaultValue: 9.9 }],
    });
    expect(renderTemplateReport(reserved, new Map([[1, 10]]))).toContain('[平台内置参数]');
    expect(() => normalizePolicyTemplate({ ...rawTemplate(), policyReport: '没有可编辑参数' })).toThrow(/未出现在说明/);
    expect(() =>
      normalizePolicyTemplate({
        ...rawTemplate(),
        policyReportUiTemplate: [{ id: 'price', uiSectionType: 'text', uiSectionDefaultValue: 'x' }],
      }),
    ).toThrow(/不受支持/);
  });

  it('兼容 Console 的带引号默认值，并严格拒绝不存在的日期', () => {
    const selected = normalizePolicyTemplate({
      ...rawTemplate(),
      policyReport: '使用 ${unit}',
      policyReportUiTemplate: [
        {
          id: 'unit',
          uiSectionType: 'select',
          uiSectionDefaultValue: '"day"',
          selectOptions: [{ value: 'day', label: '天' }],
        },
      ],
    });
    expect(selected.fields[0]?.defaultValue).toBe('day');
    const datetime = normalizePolicyTemplate({
      ...rawTemplate(),
      policyReport: '截至 ${deadline}',
      policyReportUiTemplate: [
        { id: 'deadline', uiSectionType: 'datetime', uiSectionDefaultValue: '2026-01-01 00:00' },
      ],
    });
    expect(() => resolveTemplateValues(datetime, [{ slot: 1, value: '2026-02-30 00:00' }], true)).toThrow(/有效日期/);
  });

  it('FLCLI-79 平台 dateTime 与 datetime 生成相同的用户字段及模板指纹', () => {
    const fieldId = 'Initial.Event.Time.Schedule.dateTime';
    const input = (uiSectionType: string) => ({
      ...rawTemplate(),
      policyReport: '截至 ${Initial.Event.Time.Schedule.dateTime}，之后支付 ${price} 元。',
      policyReportUiTemplate: [
        { id: fieldId, uiSectionType, uiSectionDefaultValue: '2026-12-01 09:00' },
        { id: 'price', uiSectionType: 'number', uiSectionDefaultValue: 9.9 },
      ],
    });

    const template = normalizePolicyTemplate(input('dateTime'));
    expect(template.fields[0]).toMatchObject({ fieldId, slot: 1, type: 'datetime' });
    expect(templateJson(template).parameters).toMatchObject([
      { slot: 1, type: 'datetime', defaultValue: '2026-12-01 09:00' },
      { slot: 2, type: 'number', defaultValue: 9.9 },
    ]);
    expect(template.fingerprint).toMatch(/^[a-f\d]{64}$/u);
    expect(template.fingerprint).toBe(normalizePolicyTemplate(input('datetime')).fingerprint);
    expect(() => normalizePolicyTemplate(input('DATETIME'))).toThrow(/不受支持/);
  });

  it('保留 Console 也会要求编辑的无效默认值模板，而不是让整个目录不可用', () => {
    const template = normalizePolicyTemplate({
      ...rawTemplate(),
      policyReport: '支付 ${price} 元',
      policyReportUiTemplate: [{ id: 'price', uiSectionType: 'number', uiSectionDefaultValue: 0 }],
    });
    expect(template.fields[0]?.defaultValue).toBeUndefined();
    expect(templateJson(template).parameters).toEqual([
      {
        slot: 1,
        type: 'number',
        required: true,
        numberRule: { min: 0.01, precision: 2 },
        options: [],
      },
    ]);
    expect(renderTemplateReport(template, new Map())).toContain('[1: 未填写]');
    expect(() => resolveTemplateValues(template, [], false)).toThrow(/没有可用默认值/);
    expect(resolveTemplateValues(template, [{ slot: 1, value: '1' }], false).get(1)).toBe(1);
  });

  it('重复 --param 在命令行解析后仍由领域层拒绝，值可保留等号', () => {
    expect(parseTemplateParam('2=a=b')).toEqual({ slot: 2, value: 'a=b' });
    expect(() => parseTemplateParam('2=')).toThrow(/格式/);
  });

  it('将平台编译失败转为稳定的 CLI 错误，而不泄露未捕获异常栈', async () => {
    const template = normalizePolicyTemplate({
      ...rawTemplate(),
      policyReport: '永久授权',
      policyReportUiTemplate: [],
    });
    await expect(
      compilePolicyTemplate({
        template,
        params: [],
        requireEveryParam: true,
        reCompile: async () => {
          throw new ApiResponseError(
            'private diagnostic',
            { ret: 0, errCode: 1, msg: '编译结果存在错误', data: null },
            1,
          );
        },
        translate: async () => ({ ret: 0, errCode: 0, data: '不会调用' }),
      }),
    ).rejects.toMatchObject({ code: 'POLICY_TEMPLATE_COMPILE_FAILED', message: '策略模板编译失败：编译结果存在错误' });
  });

  it('按 Console 协议将编译正文规整并 Base64 编码后才请求翻译', async () => {
    const template = normalizePolicyTemplate({
      ...rawTemplate(),
      policyReport: '永久授权',
      policyReportUiTemplate: [],
    });
    let translationRequest: { policyText: string; compileType: string } | undefined;
    await compilePolicyTemplate({
      template,
      params: [],
      requireEveryParam: true,
      reCompile: async () => ({ ret: 0, errCode: 0, data: { policyTextNew: 'FOR PUBLIC\r\n\tInitial:\n terminate' } }),
      translate: async (input) => {
        translationRequest = input;
        return { ret: 0, errCode: 0, data: '永久授权' };
      },
    });
    expect(translationRequest).toEqual({
      policyText: Buffer.from('FOR PUBLIC \n Initial:\n terminate', 'utf8').toString('base64'),
      compileType: 'normal',
    });
  });

  it('不改写平台编译产物中的 DSL 或字符串字面量', async () => {
    const template = normalizePolicyTemplate({
      ...rawTemplate(),
      policyReport: '永久授权',
      policyReportUiTemplate: [],
    });
    const source =
      '\n\tFOR PUBLIC\r\nInitial[active]:\n  output(" for  public initial https://example.test/%2F ")\r\n  ';
    const prepared = await compilePolicyTemplate({
      template,
      params: [],
      requireEveryParam: true,
      reCompile: async () => ({ ret: 0, errCode: 0, data: { policyTextNew: source } }),
      translate: async () => ({ ret: 0, errCode: 0, data: '永久授权' }),
    });
    expect(prepared.policyText).toBe(source);
  });
});

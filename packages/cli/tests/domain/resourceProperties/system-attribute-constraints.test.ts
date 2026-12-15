import { describe, expect, it } from 'vitest';
import {
  assertSystemAttributeValue,
  describeSystemAttributeValue,
  type SystemAttribute,
} from '../../../src/domain/resourceProperties/systemAttributes';

const attribute = (format: number, contentRule: unknown = {}): SystemAttribute => ({
  key: 'system-field',
  name: '系统字段',
  insertMode: 2,
  definition: { key: 'system-field', format, contentRule, privateExtension: 'SYNTHETIC_PRIVATE_DEFINITION' },
});

describe('系统属性有效约束公开描述与现有合法域', () => {
  it.each([
    [
      4,
      {
        kind: 'date',
        emptyString: 'clear',
        syntax: 'YYYY-MM-DD',
        calendar: 'gregorian',
        startDate: '1000-01-01',
        limitDate: '9999-12-31',
        inclusive: true,
      },
    ],
    [
      5,
      {
        kind: 'dateTime',
        emptyString: 'clear',
        syntax: 'YYYY-MM-DD HH:mm:ss',
        calendar: 'gregorian',
        startDateTime: '1000-01-01 00:00:00',
        limitDateTime: '9999-12-31 23:59:59',
        inclusive: true,
      },
    ],
    [
      6,
      {
        kind: 'singleLineText',
        emptyString: 'clear',
        lengthUnit: 'utf16-code-units',
        minLength: 0,
        maxLength: 140,
        allowLineBreaks: false,
      },
    ],
    [
      7,
      {
        kind: 'multiLineText',
        emptyString: 'clear',
        lengthUnit: 'utf16-code-units',
        minLength: 0,
        maxLength: 140,
        allowLineBreaks: true,
      },
    ],
    [
      8,
      {
        kind: 'integer',
        emptyString: 'clear',
        pattern: '^-?\\d+$',
        finite: true,
        safeInteger: true,
        min: -9007199254740991,
        max: 9007199254740991,
        absoluteLimit: 99999999999,
        inclusive: true,
      },
    ],
    [
      9,
      {
        kind: 'decimal',
        emptyString: 'clear',
        pattern: '^-?\\d+(?:\\.\\d+)?$',
        finite: true,
        minDecimal: -9007199254740991,
        maxDecimal: 9007199254740991,
        precision: 9007199254740991,
        comparison: 'exact-decimal',
        inclusive: true,
      },
    ],
    [10, { kind: 'enum', emptyString: 'clear', allowedElements: [] }],
  ] as const)('格式 %s 的空规则描述包含独立固定预期的全部有效默认值', (format, constraints) => {
    for (const contentRule of [{}, '', null, undefined, '{}']) {
      expect(describeSystemAttributeValue(attribute(format, contentRule))).toEqual({
        format,
        inputType: 'string',
        nullable: true,
        constraints,
      });
    }
  });

  it.each([
    [6, { maxLength: 0 }, { minLength: 0, maxLength: 0 }],
    [8, { min: 0, max: 0 }, { min: 0, max: 0 }],
    [9, { minDecimal: 0, maxDecimal: 0, precision: 0 }, { minDecimal: 0, maxDecimal: 0, precision: 0 }],
  ] as const)('格式 %s 保留显式0约束，清空仍合法且非零值被拒绝', (format, rules, expected) => {
    const field = attribute(format, rules);
    expect(describeSystemAttributeValue(field).constraints).toMatchObject(expected);
    expect(() => assertSystemAttributeValue(field, '')).not.toThrow();
    expect(() => assertSystemAttributeValue(field, '1')).toThrowError(
      expect.objectContaining({ code: 'ATTR_SYSTEM_VALUE' }),
    );
  });

  it('整数保留配置区间及单独hard limit，不把无非空交集降级为坏规则', () => {
    const field = attribute(8, { min: 100000000000, max: 100000000001 });
    expect(describeSystemAttributeValue(field).constraints).toMatchObject({
      min: 100000000000,
      max: 100000000001,
      absoluteLimit: 99999999999,
    });
    expect(() => assertSystemAttributeValue(field, '')).not.toThrow();
    for (const value of ['99999999999', '100000000000', '100000000001'])
      expect(() => assertSystemAttributeValue(field, value)).toThrowError(
        expect.objectContaining({ code: 'ATTR_SYSTEM_VALUE' }),
      );
  });

  it('整数原有小数边界、前导零、负零仍按原合法域判定', () => {
    const field = attribute(8, { min: -0.5, max: 1.5 });
    expect(describeSystemAttributeValue(field).constraints).toMatchObject({ min: -0.5, max: 1.5 });
    for (const value of ['-0', '0000', '0001']) expect(() => assertSystemAttributeValue(field, value)).not.toThrow();
    for (const value of ['-1', '2', '1.0', '+1', '1e0', ' 1'])
      expect(() => assertSystemAttributeValue(field, value)).toThrow();
  });

  it('显式早于默认下限的合法日期不被默认1000年收紧，真实日历仍严格', () => {
    const field = attribute(4, { startDate: '0001-01-01', limitDate: '0004-02-29' });
    expect(describeSystemAttributeValue(field).constraints).toMatchObject({
      startDate: '0001-01-01',
      limitDate: '0004-02-29',
    });
    for (const value of ['0001-01-01', '0004-02-29'])
      expect(() => assertSystemAttributeValue(field, value)).not.toThrow();
    for (const value of ['0000-01-01', '0003-02-29', '0004-03-01'])
      expect(() => assertSystemAttributeValue(field, value)).toThrow();
  });

  it('文本长度明确使用UTF16 code units，单行拒绝CR/LF，多行接受', () => {
    const field = attribute(6, { minLength: 2, maxLength: 2 });
    expect(describeSystemAttributeValue(field).constraints).toMatchObject({ lengthUnit: 'utf16-code-units' });
    expect(() => assertSystemAttributeValue(field, '😀')).not.toThrow();
    expect(() => assertSystemAttributeValue(field, '😀a')).toThrow();
    expect(() => assertSystemAttributeValue(field, 'a\r')).toThrow();
    expect(() => assertSystemAttributeValue(attribute(7, { maxLength: 2 }), 'a\n')).not.toThrow();
  });

  it('精确小数边界及精度不依赖浮点舍入，字符串不被改写', () => {
    const field = attribute(9, { minDecimal: 1, maxDecimal: 1, precision: 18 });
    expect(describeSystemAttributeValue(field).constraints).toMatchObject({
      comparison: 'exact-decimal',
      precision: 18,
    });
    for (const value of ['1', '0001.000', '1.000000000000000000'])
      expect(() => assertSystemAttributeValue(field, value)).not.toThrow();
    for (const value of ['1.000000000000000001', '0.999999999999999999', '1.0000000000000000000', '1e0'])
      expect(() => assertSystemAttributeValue(field, value)).toThrow();
  });

  it('枚举只复制原始顺序及字符串，缺项为[]，不重排、去重或共享引用', () => {
    const allowedElements = [' first ', 'First', 'First', ''];
    const field = attribute(10, { allowedElements, privateRule: 'SYNTHETIC_PRIVATE_RULE' });
    const before = structuredClone(field);
    const description = describeSystemAttributeValue(field);
    expect(description.constraints).toEqual({
      kind: 'enum',
      emptyString: 'clear',
      allowedElements: [' first ', 'First', 'First', ''],
    });
    if (description.constraints.kind !== 'enum') throw new Error('Expected enum description');
    description.constraints.allowedElements.push('new');
    expect(field).toEqual(before);
    expect(() => assertSystemAttributeValue(field, 'new')).toThrow();
    expect(() => assertSystemAttributeValue(field, ' first ')).not.toThrow();
    expect(() => assertSystemAttributeValue(attribute(10), '')).not.toThrow();
    expect(() => assertSystemAttributeValue(attribute(10), 'anything')).toThrow();
    expect(JSON.stringify(describeSystemAttributeValue(field))).not.toContain('SYNTHETIC_PRIVATE');
  });

  it.each([
    [4, { startDate: '2024-02-30' }],
    [5, { limitDateTime: '2024-02-29 24:00:00' }],
    [6, { maxLength: -1 }],
    [7, { minLength: 1.5 }],
    [8, { min: 2, max: 1 }],
    [9, { precision: -1 }],
    [10, { allowedElements: [1] }],
    [6, ' '],
    [6, '[]'],
  ])('损坏规则format %s在描述及清空前均拒绝 %#', (format, contentRule) => {
    const field = attribute(format as number, contentRule);
    expect(() => describeSystemAttributeValue(field)).toThrowError(
      expect.objectContaining({ code: 'ATTR_SYSTEM_LOAD' }),
    );
    expect(() => assertSystemAttributeValue(field, '')).toThrowError(
      expect.objectContaining({ code: 'ATTR_SYSTEM_LOAD' }),
    );
  });

  it.each([3, 11])('未知格式%s不能描述为无约束', (format) => {
    expect(() => describeSystemAttributeValue(attribute(format))).toThrowError(
      expect.objectContaining({ code: 'ATTR_SYSTEM_READONLY' }),
    );
  });
});

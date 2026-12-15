import { describe, expect, it, vi } from 'vitest';
import {
  assertSystemAttributeValue,
  describeSystemAttributeValue,
  loadSystemAttributes,
} from '../../../src/domain/resourceProperties/systemAttributes';

describe('共享系统属性保持原平台规则与用户值边界', () => {
  it('JSON对象字符串解析后仍执行精确枚举，不修改原定义与分析结果', async () => {
    const definition = Object.freeze({
      key: 'cadence',
      format: 10,
      contentRule: '{"allowedElements":["每周","每月"]}',
    });
    const analysis = Object.freeze({ metaInfoArray: [{ key: 'cadence', name: '频率', insertMode: 2 }] });
    const getAttrsInfoByKey = vi.fn(async () => ({ ret: 0, errCode: 0, data: definition }));
    const fields = await loadSystemAttributes({ typeCode: 'RT003012', analysis, apis: { getAttrsInfoByKey } });
    expect(getAttrsInfoByKey).toHaveBeenCalledExactlyOnceWith({ key: 'cadence' });
    expect(describeSystemAttributeValue(fields[0]!)).toEqual({
      format: 10,
      inputType: 'string',
      nullable: true,
      constraints: { kind: 'enum', emptyString: 'clear', allowedElements: ['每周', '每月'] },
    });
    expect(() => assertSystemAttributeValue(fields[0]!, '每周')).not.toThrow();
    expect(() => assertSystemAttributeValue(fields[0]!, '')).not.toThrow();
    expect(() => assertSystemAttributeValue(fields[0]!, '每年')).toThrowError(
      expect.objectContaining({ code: 'ATTR_SYSTEM_VALUE' }),
    );
    expect(definition.contentRule).toBe('{"allowedElements":["每周","每月"]}');
    expect(analysis).toEqual({ metaInfoArray: [{ key: 'cadence', name: '频率', insertMode: 2 }] });
  });

  it('无约束和零长度不同；坏规则不会降级为空规则', async () => {
    for (const [contentRule, accepts] of [
      ['', true],
      [null, true],
      ['{"maxLength":0}', false],
    ] as const) {
      const fields = await loadSystemAttributes({
        typeCode: 'RT001',
        analysis: { metaInfoArray: [{ key: 'author', insertMode: 2 }] },
        apis: {
          getAttrsInfoByKey: async () => ({ ret: 0, errCode: 0, data: { key: 'author', format: 6, contentRule } }),
        },
      });
      if (accepts) expect(() => assertSystemAttributeValue(fields[0]!, '张三')).not.toThrow();
      else
        expect(() => assertSystemAttributeValue(fields[0]!, '张三')).toThrowError(
          expect.objectContaining({ code: 'ATTR_SYSTEM_VALUE' }),
        );
    }
    await expect(
      loadSystemAttributes({
        typeCode: 'RT001',
        analysis: { metaInfoArray: [{ key: 'author', insertMode: 2 }] },
        apis: {
          getAttrsInfoByKey: async () => ({
            ret: 0,
            errCode: 0,
            data: { key: 'author', format: 6, contentRule: 'INVALID_SYNTHETIC_RULE' },
          }),
        },
      }),
    ).rejects.toMatchObject({ code: 'ATTR_SYSTEM_LOAD' });
  });
});

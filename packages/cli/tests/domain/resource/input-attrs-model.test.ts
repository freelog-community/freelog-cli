import { describe, expect, it } from 'vitest';
import { reconcileInputAttrs, restoreVersionInputAttrs } from '../../../src/domain/resource/version/inputAttrs';

describe('单资源inputAttrs继承与对账仍由版本工作稿负责', () => {
  it('仅从可编辑系统字段valueDisplay恢复，不认请求字段value或平台原始属性', () => {
    expect(
      restoreVersionInputAttrs({
        systemPropertyDescriptors: [
          { key: 'author', insertMode: 2, valueDisplay: '甲', value: '不能读取' },
          { key: 'width', insertMode: 0, valueDisplay: '200' },
          { key: 'empty', insertMode: 2 },
        ],
      }),
    ).toEqual([
      { key: 'author', value: '甲' },
      { key: 'empty', value: '' },
    ]);
    expect(restoreVersionInputAttrs(null)).toEqual([]);
  });

  it('当前值优先，消失或不合法项保留为待复核，合法孤儿恢复且不改传入数组', () => {
    const input = {
      inputAttrs: [
        { key: 'author', value: '当前' },
        { key: 'gone', value: '保留' },
        { key: 'count', value: '非数字' },
      ],
      orphanedInputAttrs: [
        { key: 'author', value: '旧值' },
        { key: 'restored', value: '已恢复' },
      ],
      attributes: [
        { key: 'author', name: '作者', insertMode: 2, definition: { format: 6, contentRule: {} } },
        { key: 'count', name: '数量', insertMode: 2, definition: { format: 8, contentRule: {} } },
        { key: 'restored', name: '恢复', insertMode: 2, definition: { format: 6, contentRule: {} } },
      ],
    };
    const before = structuredClone(input);
    expect(reconcileInputAttrs(input)).toEqual({
      inputAttrs: [
        { key: 'author', value: '当前' },
        { key: 'restored', value: '已恢复' },
      ],
      orphanedInputAttrs: [
        { key: 'gone', value: '保留' },
        { key: 'count', value: '非数字' },
      ],
    });
    expect(input).toEqual(before);
  });
});

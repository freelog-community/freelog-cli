import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  readAutoCollectRule,
  setAutoCollectRule,
  toggleAutoCollectRule,
} from '../../../../src/domain/exhibit/collection/autoCollect';
import { useExhibitEditWorkspace, editOk } from '../exhibit-edit-fixture';
import { featuresFixture } from './collection-features-fixture';

let cwd: string, homeDir: string;
useExhibitEditWorkspace((value) => {
  ({ cwd, homeDir } = value);
});
const input = () => ({ cwd, homeDir, yes: true, collectionId: 'collection' });
const titleRule = {
  conditionType: 2,
  filterConditions: [{ key: 'presentableTitle', limitOperatorType: 'INCLUDES', value: '游戏' }],
};
function file(value: unknown, bom = false) {
  const target = path.join(cwd, 'rule.json');
  writeFileSync(target, `${bom ? '\uFEFF' : ''}${JSON.stringify(value)}`);
  return target;
}

describe('EC06 节点合集自动收录', () => {
  it('null明确未配置，不能凭空on/off；BOM完整意图保存后停用保留条件', async () => {
    const f = featuresFixture();
    expect(await readAutoCollectRule({ ...input(), apis: f.apis })).toEqual({
      collectionId: 'collection',
      nodeId: 12,
      rule: null,
      configured: false,
    });
    await expect(toggleAutoCollectRule({ ...input(), apis: f.apis, enabled: true })).rejects.toMatchObject({
      code: 'EXHIBIT_COLLECTION_RULE_REQUIRED',
    });
    await setAutoCollectRule({ ...input(), apis: f.apis, file: file(titleRule, true) });
    expect(f.setCollectRule).toHaveBeenNthCalledWith(1, { presentableId: 'collection', status: 1, ...titleRule });
    await toggleAutoCollectRule({ ...input(), apis: f.apis, enabled: false });
    expect(f.rule()).toEqual({ status: 0, ...titleRule });
  });
  it.each([
    { ...titleRule, status: 1 },
    { ...titleRule, conditionType: 0 },
    { ...titleRule, filterConditions: [] },
    { ...titleRule, filterConditions: [{ key: 'presentableTitle', limitOperatorType: 'EQUAL', value: 'x' }] },
    { ...titleRule, filterConditions: [{ key: 'authIdentity', limitOperatorType: 'INCLUDES', value: 'x'.repeat(61) }] },
    {
      ...titleRule,
      filterConditions: [{ key: 'presentableTitle', limitOperatorType: 'INCLUDES', value: 'x'.repeat(101) }],
    },
    { ...titleRule, filterConditions: [{ key: 'resourceTypeCode', limitOperatorType: 'INCLUDES', value: 'RT006' }] },
  ])('非法字段/operator/长度/空条件零保存 %#', async (value) => {
    const f = featuresFixture();
    await expect(setAutoCollectRule({ ...input(), apis: f.apis, file: file(value) })).rejects.toMatchObject({
      code: 'EXHIBIT_COLLECTION_RULE_INVALID',
    });
    expect(f.setCollectRule).not.toHaveBeenCalled();
  });
  it('类型等于需要启用的普通叶子，开启复验；停用旧规则不依赖旧类型仍启用', async () => {
    const f = featuresFixture();
    const rule = {
      conditionType: 1,
      filterConditions: [{ key: 'resourceTypeCode', limitOperatorType: 'EQUAL', value: 'RT006' }],
    };
    f.getTypeInfo.mockResolvedValueOnce(
      editOk({ code: 'RT006', name: '图片合集', subjectType: [5], status: 1, isTerminate: true }),
    );
    await expect(setAutoCollectRule({ ...input(), apis: f.apis, file: file(rule) })).rejects.toMatchObject({
      code: 'TYPE_NOT_LEAF',
    });
    expect(f.setCollectRule).not.toHaveBeenCalled();
    f.setRule({ status: 1, ...rule });
    f.getTypeInfo.mockClear();
    await toggleAutoCollectRule({ ...input(), apis: f.apis, enabled: false });
    expect(f.getTypeInfo).not.toHaveBeenCalled();
    expect(f.rule()).toEqual({ status: 0, ...rule });
  });
  it('读取投影忽略服务端元数据，写意图仍不能夹带元数据', async () => {
    const f = featuresFixture();
    f.setRule({
      ...titleRule,
      status: 1,
      _id: 'server-rule',
      filterConditions: [{ ...titleRule.filterConditions[0], _id: 'server-condition' }],
    });
    expect((await readAutoCollectRule({ ...input(), apis: f.apis })).rule).toEqual({ ...titleRule, status: 1 });
    await expect(
      setAutoCollectRule({
        ...input(),
        apis: f.apis,
        file: file({ ...titleRule, filterConditions: [{ ...titleRule.filterConditions[0], _id: 'not-writable' }] }),
      }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_COLLECTION_RULE_INVALID' });
    expect(f.setCollectRule).not.toHaveBeenCalled();
  });
  it('确认期间规则变化不能用旧条件覆盖新规则', async () => {
    const f = featuresFixture();
    f.setRule({ status: 1, ...titleRule });
    await expect(
      toggleAutoCollectRule({
        ...input(),
        apis: f.apis,
        enabled: false,
        prompts: {
          isInteractive: () => true,
          askInput: async () => '',
          selectQuestion: async () => '',
          selectMany: async () => [],
          confirmQuestion: async () => true,
          confirmDestructive: async () => true,
          confirmWrite: async () => {
            f.setRule({
              status: 1,
              conditionType: 1,
              filterConditions: [{ key: 'authIdentity', limitOperatorType: 'ENDS_WITH', value: 'new' }],
            });
            return '';
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'EXHIBIT_COLLECTION_CHANGED' });
    expect(f.setCollectRule).not.toHaveBeenCalled();
  });
});

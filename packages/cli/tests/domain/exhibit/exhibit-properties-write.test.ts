import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { readExhibitProperties, setExhibitProperties } from '../../../src/domain/exhibit/properties';
import { headlessPrompts } from '../../../src/core/headlessInteraction';
import { listRemoteOperations } from '../../../src/local/remoteOperations';
import { editFixture, useExhibitEditWorkspace } from './exhibit-edit-fixture';

describe('展品options/custom完整文件保存', () => {
  let cwd: string, homeDir: string;
  useExhibitEditWorkspace((workspace) => ({ cwd, homeDir } = workspace));
  const input = () => ({ cwd, homeDir, exhibitId: 'edit-exhibit', yes: true });
  const scope = () => ({ env: 'test' as const, userId: 7, homeDir });
  function file(value: unknown) {
    const location = path.join(homeDir, 'explicit-properties.json');
    writeFileSync(location, JSON.stringify(value));
    return location;
  }

  it.each([1, 4] as const)('来源主体%s整表仅覆盖指定options、完整custom并保留readonly旧行', async (subjectType) => {
    const f = editFixture();
    f.patch({ subjectType });
    const before = f.state();
    const location = file({
      options: [{ key: 'options_layout', value: 'grid' }],
      custom: [{ key: 'Note', name: '展品说明', value: '', remark: '自定义' }],
    });
    expect(await setExhibitProperties({ ...input(), apis: f.apis, file: location })).toMatchObject({ changed: true });
    expect(f.updateRewriteProperty).toHaveBeenCalledExactlyOnceWith({
      presentableId: 'edit-exhibit',
      rewriteProperty: [
        { key: 'Author', name: '旧作者覆盖', value: '历史作者', remark: '保留旧行' },
        { key: 'Note', name: '展品说明', value: '', remark: '自定义' },
        { key: 'options_layout', name: '布局', value: 'grid', remark: '' },
      ],
    });
    const after = await readExhibitProperties({ ...input(), apis: f.apis });
    expect(after.options.find((row) => row.key === 'options_caption')).toMatchObject({
      valueSource: 'default',
      effectiveValue: '来源说明',
    });
    expect(f.state()).toEqual({
      ...before,
      presentableRewriteProperty: [
        { key: 'Author', name: '旧作者覆盖', value: '历史作者', remark: '保留旧行' },
        { key: 'Note', name: '展品说明', value: '', remark: '自定义' },
        { key: 'options_layout', name: '布局', value: 'grid', remark: '' },
      ],
    });
    expect(f.updatePresentable).not.toHaveBeenCalled();
    expect(listRemoteOperations(scope())).toEqual([]);
  });

  it('显式空组删除可写覆盖/custom，readonly旧行不丢；show意图同值不再PUT', async () => {
    const f = editFixture();
    await setExhibitProperties({ ...input(), apis: f.apis, file: file({ options: [], custom: [] }) });
    expect(f.updateRewriteProperty).toHaveBeenCalledExactlyOnceWith({
      presentableId: 'edit-exhibit',
      rewriteProperty: [{ key: 'Author', name: '旧作者覆盖', value: '历史作者', remark: '保留旧行' }],
    });
    f.updateRewriteProperty.mockClear();
    const shown = await readExhibitProperties({ ...input(), apis: f.apis });
    expect(await setExhibitProperties({ ...input(), apis: f.apis, file: file(shown.intent) })).toMatchObject({
      changed: false,
    });
    expect(f.updateRewriteProperty).not.toHaveBeenCalled();
  });

  it('主题可写实际配置，自建合集仅有custom，不要求虚构来源', async () => {
    const theme = editFixture();
    theme.patch({ resourceInfo: { resourceId: 'edit-source', resourceTypeCode: 'RT001', resourceType: ['主题'] } });
    await setExhibitProperties({
      ...input(),
      apis: theme.apis,
      file: file({ options: [{ key: 'options_empty', value: '' }], custom: [] }),
    });
    expect(theme.updateRewriteProperty).toHaveBeenCalledOnce();
    const created = editFixture();
    created.patch({
      subjectType: 5,
      version: '',
      resourceInfo: {},
      resourceSystemPropertyDescriptors: [],
      resourceCustomPropertyDescriptors: [],
      presentableRewriteProperty: [],
    });
    await setExhibitProperties({
      ...input(),
      apis: created.apis,
      file: file({ options: [], custom: [{ key: 'Note', name: '说明', value: '自建合集值', remark: '' }] }),
    });
    expect(created.updateRewriteProperty).toHaveBeenCalledExactlyOnceWith({
      presentableId: 'edit-exhibit',
      rewriteProperty: [{ key: 'Note', name: '说明', value: '自建合集值', remark: '' }],
    });
  });

  it.each([
    { options: [] },
    { custom: [] },
    { options: [], custom: [], unexpected: true },
    { options: [{ key: 'options_layout', value: 'grid', name: '非法改名' }], custom: [] },
    { options: [], custom: [{ key: 'Note', name: '说明', value: '' }] },
    { options: null, custom: [] },
    { options: [], custom: [{ key: 'Note', name: '说明', value: 3, remark: '' }] },
    {
      options: [
        { key: 'options_layout', value: 'grid' },
        { key: 'options_layout', value: 'list' },
      ],
      custom: [],
    },
    { options: [{ key: 'Author', value: '不能覆盖只读' }], custom: [] },
    { options: [{ key: 'RetiredFlag', value: '旧键不能当配置' }], custom: [] },
    { options: [{ key: 'options_layout', value: '' }], custom: [] },
    { options: [{ key: 'options_layout', value: 'unknown' }], custom: [] },
    { options: [{ key: 'options_caption', value: 'x'.repeat(141) }], custom: [] },
  ])('缺组/越权/非法配置%o拒绝且无日志和PUT', async (intent) => {
    const f = editFixture();
    await expect(setExhibitProperties({ ...input(), apis: f.apis, file: file(intent) })).rejects.toThrow();
    expect(f.updateRewriteProperty).not.toHaveBeenCalled();
    expect(listRemoteOperations(scope())).toEqual([]);
  });

  it('select候选包含空串和精确空默认两条可达路径保留空串，不替换默认', async () => {
    const f = editFixture();
    const descriptors = f.state().resourceCustomPropertyDescriptors as Record<string, unknown>[];
    f.patch({
      resourceCustomPropertyDescriptors: descriptors.map((row) =>
        row.key === 'options_layout' ? { ...row, candidateItems: ['list', ''] } : row,
      ),
    });
    await setExhibitProperties({
      ...input(),
      apis: f.apis,
      file: file({
        options: [
          { key: 'options_layout', value: '' },
          { key: 'options_empty', value: '' },
        ],
        custom: [],
      }),
    });
    expect(f.updateRewriteProperty).toHaveBeenCalledWith({
      presentableId: 'edit-exhibit',
      rewriteProperty: [
        { key: 'Author', name: '旧作者覆盖', value: '历史作者', remark: '保留旧行' },
        { key: 'options_empty', name: '可空选择', value: '', remark: '' },
        { key: 'options_layout', name: '布局', value: '', remark: '' },
      ],
    });
  });

  it.each([
    { key: '1note', name: '说明', value: '', remark: '' },
    { key: 'x'.repeat(31), name: '说明', value: '', remark: '' },
    { key: 'Note', name: '', value: '', remark: '' },
    { key: 'Note', name: 'x'.repeat(51), value: '', remark: '' },
    { key: 'Note', name: '说明', value: 'x'.repeat(141), remark: '' },
    { key: 'Note', name: '说明', value: '', remark: 'x'.repeat(51) },
    { key: 'Author', name: '说明', value: '', remark: '' },
    { key: 'fileSize', name: '说明', value: '', remark: '' },
    { key: 'Note', name: '布局', value: '', remark: '' },
    { key: 'Note', name: '旧作者覆盖', value: '', remark: '' },
  ])('custom完整字段%o拒绝冲突与越界', async (row) => {
    const f = editFixture();
    await expect(
      setExhibitProperties({ ...input(), apis: f.apis, file: file({ options: [], custom: [row] }) }),
    ).rejects.toThrow();
    expect(f.updateRewriteProperty).not.toHaveBeenCalled();
  });

  it('custom最多30、key30/name50/value140/remark50可保存；重复key/name拒绝', async () => {
    const f = editFixture();
    const custom = Array.from({ length: 30 }, (_, index) => ({
      key: `Note${index}`.padEnd(30, 'x'),
      name: `${index}`.padEnd(50, 'n'),
      value: 'v'.repeat(140),
      remark: 'r'.repeat(50),
    }));
    await setExhibitProperties({ ...input(), apis: f.apis, file: file({ options: [], custom }) });
    expect(f.updateRewriteProperty).toHaveBeenCalledOnce();
    for (const bad of [
      [...custom, { key: 'Extra', name: 'extra', value: '', remark: '' }],
      [custom[0], custom[0]],
      [custom[0], { ...custom[1], name: custom[0]!.name }],
    ]) {
      f.updateRewriteProperty.mockClear();
      await expect(
        setExhibitProperties({ ...input(), apis: f.apis, file: file({ options: [], custom: bad }) }),
      ).rejects.toThrow();
      expect(f.updateRewriteProperty).not.toHaveBeenCalled();
    }
  });

  it('确认后来源定义变化拒绝；文件中的快照意图不被后续文件改写替换', async () => {
    const f = editFixture();
    const location = file({ options: [], custom: [] });
    const prompts = {
      ...headlessPrompts,
      confirmWrite: vi.fn(async () => {
        writeFileSync(
          location,
          JSON.stringify({ options: [], custom: [{ key: 'Injected', name: '后改文件', value: '', remark: '' }] }),
        );
        f.patch({ resourceCustomPropertyDescriptors: [] });
        return '';
      }),
    };
    await expect(setExhibitProperties({ ...input(), apis: f.apis, file: location, prompts })).rejects.toMatchObject({
      code: 'EXHIBIT_CHANGED',
    });
    expect(f.updateRewriteProperty).not.toHaveBeenCalled();
    expect(listRemoteOperations(scope())).toEqual([]);
  });

  it('1MiB普通文件正好允许，超1字节的合法JSON空白文件在请求前拒绝', async () => {
    const f = editFixture();
    const location = path.join(homeDir, 'bounded-intent.json');
    const json = JSON.stringify({ options: [], custom: [] });
    writeFileSync(location, json + ' '.repeat(1024 * 1024 - Buffer.byteLength(json)));
    expect(await setExhibitProperties({ ...input(), apis: f.apis, file: location })).toMatchObject({ changed: true });
    f.updateRewriteProperty.mockClear();
    writeFileSync(location, json + ' '.repeat(1024 * 1024 + 1 - Buffer.byteLength(json)));
    await expect(setExhibitProperties({ ...input(), apis: f.apis, file: location })).rejects.toMatchObject({
      code: 'EXHIBIT_PROPERTIES_FILE_TOO_LARGE',
    });
    expect(f.updateRewriteProperty).not.toHaveBeenCalled();
  });

  it('接受正常UTF8 BOM；坏UTF8字符串不以替换字符偷偷写入', async () => {
    const f = editFixture();
    const location = path.join(homeDir, 'utf8-intent.json');
    writeFileSync(
      location,
      Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify({ options: [], custom: [] }))]),
    );
    await setExhibitProperties({ ...input(), apis: f.apis, file: location });
    expect(f.updateRewriteProperty).toHaveBeenCalledOnce();
    f.updateRewriteProperty.mockClear();
    writeFileSync(
      location,
      Buffer.concat([
        Buffer.from('{"options":[],"custom":[{"key":"Note","name":"说明","value":"'),
        Buffer.from([0xff]),
        Buffer.from('","remark":""}]}'),
      ]),
    );
    await expect(setExhibitProperties({ ...input(), apis: f.apis, file: location })).rejects.toMatchObject({
      code: 'EXHIBIT_PROPERTIES_FILE_INVALID',
    });
    expect(f.updateRewriteProperty).not.toHaveBeenCalled();
  });

  it('目录不能冒充输入文件，明确路径不存在同样无平台读取或写入', async () => {
    const f = editFixture();
    for (const location of [cwd, path.join(cwd, 'missing.json')]) {
      await expect(setExhibitProperties({ ...input(), apis: f.apis, file: location })).rejects.toMatchObject({
        code: 'EXHIBIT_PROPERTIES_FILE_INVALID',
      });
    }
    expect(f.apis.presentableDetails).not.toHaveBeenCalled();
    expect(f.updateRewriteProperty).not.toHaveBeenCalled();
  });
});

import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { withProjectLock } from '../../../src/local/lock';
import {
  emptyForm,
  fromPublished,
  toCollectionUpdatePayload,
  validateForm,
  type CollectionForm,
  type FormDraft,
} from '../../../src/domain/collection/form/model';
import {
  clearUnchangedCollectionFormDraft,
  collectionFormDraftPath,
  readCollectionFormDraftSnapshot,
  writeDraft,
} from '../../../src/domain/collection/form/store';

// 外部协议的固定样本；预期不调用被测转换器或存储器生成。
const baseline = (): CollectionForm => ({
  $schema: 'freelog-cli.collection-form.v1',
  inputs: [],
  properties: [],
  options: [],
  description: '',
  display: { sort: 'ascending', title: 'resource-title', number: true, image: true, description: true, view: 'list' },
  dependencies: [],
});

describe('合集表单模型与稿存储边界', () => {
  let cwd: string;
  beforeEach(() => {
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-form-boundary-'));
    applyCliEnv({ flag: 'dev' });
  });
  afterEach(() => {
    resetEnvForTests();
    rmSync(cwd, { recursive: true, force: true });
  });

  it('空基线和纯校验可独立使用；不创建工程状态，原输入保持不变', () => {
    const input = baseline();
    expect(emptyForm()).toEqual(input);
    expect(validateForm(input)).toEqual(input);
    expect(input).toEqual(baseline());
    expect(existsSync(path.join(cwd, '.freelog'))).toBe(false);
  });

  it('纯快照转换只接受完整平台数据，不把缺失附加字段补成空', () => {
    const published = {
      customPropertyDescriptors: [],
      systemPropertyDescriptors: [],
      dependencies: [],
      description: '线上说明',
      catalogueProperty: {},
    };
    expect(fromPublished(published)).toEqual({ ...baseline(), description: '线上说明' });
    expect(() => fromPublished({ ...published, systemPropertyDescriptors: undefined })).toThrowError(
      expect.objectContaining({ code: 'COLLECTION_FORM_RESPONSE_INVALID' }),
    );
    expect(existsSync(path.join(cwd, '.freelog'))).toBe(false);
  });

  it('发布DTO明确映射文本/下拉、展示及排除项，保留依赖范围和空附加值', () => {
    const form: CollectionForm = {
      ...baseline(),
      inputs: [{ key: 'author', value: '' }],
      properties: [{ key: 'credit', name: '署名', value: '作者', description: '备注' }],
      options: [
        { key: 'options_caption', name: '标题', kind: 'input', value: '', description: '' },
        { key: 'options_lang', name: '语言', kind: 'select', values: ['中文', '英文'], description: '配置' },
      ],
      description: '<p>合集</p>',
      display: { sort: 'descending', title: 'custom', number: false, image: false, description: false, view: 'card' },
      dependencies: [{ resourceId: 'dependency-1', versionRange: '^1.0.0' }],
    };
    const before = structuredClone(form);
    expect(
      toCollectionUpdatePayload(
        form,
        'collection-1',
        [{ resourceId: 'dependency-1', excludedType: 'contractId', excludedValue: 'contract-1' }],
        1,
      ),
    ).toEqual({
      resourceId: 'collection-1',
      inputAttrs: [{ key: 'author', value: '' }],
      customPropertyDescriptors: [
        { key: 'credit', name: '署名', defaultValue: '作者', type: 'readonlyText', remark: '备注' },
        { key: 'options_caption', name: '标题', defaultValue: '', type: 'editableText', remark: '' },
        {
          key: 'options_lang',
          name: '语言',
          defaultValue: '中文',
          type: 'select',
          candidateItems: ['中文', '英文'],
          remark: '配置',
        },
      ],
      description: '<p>合集</p>',
      catalogueProperty: {
        collection_sort_list: 'collection_sort_descending',
        collection_item_title: 'collection_item_title_custom',
        collection_item_no_display: 'collection_item_no_display_hide',
        collection_item_image_display: 'collection_item_image_display_hide',
        collection_item_descr_display: 'collection_item_descr_display_hide',
        collection_view: 'collection_view_card',
      },
      dependencies: [{ resourceId: 'dependency-1', versionRange: '^1.0.0' }],
      authExcludedItems: [{ resourceId: 'dependency-1', excludedType: 'contractId', excludedValue: 'contract-1' }],
      isMergeCatalogueDraft: 1,
    });
    expect(form).toEqual(before);
  });

  const draft = (): FormDraft => ({
    schemaVersion: 1,
    resourceId: 'collection-1',
    resourceTypeCode: 'RT032',
    env: 'dev',
    publishedBaselineFingerprint: 'b4f64e1fb205b79a265a27dac87d8e1982c424bf55d43c461bf06059ec4c93ff',
    baseline: baseline(),
    form: baseline(),
    authExcludedItems: [],
    authState: 'known-empty',
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:00.000Z',
  });

  it('稿路径和完整JSON字节协议保持，读取摘要来自同一份磁盘快照', () => {
    const input = draft();
    withProjectLock(cwd, () => writeDraft(cwd, input), 'form-boundary-test');
    const file = path.join(cwd, '.freelog', 'collection-forms', 'dev', 'collection-1.json');
    expect(collectionFormDraftPath(cwd, 'collection-1')).toBe(file);
    expect(readFileSync(file, 'utf8')).toBe(`${JSON.stringify(input, null, 2)}\n`);
    const snapshot = readCollectionFormDraftSnapshot(cwd, 'collection-1');
    expect(snapshot.draft).toEqual(input);
    expect(snapshot.sha256).toMatch(/^[0-9a-f]{64}$/u);
  });

  it('发送后的坏JSON完整保留，不解析新稿来冒认旧摘要或执行清理', () => {
    withProjectLock(cwd, () => writeDraft(cwd, draft()), 'form-boundary-test');
    const snapshot = readCollectionFormDraftSnapshot(cwd, 'collection-1');
    const file = collectionFormDraftPath(cwd, 'collection-1');
    writeFileSync(file, '{later-user-edit');
    expect(clearUnchangedCollectionFormDraft(cwd, 'collection-1', snapshot.sha256)).toBe('changed');
    expect(readFileSync(file, 'utf8')).toBe('{later-user-edit');
    expect(() => readCollectionFormDraftSnapshot(cwd, 'collection-1')).toThrowError(
      expect.objectContaining({ code: 'COLLECTION_FORM_DRAFT_INVALID' }),
    );
    expect(readFileSync(file, 'utf8')).toBe('{later-user-edit');
  });

  it('只有发送时未变化的字节才可清理，缺失稿报告absent', () => {
    withProjectLock(cwd, () => writeDraft(cwd, draft()), 'form-boundary-test');
    const snapshot = readCollectionFormDraftSnapshot(cwd, 'collection-1');
    expect(clearUnchangedCollectionFormDraft(cwd, 'collection-1', snapshot.sha256)).toBe('unchanged');
    expect(existsSync(collectionFormDraftPath(cwd, 'collection-1'))).toBe(false);
    expect(clearUnchangedCollectionFormDraft(cwd, 'collection-1', snapshot.sha256)).toBe('absent');
  });
});

/**
 * 脱敏平台形状来自本轮只读DTO；可写/select/历史覆盖为独立规则场景，不能冒充真实dev样本。
 * 只用合成账号与ID，所有请求显式注入，避免访问宿主认证和网络。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, vi } from 'vitest';
import type { ExhibitApis } from '../../../src/domain/exhibit/access';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { loginDomainWorkspace } from '../../helpers/domain-workspace';

export const editOk = (data: unknown) => ({ ret: 0, errCode: 0, data });
export type EditApis = ExhibitApis & {
  updateRewriteProperty: (params: Record<string, unknown>) => Promise<unknown>;
  uploadImage: (params: { file: Buffer }) => Promise<unknown>;
};

/** 仅建立临时账号/目录；每个远端能力由fixture显式注入，不改SDK模块对象。 */
export function useExhibitEditWorkspace(onReady: (workspace: { cwd: string; homeDir: string }) => void) {
  const originalEnv = process.env.FREELOG_ENV;
  let cwd: string, homeDir: string;
  beforeEach(async () => {
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-exhibit-edit-'));
    homeDir = mkdtempSync(path.join(tmpdir(), 'freelog-exhibit-edit-home-'));
    delete process.env.FREELOG_ENV;
    applyCliEnv({ flag: 'test' });
    await loginDomainWorkspace(cwd, homeDir);
    onReady({ cwd, homeDir });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(cwd, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
    if (originalEnv === undefined) delete process.env.FREELOG_ENV;
    else process.env.FREELOG_ENV = originalEnv;
    resetEnvForTests();
  });
}

/** 独立固定的来源定义，不从被测解析器或请求构造器生成expected。 */
export function editFixture() {
  let state: Record<string, unknown> = {
    presentableId: 'edit-exhibit',
    nodeId: 12,
    presentableName: 'picture',
    presentableTitle: '原展品标题',
    presentableIntro: '原展品简介',
    tags: ['原标签'],
    coverImages: ['https://image.example/old.png'],
    version: '1.0.0',
    onlineStatus: 0,
    subjectType: 1,
    autoUpdateStatus: 0,
    resourceInfo: { resourceId: 'edit-source', resourceTypeCode: 'RT006', resourceType: ['图片'] },
    policies: [{ policyId: 'edit-policy', policyName: '免费', policyText: 'FOR PUBLIC', status: 1 }],
    resourceSystemPropertyDescriptors: [
      {
        insertMode: 1,
        key: 'fileSize',
        defaultValue: 17884,
        name: '大小',
        remark: '通用属性',
        valueUnit: 'b',
        valueDisplay: '17.46kb',
      },
      {
        insertMode: 1,
        key: 'imageWidth',
        defaultValue: '96',
        name: '宽度',
        remark: '图片',
        valueUnit: '',
        valueDisplay: '96',
      },
    ],
    resourceCustomPropertyDescriptors: [
      { key: 'Author', name: '作者', type: 'readonlyText', defaultValue: '来源作者', candidateItems: [], remark: '' },
      {
        key: 'options_caption',
        name: '说明',
        type: 'editableText',
        defaultValue: '来源说明',
        candidateItems: [],
        remark: '来源配置',
      },
      {
        key: 'options_layout',
        name: '布局',
        type: 'select',
        defaultValue: 'list',
        candidateItems: ['list', 'grid'],
        remark: '',
      },
      {
        key: 'options_empty',
        name: '可空选择',
        type: 'select',
        defaultValue: '',
        candidateItems: ['large'],
        remark: '',
      },
    ],
    presentableRewriteProperty: [
      { key: 'options_caption', name: '说明', value: '', remark: '来源配置' },
      { key: 'Author', name: '旧作者覆盖', value: '历史作者', remark: '保留旧行' },
      { key: 'RetiredFlag', name: '旧来源字段', value: '历史值', remark: '已无描述符' },
    ],
    authExcludedItems: [],
    resolveResourceContracts: [],
  };
  let node: Record<string, unknown> = {
    nodeId: 12,
    ownerUserId: 7,
    status: 1,
    nodeName: 'editNode',
    nodeTitle: '展品节点',
    nodeDomain: 'edit-node',
  };
  const updatePresentable = vi.fn(async (body: Record<string, unknown>): Promise<unknown> => {
    const { presentableId: _presentableId, ...changes } = body;
    state = { ...state, ...changes };
    return editOk(true);
  });
  const updateRewriteProperty = vi.fn(async (body: Record<string, unknown>): Promise<unknown> => {
    state = { ...state, presentableRewriteProperty: structuredClone(body.rewriteProperty) };
    return editOk(true);
  });
  const uploadImage = vi.fn(async (_body: { file: Buffer }): Promise<unknown> =>
    editOk({ url: 'https://image.example/new.png' }),
  );
  const apis: EditApis = {
    presentableDetails: vi.fn(async () => editOk(structuredClone(state))),
    nodeDetails: vi.fn(async () => editOk(structuredClone(node))),
    updatePresentable,
    updateRewriteProperty,
    uploadImage,
  };
  return {
    apis,
    updatePresentable,
    updateRewriteProperty,
    uploadImage,
    state: () => structuredClone(state),
    patch: (changes: Record<string, unknown>) => {
      state = { ...state, ...changes };
    },
    patchNode: (changes: Record<string, unknown>) => {
      node = { ...node, ...changes };
    },
  };
}

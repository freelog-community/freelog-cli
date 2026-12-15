import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCollectionPolicyCommand } from '../../src/commands/collection/policy';
import * as target from '../../src/domain/collection/target';
import * as policy from '../../src/domain/collection/policy';
import * as tty from '../../src/core/tty';
import type { PolicyTemplate } from '../../src/domain/policy/template';
import * as auth from '../../src/domain/account/requireAuth';
import * as identity from '../../src/local/identity';
import { applyCliEnv, resetEnvForTests } from '../../src/domain/env';
import { FServiceAPI } from '../../src/platform/api';
import type { CollectionIdentityRecord } from '../../src/local/types';

vi.mock('../../src/platform/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/platform/api')>();
  return {
    ...actual,
    FServiceAPI: {
      ...actual.FServiceAPI,
      Resource: { ...actual.FServiceAPI.Resource, list: vi.fn(), info: vi.fn() },
    },
  };
});

describe('合集策略模板的命令级固定目标', () => {
  afterEach(() => vi.restoreAllMocks());
  it.each(['list', 'apply', 'script'])('%s后续编译/提交只使用首次ID', async (mode) => {
    const resolve = vi.spyOn(target, 'resolveCollectionTarget').mockResolvedValue({
      resourceId: 'selected',
      resourceName: 'alice/selected',
      title: '合集',
      typeCode: 'CT',
      info: {},
    });
    const subject = { kind: 'collection' as const, resourceId: 'selected', typeCode: 'CT' };
    const template: PolicyTemplate = {
      id: 't',
      name: '公开策略',
      fingerprint: 'fp',
      compileType: 'collection',
      requiresSettlement: false,
      report: '公开',
      fields: [],
    };
    const getCatalog = vi
      .spyOn(policy, 'getCollectionPolicyTemplateCatalog')
      .mockResolvedValue({ subject, templates: [template], policyNames: [] });
    const getInfo = vi
      .spyOn(policy, 'getCollectionPolicyTemplateInfo')
      .mockResolvedValue({ subject, template, policyNames: [] });
    const prepare = vi.spyOn(policy, 'prepareCollectionPolicyTemplate').mockResolvedValue({
      template,
      values: new Map(),
      policyText: 'FOR PUBLIC',
      translation: '公开',
      requiresSettlement: false,
    });
    const apply = vi.spyOn(policy, 'applyCollectionPolicy').mockResolvedValue();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(tty, 'isInteractive').mockReturnValue(true);
    const select = vi.spyOn(tty, 'selectQuestion');
    if (mode === 'list') select.mockResolvedValueOnce('t').mockResolvedValueOnce('__preview__');
    else select.mockResolvedValueOnce('__preview__');
    const args = [
      'template',
      mode === 'list' ? 'list' : 'apply',
      ...(mode === 'list' ? [] : ['t']),
      '--cwd',
      process.cwd(),
      '--yes',
    ];
    if (mode === 'script') args.push('--name', '新策略', '--template-fingerprint', 'fp');
    await createCollectionPolicyCommand().parseAsync(args, { from: 'user' });
    expect(resolve).toHaveBeenCalledTimes(1);
    const calledReads = [...getCatalog.mock.calls, ...getInfo.mock.calls, ...prepare.mock.calls, ...apply.mock.calls];
    expect(calledReads.length).toBeGreaterThan(1);
    expect(calledReads.every(([input]) => input.selector === 'id:selected')).toBe(true);
    expect(apply).toHaveBeenCalledTimes(1);
  });
});

describe('合集模板 JSON 的真实目标选择边界', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetEnvForTests();
  });

  function fixture(localCount: number) {
    applyCliEnv({ flag: 'dev' });
    vi.spyOn(auth, 'requireAuth').mockReturnValue({ env: 'dev', userId: 7, loginName: 'alice', token: 'synthetic' });
    vi.spyOn(tty, 'isInteractive').mockReturnValue(true);
    const select = vi.spyOn(tty, 'selectQuestion').mockRejectedValue(new Error('MUST_NOT_PROMPT'));
    const locals: CollectionIdentityRecord[] = Array.from({ length: localCount }, (_, i) => ({
      schemaVersion: 1,
      subject: 'collection',
      n: i + 1,
      resourceId: `collection_${i + 1}`,
      resourceName: `alice/collection_${i + 1}`,
      typeCode: 'CT',
      env: 'dev',
    }));
    vi.spyOn(identity, 'listCollectionIdentities').mockReturnValue(locals);
    const remote = {
      resourceId: 'collection_1',
      resourceName: 'alice/collection_1',
      resourceTitle: '合集',
      resourceTypeCode: 'CT',
      userId: 7,
      subjectType: 4,
      status: 0,
    };
    const list = vi.spyOn(FServiceAPI.Resource, 'list').mockResolvedValue({
      ret: 0,
      errCode: 0,
      msg: '',
      data: { skip: 0, limit: 100, totalItem: 1, dataList: [remote] },
    });
    const info = vi
      .spyOn(FServiceAPI.Resource, 'info')
      .mockResolvedValue({ ret: 0, errCode: 0, msg: '', data: remote });
    const template: PolicyTemplate = {
      id: 't',
      name: '策略模板',
      report: '公开',
      compileType: 'collection',
      requiresSettlement: false,
      fingerprint: 'fp',
      fields: [],
    };
    const prepare = vi.spyOn(policy, 'prepareCollectionPolicyTemplate').mockResolvedValue({
      template,
      values: new Map(),
      policyText: 'FOR PUBLIC',
      translation: '公开',
      requiresSettlement: false,
    });
    const apply = vi.spyOn(policy, 'applyCollectionPolicy').mockResolvedValue();
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    const run = () =>
      createCollectionPolicyCommand().parseAsync(
        ['template', 'apply', 't', '--template-fingerprint', 'fp', '--name', '新策略', '--yes', '--json'],
        { from: 'user' },
      );
    return { run, select, list, info, prepare, apply, output };
  }

  it.each([0, 2])('TTY=true且有%d份本地目标时，真实目标解析要求JSON脚本提供选择器', async (localCount) => {
    const f = fixture(localCount);
    await expect(f.run()).rejects.toMatchObject({ code: 'COLLECTION_SELECTOR_REQUIRED' });
    expect(f.select).not.toHaveBeenCalled();
    expect(f.list).not.toHaveBeenCalled();
    expect(f.info).not.toHaveBeenCalled();
    expect(f.prepare).not.toHaveBeenCalled();
    expect(f.apply).not.toHaveBeenCalled();
    expect(f.output).not.toHaveBeenCalled();
  });

  it('唯一合法本地合集仍可自动选中，后续编译与提交固定同一精确ID', async () => {
    const f = fixture(1);
    await f.run();
    expect(f.select).not.toHaveBeenCalled();
    expect(f.list).not.toHaveBeenCalled();
    expect(f.info).toHaveBeenCalledExactlyOnceWith({
      resourceIdOrName: 'collection_1',
      isLoadLatestVersionInfo: 1,
      isLoadPolicyInfo: 1,
    });
    expect(f.prepare).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ selector: 'id:collection_1' }));
    expect(f.apply).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ selector: 'id:collection_1' }));
  });
});

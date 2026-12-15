import { terminalPrompts, terminalReporter } from '../../../src/adapters/terminalInteraction';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loginAccount } from '../../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import {
  applyCollectionPolicy,
  getCollectionPolicyTemplateCatalog,
  getCollectionPolicyTemplateInfo,
  prepareCollectionPolicyTemplate,
  setCollectionPolicy,
} from '../../../src/domain/collection/policy';

const originalEnv = process.env.FREELOG_ENV;

describe('合集参数化策略复用', () => {
  let cwd: string;
  let homeDir: string;

  beforeEach(async () => {
    cwd = mkdtempSync(path.join(tmpdir(), 'freelog-collection-policy-'));
    homeDir = mkdtempSync(path.join(tmpdir(), 'freelog-collection-policy-home-'));
    applyCliEnv({ flag: 'test' });
    await loginAccount({
      cwd,
      homeDir,
      loginName: 'alice',
      password: 'x',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 'token' } }),
    });
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
    if (originalEnv === undefined) delete process.env.FREELOG_ENV;
    else process.env.FREELOG_ENV = originalEnv;
    resetEnvForTests();
  });

  it('FLCLI-79 合集日期模板可列出、查看、编译和读回，且模板请求仍为 {}', async () => {
    const policies: Array<{ policyId: string; policyName: string; policyText: string; status: number }> = [];
    const requests: Record<string, unknown>[] = [];
    const update = vi.fn(async (payload: Record<string, unknown>) => {
      const adding = payload.addPolicies as
        Array<{ policyName: string; policyText: string; status: number }> | undefined;
      if (adding)
        policies.push({
          policyId: 'collection-policy-1',
          ...adding[0]!,
          policyText: 'server-canonical-policy-text',
        });
      const changing = payload.updatePolicies as Array<{ policyId: string; status: number }> | undefined;
      if (changing) {
        const target = policies.find((item) => item.policyId === changing[0]?.policyId);
        if (target) target.status = changing[0]!.status;
      }
      return { ret: 0, errCode: 0, data: {} };
    });
    const apis = {
      info: async () => ({
        ret: 0,
        errCode: 0,
        data: {
          resourceId: 'collection-1',
          resourceName: 'alice/collection-1',
          resourceTypeCode: 'COLLECTION_TYPE',
          subjectType: 4,
          userId: 7,
          status: 4,
          policies,
        },
      }),
      policyTemplates: async (params: Record<string, unknown> = {}) => {
        requests.push(params);
        return {
          ret: 0,
          errCode: 0,
          data: [
            {
              _id: 'collection-template',
              title: '合集策略',
              compileType: 'collection',
              policyText: 'FOR PUBLIC',
              policyReport: '授权至 ${Initial.Event.Time.Schedule.dateTime}',
              policyReportUiTemplate: [
                {
                  id: 'Initial.Event.Time.Schedule.dateTime',
                  uiSectionType: 'dateTime',
                  uiSectionDefaultValue: '2026-12-01 09:00',
                },
              ],
            },
            {
              _id: 'resource-template',
              title: '单资源策略',
              compileType: 'normal',
              policyText: 'FOR PUBLIC',
              policyReport: '永久授权',
              policyReportUiTemplate: [],
            },
          ],
        };
      },
      policyReCompile: vi.fn(async () => ({
        ret: 0,
        errCode: 0,
        data: { policyTextNew: 'FOR PUBLIC\nInitial[active]:\n  terminate' },
      })),
      policyTranslation: async () => ({ ret: 0, errCode: 0, data: '授权至指定日期' }),
      update,
    };
    const input = {
      prompts: terminalPrompts,
      reporter: terminalReporter,
      cwd,
      homeDir,
      selector: 'id:collection-1',
      apis,
    };
    const catalog = await getCollectionPolicyTemplateCatalog(input);
    expect(catalog.subject).toMatchObject({ kind: 'collection', resourceId: 'collection-1' });
    expect(requests).toEqual([{}]);
    expect(catalog.templates.map((template) => template.id)).toEqual(['collection-template']);
    const { template } = await getCollectionPolicyTemplateInfo({ ...input, templateId: 'collection-template' });
    expect(template.fingerprint).toBe(catalog.templates[0]!.fingerprint);
    expect(template.fields).toMatchObject([{ slot: 1, type: 'datetime', defaultValue: '2026-12-01 09:00' }]);
    const prepared = await prepareCollectionPolicyTemplate({
      ...input,
      templateId: 'collection-template',
      expectedFingerprint: catalog.templates[0]!.fingerprint,
      params: [{ slot: 1, value: '2026-12-02 09:00' }],
      requireEveryParam: true,
    });
    expect(prepared.translation).toBe('授权至指定日期');
    expect(apis.policyReCompile).toHaveBeenCalledExactlyOnceWith({
      _id: 'collection-template',
      compileType: 'collection',
      fillArgs: [{ name: 'Initial.Event.Time.Schedule.dateTime', value: '2026-12-02 09:00' }],
    });
    await applyCollectionPolicy({
      prompts: terminalPrompts,
      reporter: terminalReporter,
      cwd,
      homeDir,
      selector: 'id:collection-1',
      policyName: '合集策略一',
      policyText: prepared.policyText,
      apis,
    });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        resourceId: 'collection-1',
        addPolicies: [expect.objectContaining({ policyName: '合集策略一' })],
      }),
    );
    await setCollectionPolicy({
      prompts: terminalPrompts,
      reporter: terminalReporter,
      cwd,
      homeDir,
      selector: 'id:collection-1',
      policyId: 'collection-policy-1',
      on: false,
      apis,
    });
    expect(update).toHaveBeenLastCalledWith({
      resourceId: 'collection-1',
      updatePolicies: [{ policyId: 'collection-policy-1', status: 0 }],
    });
  });

  it('创建写入失败后不能从同名读回推断本次成功', async () => {
    let reads = 0;
    const apis = {
      info: async () => ({
        ret: 0,
        errCode: 0,
        data: {
          resourceId: 'collection-1',
          resourceName: 'alice/collection-1',
          resourceTypeCode: 'COLLECTION_TYPE',
          subjectType: 4,
          userId: 7,
          status: 4,
          policies: reads++ === 0 ? [] : [{ policyId: 'other', policyName: '合集新策略', status: 1 }],
        },
      }),
      update: async () => {
        throw new Error('write timeout');
      },
    };
    await expect(
      applyCollectionPolicy({
        prompts: terminalPrompts,
        reporter: terminalReporter,
        cwd,
        homeDir,
        selector: 'id:collection-1',
        policyName: '合集新策略',
        policyText: 'FOR PUBLIC',
        apis,
      }),
    ).rejects.toMatchObject({ code: 'POLICY_CREATE_RESULT_UNKNOWN' });
  });
});

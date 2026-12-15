/** UE06/07：各读取入口保留后端原因，不把失败data当成可继续编辑的事实。 */
import { createRequire } from 'node:module';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readExhibitSourceVersions } from '../../../src/domain/exhibit/sourceVersions';
import { assertPolicySettlement } from '../../../src/domain/policy/settlement';
import { readResourceDetails } from '../../../src/domain/resource/details';
import { assertFileRules } from '../../../src/domain/resource/version/fileRules';
import { readFileUsage } from '../../../src/domain/resource/version/fileUsage';
import { loadSystemAttributes } from '../../../src/domain/resourceProperties/systemAttributes';
import { getTypeInfo } from '../../../src/domain/resourceTypes/service';
import { statusProject } from '../../../src/domain/status';
import { createIdentity } from '../../../src/local/identity';
import { ApiResponseError } from '../../../src/platform/api';
import { loginDomainWorkspace, useDomainWorkspace } from '../../helpers/domain-workspace';

const { AxiosError } = createRequire(new URL('../../../../tools-lib/package.json', import.meta.url))('axios');
vi.mock('../../../src/platform/api', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../src/platform/api')>();
  return {
    ...original,
    FServiceAPI: {
      ...original.FServiceAPI,
      Resource: { ...original.FServiceAPI.Resource },
      Storage: { ...original.FServiceAPI.Storage },
    },
  };
});
const id = 'a'.repeat(24);
const failure = (msg = '当前请求被平台限制') =>
  new ApiResponseError('private', { ret: 0, errCode: 2, msg, data: null }, 2);
let cwd: string, homeDir: string;
useDomainWorkspace((workspace) => ({ cwd, homeDir } = workspace));
beforeEach(async () => {
  await loginDomainWorkspace(cwd, homeDir);
  createIdentity(cwd, {
    subject: 'resource',
    resourceId: id,
    resourceName: 'alice/example',
    name: 'example',
    title: '原始标题',
    typeCode: 'RT005001',
    filePath: 'image.png',
    env: 'test',
  });
});

describe('资源上下文404', () => {
  it.each(['show', 'status'] as const)('%s对HTTP404保留请求错误，不推断资源不存在', async (command) => {
    const info = vi.fn(async () => {
      throw new AxiosError('private', 'ERR_BAD_REQUEST', {}, {}, { status: 404 });
    });
    const call =
      command === 'show'
        ? readResourceDetails({ cwd, homeDir, source: id, apis: { info } })
        : statusProject({ cwd, homeDir, apis: { info } });
    await expect(call).rejects.toMatchObject({ code: 'PLATFORM_HTTP_NOT_FOUND' });
    expect(info).toHaveBeenCalledTimes(1);
  });
});

it.each(['show', 'status'] as const)('%s将已核实的成功null识别为资源不存在', async (command) => {
  const info = vi.fn(async () => ({ ret: 0, errCode: 0, msg: 'success', data: null }));
  await expect(
    command === 'show'
      ? readResourceDetails({ cwd, homeDir, source: id, apis: { info } })
      : statusProject({ cwd, homeDir, apis: { info } }),
  ).rejects.toMatchObject({
    code: 'RESOURCE_NOT_FOUND',
    message: '资源不存在，请检查资源ID',
  });
  expect(info).toHaveBeenCalledTimes(1);
});

it.each([
  { ret: 0, errCode: 0 },
  { ret: 0, errCode: 0, data: undefined },
  { ret: 0, errCode: 0, data: {} },
  { ret: 0, errCode: 0, data: [] },
  { data: null },
  { ret: 0, errCode: 0, errcode: 2, data: null },
  null,
])('空值/坏信封不是成功null，不误报资源不存在 %j', async (response) => {
  const info = vi.fn(async () => response);
  await expect(readResourceDetails({ cwd, homeDir, source: id, apis: { info } })).rejects.toMatchObject({
    code: 'RESOURCE_INFO_RESPONSE_INVALID',
  });
});

it('明确失败的null保留后端原因，不改报资源不存在', async () => {
  await expect(
    readResourceDetails({
      cwd,
      homeDir,
      source: id,
      apis: {
        info: async () => ({ ret: 0, errCode: 2, msg: '当前账号暂不能查看此资源', data: null }),
      },
    }),
  ).rejects.toMatchObject({ code: 'RESOURCE_INFO_RESPONSE_INVALID', message: '当前账号暂不能查看此资源' });
});

it.each([
  [
    '依赖版本',
    () =>
      readExhibitSourceVersions({
        resourceId: id,
        read: async () => {
          throw failure();
        },
      }),
  ],
  [
    '文件占用',
    () =>
      readFileUsage({
        sha1: 'b'.repeat(40),
        userId: 7,
        query: async () => {
          throw failure();
        },
      }),
  ],
  [
    '文件类型',
    () =>
      assertFileRules({
        typeCode: 'RT005001',
        source: 'local',
        bytes: 1,
        apis: {
          getByCode: async () => {
            throw failure();
          },
        },
      }),
  ],
  [
    '类型详情',
    () =>
      getTypeInfo('RT005001', {
        getByCode: async () => {
          throw failure();
        },
      }),
  ],
  [
    '系统属性',
    () =>
      loadSystemAttributes({
        typeCode: 'RT005001',
        apis: {
          getByCode: async () => {
            throw failure();
          },
        },
      }),
  ],
  [
    '结算资格',
    () =>
      assertPolicySettlement({
        required: true,
        ownerId: 7,
        accountType: 1,
        withdrawStatus: async () => {
          throw failure();
        },
      }),
  ],
] as const)('%s读取抛SDK业务拒绝保留原因', async (_label, call) => {
  await expect(call()).rejects.toMatchObject({ message: '当前请求被平台限制' });
});

it('版本失败信封的残留列表不能通过验证', async () => {
  await expect(
    readExhibitSourceVersions({
      resourceId: id,
      read: async () => ({
        ret: 0,
        errCode: 2,
        msg: '当前账号不能读取版本',
        data: [{ resourceId: id, version: '1.0.0' }],
      }),
    }),
  ).rejects.toMatchObject({ message: '当前账号不能读取版本' });
});

it('系统属性失败信封中的认证诊断不能借ATTR_SYSTEM_LOAD回显', async () => {
  await expect(
    loadSystemAttributes({
      typeCode: 'RT005001',
      apis: {
        getByCode: async () => ({
          ret: 0,
          errCode: 2,
          msg: '读取失败\nAuthorization: SYNTHETIC_PRIVATE',
          data: { attrs: [] },
        }),
      },
    }),
  ).rejects.toMatchObject({ code: 'ATTR_SYSTEM_LOAD', message: '读取系统属性失败：平台返回错误' });
});
it('完整类型DTO但缺HTTP业务状态不能当类型查询成功', async () => {
  await expect(
    getTypeInfo('RT005001', {
      getByCode: async () => ({
        code: 'RT005001',
        name: '图片',
        status: 1,
        isTerminate: true,
        subjectType: 1,
        attrs: [],
      }),
    }),
  ).rejects.toMatchObject({ code: 'TYPE_RESPONSE_INVALID' });
});
it('完整attrs但缺HTTP业务状态不能当系统属性查询成功', async () => {
  await expect(
    loadSystemAttributes({ typeCode: 'RT005001', apis: { getByCode: async () => ({ attrs: [] }) } }),
  ).rejects.toMatchObject({ code: 'ATTR_SYSTEM_LOAD' });
});

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loginAccount } from '../../../src/domain/account/login';
import { logoutAccount } from '../../../src/domain/account/logout';
import { readCollectionFormSchema } from '../../../src/domain/collection/formSchema';
import { validateForm } from '../../../src/domain/collection/form/model';
import { applyCliEnv, resetEnvForTests } from '../../../src/domain/env';
import { createCollectionIdentity } from '../../../src/local/identity';
import { globalAuthPath } from '../../../src/local/auth';

const ok = (data: unknown) => ({ ret: 0, errCode: 0, data });
const target = {
  resourceId: 'collection_1',
  resourceName: 'alice/one',
  resourceTypeCode: 'COLLECTION',
  userId: 7,
  subjectType: 4,
  status: 0,
  private: 'SYNTHETIC_PRIVATE_TARGET',
};
const type = {
  code: 'COLLECTION',
  name: '合集',
  status: 1,
  isTerminate: true,
  subjectType: 4,
  resourceConfig: { supportOptionalConfig: 2, private: 'SYNTHETIC_PRIVATE_CONFIG' },
  attrs: [
    { key: 'reserved raw', name: '保留字段' },
    { key: 'genre', name: '分类' },
  ],
  private: 'SYNTHETIC_PRIVATE_TYPE',
};
type Stage = 'info' | 'type' | 'definition';
function apis(hook?: (stage: Stage) => Promise<void>) {
  const allowedElements = [' One ', 'one', 'one'];
  return {
    allowedElements,
    info: vi.fn(async (_params: Record<string, unknown>) => {
      await hook?.('info');
      return ok(target);
    }),
    resourceTypes: vi.fn(async (_params: Record<string, unknown>) => ok([type])),
    getByCode: vi.fn(async (_params: { code: string }) => {
      await hook?.('type');
      return ok(type);
    }),
    filesInfo: vi.fn(async (_params: { resourceTypeCode: string }) =>
      ok({
        metaInfoArray: [
          { key: 'reserved raw', name: '保留字段', insertMode: 1, valueDisplay: 'SYNTHETIC_PRIVATE_RAW' },
          { key: 'genre', name: '分类', insertMode: 2, valueDisplay: 'SYNTHETIC_PRIVATE_VALUE' },
        ],
      }),
    ),
    getAttrsInfoByKey: vi.fn(async (_params: { key: string }) => {
      await hook?.('definition');
      return ok({
        key: 'genre',
        format: 10,
        contentRule: { allowedElements, private: 'SYNTHETIC_PRIVATE_RULE' },
        private: 'SYNTHETIC_PRIVATE_DEFINITION',
      });
    }),
  };
}
function snapshot(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  const visit = (dir: string) => {
    for (const entry of readdirSync(dir).sort()) {
      const file = path.join(dir, entry);
      if (statSync(file).isDirectory()) {
        files[`${path.relative(root, file)}/`] = '';
        visit(file);
      } else files[path.relative(root, file)] = readFileSync(file).toString('base64');
    }
  };
  visit(root);
  return files;
}

describe('合集字段规则只读领域入口', () => {
  let root: string, cwd: string, homeDir: string;
  const login = (userId = 7) => {
    if (existsSync(globalAuthPath(homeDir))) logoutAccount({ cwd, homeDir, global: true });
    return loginAccount({
      cwd,
      homeDir,
      global: true,
      loginName: userId === 7 ? 'alice' : 'bob',
      password: 'synthetic',
      loginApi: async () => ({
        ret: 0,
        errCode: 0,
        data: { userId, username: userId === 7 ? 'alice' : 'bob', token: 'synthetic-token' },
      }),
    });
  };
  beforeEach(async () => {
    root = mkdtempSync(path.join(tmpdir(), 'freelog-collection-form-schema-'));
    cwd = path.join(root, 'work');
    homeDir = path.join(root, 'home');
    mkdirSync(cwd);
    mkdirSync(homeDir);
    applyCliEnv({ flag: 'test' });
    await login();
  });
  afterEach(() => {
    resetEnvForTests();
    rmSync(root, { recursive: true, force: true });
  });
  const read = (injected = apis(), selector: string | undefined = 'id:collection_1') =>
    readCollectionFormSchema({ cwd, homeDir, selector, apis: injected });

  it('无绑定、无稿直接精确查询，DTO白名单包含有效枚举，全部GET参数精确且目录字节不变', async () => {
    const injected = apis();
    const before = snapshot(root);
    const result = await read(injected);
    expect(result).toEqual({
      schemaVersion: 1,
      environment: 'test',
      resourceId: 'collection_1',
      resourceTypeCode: 'COLLECTION',
      supportsOptionalConfig: true,
      reservedAttributes: [
        { key: 'reserved raw', name: '保留字段' },
        { key: 'genre', name: '分类' },
      ],
      systemInputs: [
        {
          key: 'genre',
          name: '分类',
          format: 10,
          inputType: 'string',
          nullable: true,
          constraints: { kind: 'enum', emptyString: 'clear', allowedElements: [' One ', 'one', 'one'] },
        },
      ],
    });
    expect(injected.info.mock.calls).toEqual([
      [{ resourceIdOrName: 'collection_1', isLoadLatestVersionInfo: 1, isLoadPolicyInfo: 1 }],
    ]);
    expect(injected.resourceTypes.mock.calls).toEqual([[{ category: 1, status: 1, subjectType: 4 }]]);
    expect(injected.getByCode.mock.calls).toEqual([[{ code: 'COLLECTION' }]]);
    expect(injected.filesInfo.mock.calls).toEqual([[{ resourceTypeCode: 'COLLECTION' }]]);
    expect(injected.getAttrsInfoByKey.mock.calls).toEqual([[{ key: 'genre' }]]);
    expect(snapshot(root)).toEqual(before);
    expect(JSON.stringify(result)).not.toContain('SYNTHETIC_PRIVATE');
    const field = result.systemInputs[0]!;
    if (field.constraints.kind !== 'enum') throw new Error('Expected enum field');
    field.constraints.allowedElements.push('new');
    expect(injected.allowedElements).toEqual([' One ', 'one', 'one']);
    expect(() => validateForm(result)).toThrowError(expect.objectContaining({ code: 'COLLECTION_FORM_INVALID' }));
  });

  it.each(['file:1.json', 'name:alice/one', undefined])(
    '选择器 %s沿用本人合集锚点，坏稿与未决文件完全不读不写',
    async (selector) => {
      createCollectionIdentity(cwd, {
        subject: 'collection',
        resourceId: 'collection_1',
        resourceName: 'alice/one',
        name: 'one',
        typeCode: 'COLLECTION',
        env: 'test',
      });
      writeFileSync(path.join(cwd, '.freelog', '1.version.json'), 'broken draft');
      writeFileSync(path.join(cwd, '.freelog', 'transaction.json'), 'broken transaction');
      writeFileSync(path.join(cwd, '.freelog', 'pending-operation.json'), 'unknown operation');
      mkdirSync(path.join(cwd, '.freelog', 'collection-forms', 'test'), { recursive: true });
      writeFileSync(path.join(cwd, '.freelog', 'collection-forms', 'test', 'collection_1.json'), 'broken form');
      const before = snapshot(root);
      expect(await readCollectionFormSchema({ cwd, homeDir, selector, apis: apis() })).toMatchObject({
        resourceId: 'collection_1',
        supportsOptionalConfig: true,
      });
      expect(snapshot(root)).toEqual(before);
    },
  );

  it.each([undefined, 1, '2'])('可选配置能力只认可数值2：%s', async (supportOptionalConfig) => {
    const injected = apis();
    expect(
      await readCollectionFormSchema({
        cwd,
        homeDir,
        selector: 'id:collection_1',
        apis: { ...injected, getByCode: async () => ok({ ...type, resourceConfig: { supportOptionalConfig } }) },
      }),
    ).toMatchObject({ supportsOptionalConfig: false });
  });

  it('合法空可写集合保留系统命名空间，且不请求任何字段定义', async () => {
    const injected = apis();
    const result = await readCollectionFormSchema({
      cwd,
      homeDir,
      selector: 'id:collection_1',
      apis: { ...injected, filesInfo: async () => ok({ metaInfoArray: [] }) },
    });
    expect(result.systemInputs).toEqual([]);
    expect(result.reservedAttributes).toEqual([
      { key: 'reserved raw', name: '保留字段' },
      { key: 'genre', name: '分类' },
    ]);
    expect(injected.getAttrsInfoByKey).not.toHaveBeenCalled();
  });

  it('非交互无本地身份且缺选择器时拒绝，不查询猜测目标', async () => {
    const injected = apis();
    const before = snapshot(root);
    await expect(readCollectionFormSchema({ cwd, homeDir, apis: injected })).rejects.toMatchObject({
      code: 'COLLECTION_SELECTOR_REQUIRED',
    });
    expect(injected.info).not.toHaveBeenCalled();
    expect(snapshot(root)).toEqual(before);
  });

  it.each([
    [{ userId: 8 }, 'COLLECTION_NOT_OWNER'],
    [{ subjectType: 1 }, 'COLLECTION_TARGET_INVALID'],
    [{ resourceId: 'different' }, 'COLLECTION_IDENTITY_MISMATCH'],
  ] as const)('错误归属/主体/身份拒绝 %#', async (patch, code) => {
    await expect(
      readCollectionFormSchema({
        cwd,
        homeDir,
        selector: 'id:collection_1',
        apis: { ...apis(), info: async () => ok({ ...target, ...patch }) },
      }),
    ).rejects.toMatchObject({ code });
  });

  it.each([
    [{ ret: '0', errCode: 0, data: {} }, 'COLLECTION_SYSTEM_RESPONSE_INVALID'],
    [ok({ key: 'genre', format: 99, contentRule: {} }), 'COLLECTION_SYSTEM_FORMAT_UNSUPPORTED'],
    [
      ok({ key: 'genre', format: 6, contentRule: 'SYNTHETIC_PRIVATE_INVALID_JSON' }),
      'COLLECTION_SYSTEM_RESPONSE_INVALID',
    ],
  ])('失败信封/未知格式/坏规则不能成为成功空schema %#', async (response, code) => {
    const error = await readCollectionFormSchema({
      cwd,
      homeDir,
      selector: 'id:collection_1',
      apis: { ...apis(), getAttrsInfoByKey: async () => response },
    }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code });
    expect(String(error)).not.toContain('SYNTHETIC_PRIVATE');
    expect(error).not.toHaveProperty('cause');
  });

  it.each(['info', 'type', 'definition'] as const)('%s请求期间换账号/登出/切环境均不能返回旧结果', async (stage) => {
    for (const change of ['actor', 'logout', 'environment'] as const) {
      applyCliEnv({ flag: 'test' });
      await login();
      const injected = apis(async (current) => {
        if (current !== stage) return;
        if (change === 'actor') await login(8);
        else if (change === 'logout') logoutAccount({ cwd, homeDir, global: true });
        else applyCliEnv({ flag: 'dev' });
      });
      await expect(read(injected)).rejects.toMatchObject({
        code:
          change === 'actor'
            ? 'COLLECTION_IDENTITY_MISMATCH'
            : change === 'logout'
              ? 'AUTH_REQUIRED'
              : 'AUTH_ENV_MISMATCH',
      });
    }
  });
});

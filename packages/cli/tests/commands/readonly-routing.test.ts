import { createHash } from 'node:crypto';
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
import { runCli } from '../../src/bin/program';
import { isInteractive } from '../../src/core/tty';
import { loginAccount } from '../../src/domain/account/login';
import * as collectionPolicies from '../../src/domain/collection/policy';
import * as collectionTypes from '../../src/domain/collection/resourceTypes';
import * as collectionTargets from '../../src/domain/collection/target';
import { applyCliEnv, resetEnvForTests } from '../../src/domain/env';
import * as exhibits from '../../src/domain/exhibit/access';
import * as market from '../../src/domain/market/service';
import * as nodes from '../../src/domain/node/service';
import * as policies from '../../src/domain/policy/resourcePolicy';
import * as validation from '../../src/domain/resource/validate';
import * as types from '../../src/domain/resourceTypes/service';
import { readDraft, writeDraft } from '../../src/local/draft';
import {
  createIdentity,
  identityFilePath,
  prepareIdentityUpdate,
  readIdentity,
  serializeIdentity,
} from '../../src/local/identity';
import { acquireProjectLock } from '../../src/local/lock';
import { pendingOperationFilePath } from '../../src/local/pendingOperation';
import { transactionFilePath } from '../../src/local/transaction';
import { FServiceAPI } from '../../src/platform/api';

vi.mock('../../src/platform/api', async (original) => {
  const actual = await original<typeof import('../../src/platform/api')>();
  return {
    ...actual,
    FServiceAPI: {
      ...actual.FServiceAPI,
      Resource: { ...actual.FServiceAPI.Resource, info: vi.fn(), getAttrsInfoByKey: vi.fn() },
      Storage: { ...actual.FServiceAPI.Storage, filesInfo: vi.fn() },
    },
  };
});

function snapshot(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  function walk(dir: string) {
    for (const name of readdirSync(dir).sort()) {
      const file = path.join(dir, name);
      if (statSync(file).isDirectory()) walk(file);
      else files[path.relative(root, file)] = readFileSync(file).toString('base64');
    }
  }
  walk(root);
  return files;
}

describe('实际runCli只读全路径不恢复事务/不取写锁（ARCH08§3.0）', () => {
  let root: string, cwd: string, homeDir: string;
  let out: string[], err: string[];
  beforeEach(async () => {
    root = mkdtempSync(path.join(tmpdir(), 'freelog-readonly-routing-'));
    cwd = path.join(root, 'work');
    homeDir = path.join(root, 'home');
    mkdirSync(cwd);
    mkdirSync(homeDir);
    applyCliEnv({ flag: 'test' });
    await loginAccount({
      cwd,
      homeDir,
      loginName: 'alice',
      password: 'synthetic',
      loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'alice', token: 'synthetic-token' } }),
    });
    writeFileSync(path.join(cwd, 'artifact.mp4'), 'synthetic artifact');
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'res_one',
      resourceName: 'alice/one',
      name: 'one',
      title: '当前缓存标题',
      typeCode: 'VIDEO',
      filePath: 'artifact.mp4',
      env: 'test',
    });
    writeDraft(cwd, 1, {});
    out = [];
    err = [];
    vi.spyOn(console, 'log').mockImplementation((value) => {
      out.push(String(value));
    });
    vi.spyOn(console, 'error').mockImplementation((value) => {
      err.push(String(value));
    });
    vi.spyOn(await import('../../src/core/tty'), 'isInteractive').mockReturnValue(false);
    vi.mocked(FServiceAPI.Resource.info).mockResolvedValue({
      ret: 0,
      errCode: 0,
      data: { resourceId: 'res_one', latestVersion: '' },
    } as never);
    vi.spyOn(types, 'listLeafTypes').mockResolvedValue([]);
    vi.spyOn(types, 'searchLeafTypes').mockResolvedValue([]);
    vi.spyOn(types, 'getTypeInfo').mockResolvedValue({
      code: 'VIDEO',
      name: '视频',
      isTerminate: true,
      status: 1,
      subjectType: 1,
    });
    vi.spyOn(types, 'getTypeHierarchy').mockResolvedValue(['内容', '视频']);
    vi.spyOn(validation, 'validateOnline').mockResolvedValue('可以上架');
    vi.spyOn(policies, 'getPolicyList').mockResolvedValue({ typeHierarchy: ['内容', '视频'], policies: [] });
    const subject = { kind: 'resource' as const, resourceId: 'res_one', typeCode: 'VIDEO' };
    vi.spyOn(policies, 'getPolicyTemplateCatalog').mockResolvedValue({ subject, templates: [], policyNames: [] });
    vi.spyOn(policies, 'getPolicyTemplateInfo').mockResolvedValue({
      subject,
      policyNames: [],
      template: { id: 'fixture', name: '模板', fields: [], fingerprint: 'synthetic', report: '', policyText: '' },
    } as never);
    vi.spyOn(collectionTargets, 'resolveCollectionTarget').mockResolvedValue({ resourceId: 'collection_one' } as never);
    vi.spyOn(collectionPolicies, 'getCollectionPolicyTemplateCatalog').mockResolvedValue({
      subject: { kind: 'collection', resourceId: 'collection_one', typeCode: 'CT001' },
      templates: [],
      policyNames: [],
    });
    vi.spyOn(collectionPolicies, 'getCollectionPolicyTemplateInfo').mockResolvedValue({
      subject: { kind: 'collection', resourceId: 'collection_one', typeCode: 'CT001' },
      policyNames: [],
      template: { id: 'fixture', name: '模板', fields: [], fingerprint: 'synthetic', report: '', policyText: '' },
    } as never);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    resetEnvForTests();
    rmSync(root, { recursive: true, force: true });
  });
  const run = (args: string[]) =>
    runCli([...args, '--cwd', cwd, '--env', 'test'], {
      writeOut: (text) => out.push(text),
      writeErr: (text) => err.push(text),
    });

  it.each([
    ['version', 'attr', 'list'],
    ['version', 'option', 'list'],
    ['create-version', '--prepare'],
  ])('JSON多身份%s入口在真实根钩子拒绝菜单，不改任何状态', async (...parts) => {
    writeFileSync(path.join(cwd, 'second.mp4'), 'second synthetic artifact');
    createIdentity(cwd, {
      subject: 'resource',
      resourceId: 'res_two',
      name: 'two',
      typeCode: 'VIDEO',
      filePath: 'second.mp4',
      env: 'test',
    });
    vi.mocked(isInteractive).mockReturnValue(true);
    const choose = vi
      .spyOn(await import('../../src/core/tty'), 'selectQuestion')
      .mockRejectedValue(new Error('JSON不得选择'));
    const before = snapshot(root);
    expect(await run([...parts, '--json'])).toBe(2);
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]!)).toEqual({
      code: 'IDENTITY_RESOURCE_REQUIRED',
      message: expect.stringContaining('--resource'),
      category: 'input',
      outcome: 'error',
    });
    expect(choose).not.toHaveBeenCalled();
    expect(snapshot(root)).toEqual(before);
  });

  it('collection form schema独立查询规则：坏稿/事务/未决及写锁下单一JSON且磁盘不变', async () => {
    vi.mocked(isInteractive).mockReturnValue(true);
    transaction(false);
    pending();
    writeFileSync(path.join(cwd, '.freelog', '1.version.json'), '{broken author draft');
    vi.mocked(collectionTargets.resolveCollectionTarget).mockResolvedValue({
      resourceId: 'collection_one',
      resourceName: 'alice/collection',
      title: '合集',
      typeCode: 'CT001',
      info: { userId: 7 },
    });
    vi.spyOn(collectionTypes, 'getCollectionTypeInfo').mockResolvedValue({
      code: 'CT001',
      name: '合集类型',
      pathLabel: '合集类型',
      attrs: [{ key: 'frequency', name: '频率' }],
      resourceConfig: { supportOptionalConfig: 2 },
    });
    vi.mocked(FServiceAPI.Storage.filesInfo).mockResolvedValue({
      ret: 0,
      errCode: 0,
      data: { metaInfoArray: [{ key: 'frequency', name: '频率', insertMode: 2 }] },
    } as never);
    vi.mocked(FServiceAPI.Resource.getAttrsInfoByKey).mockResolvedValue({
      ret: 0,
      errCode: 0,
      data: { key: 'frequency', format: 10, contentRule: { allowedElements: ['每周'] } },
    } as never);
    const lock = acquireProjectLock(cwd, 'synthetic-writer');
    try {
      const before = snapshot(root);
      expect(await run(['collection', 'form', 'schema', '--resource', 'id:collection_one', '--json'])).toBe(0);
      expect(out).toHaveLength(1);
      expect(JSON.parse(out[0]!)).toMatchObject({
        schemaVersion: 1,
        environment: 'test',
        resourceId: 'collection_one',
        resourceTypeCode: 'CT001',
        supportsOptionalConfig: true,
        reservedAttributes: [{ key: 'frequency', name: '频率' }],
        systemInputs: [{ key: 'frequency', name: '频率', format: 10, inputType: 'string', nullable: true }],
      });
      expect(err).toEqual([]);
      expect(vi.mocked(collectionTargets.resolveCollectionTarget).mock.calls.at(-1)?.[0].prompts?.isInteractive()).toBe(
        false,
      );
      expect(snapshot(root)).toEqual(before);
    } finally {
      lock.release();
    }
  });

  it.each(['market', 'node', 'exhibit'])('独立%s路由不读取或修复作者坏稿、事务或pending', async (kind) => {
    transaction(false);
    pending();
    writeFileSync(path.join(cwd, '.freelog', '1.version.json'), '{broken author draft');
    const before = snapshot(cwd);
    vi.spyOn(market, 'searchMarket').mockResolvedValue({
      page: 1,
      pageSize: 50,
      total: 0,
      hasPrevious: false,
      hasNext: false,
      data: [],
    });
    vi.spyOn(nodes, 'listOwnedNodes').mockResolvedValue({
      page: 1,
      pageSize: 50,
      total: 0,
      hasPrevious: false,
      hasNext: false,
      data: [],
    });
    vi.spyOn(exhibits, 'listExhibits').mockResolvedValue({
      page: 1,
      pageSize: 50,
      total: 0,
      hasPrevious: false,
      hasNext: false,
      data: [],
    });
    const args =
      kind === 'market'
        ? ['market', 'search']
        : kind === 'node'
          ? ['node', 'list']
          : ['exhibit', 'list', '--node', '12'];
    expect(await run([...args, '--json'])).toBe(0);
    expect(snapshot(cwd)).toEqual(before);
  });
  function transaction(valid = true) {
    if (!valid) {
      writeFileSync(transactionFilePath(cwd), '{');
      return;
    }
    const before = readFileSync(identityFilePath(cwd, 1), 'utf8');
    const after = serializeIdentity(prepareIdentityUpdate(cwd, 1, { title: '事务未来标题' }));
    const hash = (value: string) => createHash('sha256').update(value).digest('hex');
    writeFileSync(
      transactionFilePath(cwd),
      JSON.stringify({
        schemaVersion: 1,
        entries: [{ path: '1.json', before, beforeSha256: hash(before), after, afterSha256: hash(after) }],
      }),
    );
  }
  function pending() {
    writeFileSync(
      pendingOperationFilePath(cwd),
      JSON.stringify({
        schemaVersion: 2,
        operationId: '123e4567-e89b-12d3-a456-426614174000',
        kind: 'version-submit',
        resourceN: 1,
        resourceId: 'res_one',
        env: 'test',
        version: '1.0.0',
        fileSha1: 'synthetic-sha',
        createdAt: 'synthetic-created',
        state: 'sending',
      }),
    );
  }

  it.each(['status', 'show'] as const)('%s保留有效prepared事务，展示当前身份而不是事务未来状态', async (kind) => {
    transaction();
    const before = snapshot(root);
    expect(await run(kind === 'status' ? ['status'] : ['version', 'show', '--local'])).toBe(0);
    expect(snapshot(root)).toEqual(before);
    expect(out.join('\n')).not.toContain('事务未来标题');
  });

  it.each(['bad-txn', 'live-lock', 'pending'] as const)(
    'status和本地show遇到%s仍可只读且字节不变',
    async (condition) => {
      if (condition === 'bad-txn') transaction(false);
      if (condition === 'pending') pending();
      const lock = condition === 'live-lock' ? acquireProjectLock(cwd, 'synthetic-writer') : undefined;
      try {
        const before = snapshot(root);
        expect(await run(['status'])).toBe(0);
        expect(await run(['version', 'show', '--local'])).toBe(0);
        expect(snapshot(root)).toEqual(before);
      } finally {
        lock?.release();
      }
    },
  );

  const pure: string[][] = [
    ['version', 'attr', 'list'],
    ['version', 'attr', 'review'],
    ['version', 'option', 'list'],
    ['policy', 'list'],
    ['policy', 'template', 'info', 'fixture', '--json'],
    ['collection', 'policy', 'template', 'info', 'fixture', '--json'],
    ['validate', '--for', 'online'],
    ['type', 'list'],
    ['type', 'search', 'video'],
    ['type', 'info', 'VIDEO'],
    ['type', 'pick', '--type', 'VIDEO'],
    ['template', 'list'],
  ];
  it.each(pure.map((args) => ({ label: args.join(' '), args })))(
    '$label精确路径同时绕过两道写锁且不读/修坏txn或pending',
    async ({ args }) => {
      transaction(false);
      pending();
      const lock = acquireProjectLock(cwd, 'synthetic-writer');
      try {
        const before = snapshot(root);
        expect(await run(args)).toBe(0);
        expect(snapshot(root)).toEqual(before);
      } finally {
        lock.release();
      }
    },
  );

  it.each([
    ['policy', 'template', 'list'],
    ['collection', 'policy', 'template', 'list'],
  ])('混合%s模板list在JSON或非TTY浏览模式保留坏txn、锁、pending', async (...parts) => {
    const args = parts as string[];
    transaction(false);
    pending();
    const lock = acquireProjectLock(cwd, 'synthetic-writer');
    try {
      const before = snapshot(root);
      expect(await run(args)).toBe(0);
      vi.mocked(isInteractive).mockReturnValue(true);
      expect(await run([...args, '--json'])).toBe(0);
      expect(snapshot(root)).toEqual(before);
    } finally {
      lock.release();
    }
  });

  it.each([
    ['policy', 'template', 'list'],
    ['collection', 'policy', 'template', 'list'],
  ])('混合%s模板list普通TTY有apply能力，pending仍阻止动作', async (...parts) => {
    vi.mocked(isInteractive).mockReturnValue(true);
    pending();
    const before = snapshot(root);
    expect(await run([...(parts as string[]), '--yes', '--json'])).toBe(0);
    expect(await run([...(parts as string[]), '--yes'])).toBe(6);
    expect(err.join('\n')).toContain('未完成');
    expect(snapshot(root)).toEqual(before);
  });

  it.each([
    ['policy', 'template', 'list'],
    ['collection', 'policy', 'template', 'list'],
  ])('混合%s模板list普通TTY仍尊重已有写锁', async (...parts) => {
    vi.mocked(isInteractive).mockReturnValue(true);
    const lock = acquireProjectLock(cwd, 'synthetic-writer');
    try {
      const before = snapshot(root);
      expect(await run(parts as string[])).toBe(1);
      expect(snapshot(root)).toEqual(before);
    } finally {
      lock.release();
    }
  });

  it.each([
    ['policy', 'template', 'list'],
    ['collection', 'policy', 'template', 'list'],
  ])('混合%s模板list普通TTY先恢复有效txn，再空目录安全退出', async (...parts) => {
    vi.mocked(isInteractive).mockReturnValue(true);
    transaction();
    expect(await run(parts as string[])).toBe(0);
    expect(readIdentity(cwd, 1).title).toBe('事务未来标题');
    expect(existsSync(transactionFilePath(cwd))).toBe(false);
    expect(readDraft(cwd, 1)).toBeDefined();
  });

  it('正常写命令仍先前滚可信txn，再完成工作稿描述修改', async () => {
    writeDraft(cwd, 1, { fromVersion: '1.0.0', description: '原描述' });
    transaction();
    vi.mocked(FServiceAPI.Resource.info).mockResolvedValue({
      ret: 0,
      errCode: 0,
      data: { resourceId: 'res_one', userId: 7, subjectType: 1, status: 4, latestVersion: '1.0.0' },
    } as never);
    expect(await run(['version', 'draft', 'description', '--description', '目标新描述'])).toBe(0);
    expect(readIdentity(cwd, 1).title).toBe('事务未来标题');
    expect(existsSync(transactionFilePath(cwd))).toBe(false);
    expect(readDraft(cwd, 1)?.description).toBe('目标新描述');
  });

  it.each([
    ['version', 'option', 'rm', 'missing'],
    ['version', 'attr', 'review', 'discard', 'missing'],
    ['policy', 'template', 'apply', 'fixture'],
    ['collection', 'policy', 'template', 'apply', 'fixture'],
  ])('写入口%s继续受pending门禁阻止', async (...parts) => {
    pending();
    const before = snapshot(root);
    expect(await run(parts as string[])).toBe(6);
    expect(err.join('\n')).toContain('未完成');
    expect(snapshot(root)).toEqual(before);
  });

  it('只读仍执行空selector语法校验，不能先修复事务', async () => {
    transaction();
    const before = snapshot(root);
    expect(await run(['status', '--resource', '', '--json'])).toBe(4);
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]!)).toEqual({
      code: 'IDENTITY_RESOURCE_NOT_FOUND',
      message: '找不到资源选择器 ',
      category: 'not_found',
      outcome: 'error',
    });
    expect(snapshot(root)).toEqual(before);
  });

  it('只读当前身份损坏仍报原错，不执行有效事务去修复', async () => {
    transaction();
    writeFileSync(identityFilePath(cwd, 1), '{');
    const before = snapshot(root);
    expect(await run(['version', 'show', '--local', '--json'])).toBe(1);
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]!)).toEqual({
      code: 'IDENTITY_INVALID',
      message: '身份文件 1.json 无法解析',
      category: 'other',
      outcome: 'error',
    });
    expect(snapshot(root)).toEqual(before);
  });
});

/** ERR01：真实命令→默认SDK→404/已核成功null，只替换传输及合成凭据，不mock资源用例。 */
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runCli } from '../../src/bin/program';
import { bootstrapPlatform } from '../../src/platform/bootstrap';
import { FUtil } from '../../src/platform/api';
import { getAuthSearchCwd, setAuthSearchCwd } from '../../src/local/auth';
import { createIdentity, identityFilePath } from '../../src/local/identity';
import { draftFilePath, writeDraft } from '../../src/local/draft';
import { resetEnvForTests } from '../../src/domain/env';
import { loginDomainWorkspace } from '../helpers/domain-workspace';

const { AxiosError } = createRequire(new URL('../../../tools-lib/package.json', import.meta.url))('axios');
const resourceId = 'a'.repeat(24),
  originalAdapter = FUtil.Axios.defaults.adapter;
let cwd: string, homeDir: string, previousAuthCwd: string;
beforeEach(async () => {
  previousAuthCwd = getAuthSearchCwd();
  cwd = mkdtempSync(path.join(os.tmpdir(), 'freelog-resource-http404-'));
  homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-resource-http404-home-'));
  vi.spyOn(os, 'homedir').mockReturnValue(homeDir);
  await loginDomainWorkspace(cwd, homeDir);
  bootstrapPlatform();
  createIdentity(cwd, {
    subject: 'resource',
    resourceId,
    resourceName: 'alice/missing',
    name: 'missing',
    title: '本地标题保持',
    typeCode: 'RT005001',
    filePath: 'image.png',
    env: 'test',
  });
  writeDraft(cwd, 1, {
    fromVersion: '1.0.0',
    description: '保留原稿',
    fileSha1: 'b'.repeat(40),
    filename: 'image.png',
  });
});
afterEach(() => {
  FUtil.Axios.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
  setAuthSearchCwd(previousAuthCwd);
  resetEnvForTests();
  rmSync(cwd, { recursive: true, force: true });
  rmSync(homeDir, { recursive: true, force: true });
});

const commands = [
  ['resource', 'show'],
  ['status'],
  ['update', '--title', '权限测试'],
  ['version', 'description', '--version', '1.0.0', '--description', '权限测试'],
  ['online'],
  ['offline'],
  ['validate', '--for', 'online'],
] as const;

it.each([
  ['', 'UPDATE_TITLE_REQUIRED', '请输入资源标题'],
  ['  \t  ', 'UPDATE_TITLE_REQUIRED', '请输入资源标题'],
  ['题'.repeat(101), 'UPDATE_TITLE_LONG', '标题不能超过100个字符'],
])('update 对非法标题 %j 在联网前返回输入错误', async (title, code, message) => {
  const files = [identityFilePath(cwd, 1), draftFilePath(cwd, 1)];
  const before = files.map((file) => readFileSync(file));
  const request = vi.fn(async () => {
    throw new Error('UNEXPECTED_SYNTHETIC_REQUEST');
  });
  FUtil.Axios.defaults.adapter = request;
  const out: string[] = [],
    err: string[] = [];

  const exitCode = await runCli(
    ['update', '--resource', 'id:' + resourceId, '--title', title, '--yes', '--json', '--env', 'test', '--cwd', cwd],
    { from: 'user', writeOut: (value) => out.push(value), writeErr: (value) => err.push(value) },
  );

  expect(exitCode).toBe(2);
  expect(out.map((value) => JSON.parse(value))).toEqual([{ code, message, category: 'input', outcome: 'error' }]);
  expect(err).toEqual([]);
  expect(request).not.toHaveBeenCalled();
  expect(files.map((file) => readFileSync(file))).toEqual(before);
});

it.each(commands.flatMap((args) => ['http404', 'success-null'].map((response) => ({ args, response }))))(
  '$args读取$response时区分HTTP错误与资源缺失，零写入且身份稿不变',
  async ({ args, response }) => {
    const before = [identityFilePath(cwd, 1), draftFilePath(cwd, 1)].map((f) => readFileSync(f));
    const requests: { method: string | undefined; url: string | undefined }[] = [],
      out: string[] = [],
      err: string[] = [];
    FUtil.Axios.defaults.adapter = async (config) => {
      requests.push({ method: config.method, url: config.url });
      if (config.method !== 'get' || config.url !== '/v2/resources/' + resourceId)
        throw new Error('UNEXPECTED_SYNTHETIC_REQUEST');
      if (response === 'success-null')
        return {
          config,
          status: 200,
          statusText: 'OK',
          headers: {},
          data: { ret: 0, errCode: 0, msg: 'success', data: null },
        };
      throw new AxiosError(
        'SYNTHETIC_HTTP_PRIVATE_MESSAGE',
        'ERR_BAD_REQUEST',
        config,
        { secret: 'SYNTHETIC_REQUEST' },
        { config, status: 404, statusText: 'Not Found', headers: {}, data: { msg: 'SYNTHETIC_UNTRUSTED_BODY' } },
      );
    };
    const status = await runCli(
      [...args, '--resource', 'id:' + resourceId, '--yes', '--json', '--env', 'test', '--cwd', cwd],
      {
        from: 'user',
        writeOut: (text) => {
          out.push(text);
        },
        writeErr: (text) => {
          err.push(text);
        },
      },
    );
    expect(status).toBe(response === 'success-null' ? 4 : 1);
    expect(err).toEqual([]);
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0])).toEqual(
      response === 'success-null'
        ? {
            code: 'RESOURCE_NOT_FOUND',
            message: '资源不存在，请检查资源ID',
            category: 'not_found',
            outcome: 'error',
          }
        : {
            code: 'PLATFORM_HTTP_NOT_FOUND',
            message: '平台接口或请求目标不存在，请检查目标及服务状态',
            category: 'other',
            outcome: 'error',
          },
    );
    expect(requests).toEqual([{ method: 'get', url: '/v2/resources/' + resourceId }]);
    expect([identityFilePath(cwd, 1), draftFilePath(cwd, 1)].map((f) => readFileSync(f))).toEqual(before);
  },
);

it.each(['ECONNRESET', 'ETIMEDOUT', 'suspended', 'expired', 'rejected'])(
  'R2–R4 resource show %s 使用统一出口和正确的后续动作',
  async (scenario) => {
    const before = [identityFilePath(cwd, 1), draftFilePath(cwd, 1)].map((file) => readFileSync(file));
    const out: string[] = [],
      err: string[] = [];
    let signal: AbortSignal | undefined;
    const read = vi.fn(async (config) => {
      expect(config.method).toBe('get');
      if (scenario === 'expired' || scenario === 'rejected')
        return {
          config,
          status: 200,
          statusText: 'OK',
          headers: {},
          data: {
            ret: 0,
            errCode: scenario === 'expired' ? 30 : 9,
            msg: '平台拒绝查看该资源',
            data: null,
          },
        };
      if (scenario === 'suspended') {
        signal = config.signal;
        return new Promise<never>(() => undefined);
      }
      throw new AxiosError('SYNTHETIC_DO_NOT_SHOW', scenario);
    });
    FUtil.Axios.defaults.adapter = read;
    if (scenario === 'suspended') vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const status = runCli(['resource', 'show', resourceId, '--json', '--env', 'test', '--cwd', cwd], {
        from: 'user',
        writeOut: (s) => out.push(s),
        writeErr: (s) => err.push(s),
      });
      if (scenario === 'suspended') {
        await vi.advanceTimersByTimeAsync(30_000);
        expect(signal?.aborted).toBe(true);
      }
      const expected =
        scenario === 'expired'
          ? [3, 'PLATFORM_UNAUTHORIZED', 'auth']
          : scenario === 'rejected'
            ? [5, 'PLATFORM_REQUEST_REJECTED', 'rejected']
            : [1, 'RESOURCE_INFO_REQUEST_FAILED', 'other'];
      expect(await status).toBe(expected[0]);
      expect(err).toEqual([]);
      expect(out).toHaveLength(1);
      const result = JSON.parse(out[0]);
      expect(result).toMatchObject({ code: expected[1], category: expected[2], outcome: 'error' });
      if (expected[0] === 1) {
        expect(result.message).toContain('检查网络或代理');
        expect(result.message).not.toMatch(/登录|SYNTHETIC/);
      }
      if (scenario === 'rejected') expect(result.message).toBe('平台拒绝查看该资源');
      expect(read).toHaveBeenCalledOnce();
      expect([identityFilePath(cwd, 1), draftFilePath(cwd, 1)].map((file) => readFileSync(file))).toEqual(before);
    } finally {
      vi.useRealTimers();
    }
  },
);

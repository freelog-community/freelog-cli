import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installRemoteTemplate } from '../../../src/domain/init/scaffold';
import { getTemplate } from '../../../src/domain/init/templates';

const processPort = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock('execa', () => ({ execa: processPort.execute }));
// RED must never invoke the legacy implementation's real npm/tar.
vi.mock('node:child_process', async (original) => {
  const actual = await original<typeof import('node:child_process')>();
  const { promisify } = await import('node:util');
  return {
    ...actual,
    execFile: Object.assign(vi.fn(), {
      [promisify.custom]: async () => {
        throw new Error('LEGACY_PROCESS_FORBIDDEN');
      },
    }),
  };
});

describe('远端模板安装：主流执行器、精确参数及副作用', () => {
  let root: string, target: string, temp: string;
  let manifest: unknown, templateKind: 'directory' | 'file' | 'missing' | 'link';
  let includeNested: boolean;
  const item = getTemplate('vite-vue', 'theme');
  beforeEach(() => {
    vi.resetAllMocks();
    root = mkdtempSync(path.join(os.tmpdir(), 'freelog-remote-template-'));
    temp = path.join(root, '用户 &(safe)^%!');
    mkdirSync(temp);
    target = path.join(root, 'target');
    mkdirSync(target);
    vi.spyOn(os, 'tmpdir').mockReturnValue(temp);
    manifest = { id: item.id, npmName: item.npmName, version: item.version, tags: ['runtime', 'theme', 'widget'] };
    templateKind = 'directory';
    includeNested = false;
    processPort.execute.mockImplementation(async (command: string, args: string[]) => {
      if (command === 'npm') return { stdout: JSON.stringify([{ filename: 'fixed-package.tgz' }]), stderr: '' };
      const pkg = path.join(args.at(-1)!, 'package');
      mkdirSync(pkg, { recursive: true });
      writeFileSync(path.join(pkg, 'template.manifest.json'), JSON.stringify(manifest));
      const dir = path.join(pkg, 'template');
      if (templateKind === 'directory') {
        mkdirSync(dir);
        writeFileSync(path.join(dir, 'package.json'), 'unchanged <%= projectName %>');
        if (includeNested) {
          mkdirSync(path.join(dir, 'src', 'components', 'deep'), { recursive: true });
          mkdirSync(path.join(dir, 'public'));
          writeFileSync(path.join(dir, 'src', 'main.js'), 'import "./components/deep/View.vue";\r\n');
          writeFileSync(path.join(dir, 'src', 'components', 'deep', 'View.vue'), '<template>嵌套源码</template>\n');
          writeFileSync(path.join(dir, 'public', 'icons.svg'), '<svg>静态资源</svg>\n');
        }
      }
      if (templateKind === 'file') writeFileSync(dir, 'not a directory');
      if (templateKind === 'link') {
        const actual = path.join(pkg, 'actual');
        mkdirSync(actual);
        symlinkSync(actual, dir, 'junction');
      }
      return { stdout: '', stderr: '' };
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });
  const run = () => installRemoteTemplate({ template: item, targetDir: target });

  it('npm使用PATH与独立argv，禁脚本且中文/特殊字符路径不拼命令', async () => {
    await run();
    const [command, args, options] = processPort.execute.mock.calls[0]!;
    expect(command).toBe('npm');
    expect(args.slice(0, 5)).toEqual([
      'pack',
      `${item.npmName}@4.0.0`,
      '--ignore-scripts',
      '--json',
      '--pack-destination',
    ]);
    expect(args).toHaveLength(6);
    expect(args[5]).toContain('用户 &(safe)^%!');
    expect(options).toMatchObject({
      shell: false,
      preferLocal: false,
      windowsHide: true,
      timeout: 60_000,
      maxBuffer: 4 * 1024 * 1024,
      stripFinalNewline: false,
    });
    const [extractCommand, extractArgs, extractOptions] = processPort.execute.mock.calls[1]!;
    expect(extractCommand).toBe(process.execPath);
    expect(extractArgs.slice(0, 2)).toEqual(['--input-type=commonjs', '-e']);
    expect(extractArgs.at(-2)).toContain('fixed-package.tgz');
    expect(extractOptions).toMatchObject({
      timeout: 30_000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
      shell: false,
      stripFinalNewline: false,
    });
    expect(readFileSync(path.join(target, 'package.json'), 'utf8')).toBe('unchanged <%= projectName %>');
    expect(readdirSync(temp)).toEqual([]);
  });

  it.each(['target', 'source', 'both'] as const)(
    '中文路径%s完整保留src/public及深层源码，临时内容只在复制结束后清理',
    async (chinese) => {
      // ASCII源到中文目标会稳定暴露Node22/Windows原生cpSync的静默漏目录。
      if (chinese === 'target') {
        temp = path.join(root, 'ascii-temp');
        mkdirSync(temp);
        vi.mocked(os.tmpdir).mockReturnValue(temp);
      }
      if (chinese !== 'source') {
        target = path.join(root, '中文 工程');
        mkdirSync(target);
      }
      includeNested = true;
      await run();
      expect(readFileSync(path.join(target, 'src', 'main.js'), 'utf8')).toBe(
        'import "./components/deep/View.vue";\r\n',
      );
      expect(readFileSync(path.join(target, 'src', 'components', 'deep', 'View.vue'), 'utf8')).toBe(
        '<template>嵌套源码</template>\n',
      );
      expect(readFileSync(path.join(target, 'public', 'icons.svg'), 'utf8')).toBe('<svg>静态资源</svg>\n');
      expect(readdirSync(temp)).toEqual([]);
    },
  );

  it('npm不可用固定失败，零解包、目标不变且不探测where.exe', async () => {
    processPort.execute.mockRejectedValueOnce(Object.assign(new Error('SYNTHETIC_PRIVATE_ERROR'), { code: 'ENOENT' }));
    await expect(run()).rejects.toMatchObject({
      code: 'TEMPLATE_DOWNLOAD_FAILED',
      message: `模板下载失败：${item.id}`,
    });
    expect(processPort.execute).toHaveBeenCalledTimes(1);
    expect(processPort.execute.mock.calls[0]![0]).toBe('npm');
    expect(readdirSync(target)).toEqual([]);
    expect(readdirSync(temp)).toEqual([]);
  });

  it.each([
    null,
    [],
    7,
    'text',
    {},
    { id: 'wrong' },
    { id: 'vite-vue', npmName: '@freelog-cli/template-vite-vue', version: '4.0.0', tags: ['runtime', 'theme'] },
  ])('manifest=%j统一拒绝不写目标', async (value) => {
    manifest = value;
    await expect(run()).rejects.toMatchObject({ code: 'TEMPLATE_INVALID' });
    expect(readdirSync(target)).toEqual([]);
    expect(readdirSync(temp)).toEqual([]);
  });

  it.each(['file', 'missing', 'link'] as const)('template为%s不是真实目录，统一拒绝', async (kind) => {
    templateKind = kind;
    await expect(run()).rejects.toMatchObject({ code: 'TEMPLATE_INVALID' });
    expect(readdirSync(target)).toEqual([]);
    expect(existsSync(temp)).toBe(true);
  });

  it.each(['pack-timeout', 'pack-output', 'extract-timeout', 'extract-output'] as const)(
    '%s固定错误，不重跑且保留目标/home',
    async (failure) => {
      const home = path.join(root, 'home');
      mkdirSync(home);
      writeFileSync(path.join(home, 'keep'), 'synthetic home bytes');
      const execute = processPort.execute.getMockImplementation()!;
      processPort.execute.mockImplementation(async (command: string, args: string[], options: unknown) => {
        if (failure.startsWith(command === 'npm' ? 'pack' : 'extract'))
          throw new Error('SYNTHETIC_PRIVATE_PROCESS_ERROR');
        return execute(command, args, options);
      });
      await expect(run()).rejects.toMatchObject({
        code: failure.startsWith('extract') ? 'TEMPLATE_EXTRACT_FAILED' : 'TEMPLATE_DOWNLOAD_FAILED',
        message: failure.startsWith('extract') ? `模板解包失败：${item.id}` : `模板下载失败：${item.id}`,
      });
      expect(processPort.execute).toHaveBeenCalledTimes(failure.startsWith('extract') ? 2 : 1);
      expect(readdirSync(target)).toEqual([]);
      expect(readFileSync(path.join(home, 'keep'), 'utf8')).toBe('synthetic home bytes');
      expect(readdirSync(temp)).toEqual([]);
    },
  );
});

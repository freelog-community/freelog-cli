import { readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCommandSync } from '../../packages/cli/src/platform/os/process.mjs';
import { repositoryRoot } from './code-targets.mjs';

const cliRoot = path.join(repositoryRoot, 'packages/cli');

export function focusedFilters(selectors) {
  if (!selectors.length) throw new Error('用法：pnpm test:focus [--workers 1|2|4] tests/<文件或目录> [...]');
  const testsRoot = realpathSync(path.join(cliRoot, 'tests'));
  const filters = selectors.map((selector) => {
    const relative = selector.replaceAll('\\', '/').replace(/\/$/u, '');
    const parts = relative.split('/');
    if (
      parts[0] !== 'tests' ||
      parts.length < 2 ||
      parts.slice(1).some((part) => !part || part === '.' || part === '..')
    )
      throw new Error('请选择 tests/ 下的文件或目录，不接受 Vitest 参数');

    const selected = path.join(testsRoot, ...parts.slice(1));
    const target = statSync(selected, { throwIfNoEntry: false });
    if (!target) throw new Error(`找不到测试路径：${selector}`);
    const actual = realpathSync(selected);
    const offRoot = path.relative(testsRoot, actual);
    if (!offRoot || path.isAbsolute(offRoot) || offRoot.split(path.sep)[0] === '..')
      throw new Error('测试路径必须位于主 CLI 的 tests/ 内');

    if (target.isFile() && actual.endsWith('.test.ts')) return actual;
    if (
      target.isDirectory() &&
      readdirSync(actual, { recursive: true, withFileTypes: true }).some(
        (entry) => entry.isFile() && entry.name.endsWith('.test.ts'),
      )
    )
      return actual + path.sep;
    throw new Error(`路径下没有主 CLI 测试文件：${selector}`);
  });
  return [...new Set(filters)];
}

export function focusedArguments(argv) {
  const parallel = argv[0] === '--workers';
  const workers = parallel ? argv[1] : '1';
  if (!['1', '2', '4'].includes(workers)) throw new Error('--workers 只接受 1、2 或 4');
  const filters = focusedFilters(parallel ? argv.slice(2) : argv);
  return [
    '--fail-if-no-match',
    '--filter',
    '@freelog/cli',
    'exec',
    'vitest',
    'run',
    `--maxWorkers=${workers}`,
    '--minWorkers=1',
    ...filters,
  ];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    // Vitest loads the main CLI's isolation setup and reads previously built workspace dependencies.
    const result = runCommandSync('pnpm', focusedArguments(process.argv.slice(2)), {
      cwd: repositoryRoot,
      stdio: 'inherit',
    });
    if (result.status === null) throw new Error('定向测试未正常结束');
    process.exitCode = result.status;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

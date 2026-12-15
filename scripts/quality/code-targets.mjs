/** Enumerate active code explicitly; templates, historical material and private inputs are not tool targets. */
import { lstatSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const activeCodeRoots = Object.freeze([
  'packages/auth-cli/src',
  'packages/auth-cli/tests',
  'packages/cli/src',
  'packages/cli/tests',
  'packages/cli/scripts',
  'packages/tools-lib/src',
  'scripts',
  'test',
]);
export const activeCodeConfigs = Object.freeze([
  'packages/auth-cli/tsup.config.ts',
  'packages/auth-cli/vitest.config.ts',
  'eslint.config.mjs',
  'prettier.config.mjs',
  'packages/cli/tsup.config.ts',
  'packages/cli/vitest.config.ts',
  'packages/tools-lib/tsup.config.ts',
]);
const excludedDirectories = new Set([
  'node_modules',
  'dist',
  'coverage',
  'archive',
  '__snapshots__',
  '.git',
  '.artifacts',
  '.freelog',
]);
const codeExtension = /\.(?:[cm]?[jt]s|[jt]sx)$/u;

/** Repository-relative predicate shared by lint, formatting and their scope tests. */
export function isActiveCodeFile(relativePath) {
  const file = relativePath.replaceAll('\\', '/');
  if (file.startsWith('/') || file.split('/').some((part) => part === '..' || excludedDirectories.has(part)))
    return false;
  if (file.startsWith('test/fixtures/')) return false; // Uploaded/sample artifacts, not executable test apparatus.
  return (
    activeCodeConfigs.includes(file) ||
    (codeExtension.test(file) && activeCodeRoots.some((directory) => file.startsWith(`${directory}/`)))
  );
}

/** Fail on absent scope, symlinks or empty inventories instead of silently weakening the gate. */
export function activeCodeFiles(root = repositoryRoot) {
  const files = new Set();
  const visit = (relative) => {
    const absolute = path.join(root, relative);
    const stat = lstatSync(absolute);
    if (stat.isSymbolicLink()) throw new Error(`QUALITY_CODE_SYMLINK: ${relative}`);
    if (stat.isDirectory()) {
      for (const entry of readdirSync(absolute).sort()) {
        if (excludedDirectories.has(entry) || `${relative}/${entry}` === 'test/fixtures') continue;
        visit(`${relative}/${entry}`);
      }
    } else if (stat.isFile() && isActiveCodeFile(relative)) files.add(relative);
  };
  for (const directory of activeCodeRoots) visit(directory);
  for (const file of activeCodeConfigs) {
    if (!lstatSync(path.join(root, file)).isFile()) throw new Error(`QUALITY_CODE_CONFIG: ${file}`);
    files.add(file);
  }
  if (files.size === 0) throw new Error('QUALITY_CODE_EMPTY: no active code files');
  return [...files].sort();
}

/** Explicit input is for isolated tests; production commands always enumerate the complete scope. */
export function assertCodeFileList(files, root = repositoryRoot) {
  if (!Array.isArray(files) || files.length === 0 || new Set(files).size !== files.length)
    throw new Error('QUALITY_CODE_EMPTY_OR_DUPLICATE');
  for (const file of files) {
    if (typeof file !== 'string' || !isActiveCodeFile(file)) throw new Error('QUALITY_CODE_TARGET_INVALID');
    const stat = lstatSync(path.join(root, file));
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('QUALITY_CODE_TARGET_INVALID');
  }
}

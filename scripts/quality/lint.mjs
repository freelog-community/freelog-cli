/** Read-only ESLint gate over the exact active source inventory; no automatic fixes or empty success. */
import { ESLint } from 'eslint';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { activeCodeFiles, assertCodeFileList, repositoryRoot } from './code-targets.mjs';

export async function lintSources({
  root = repositoryRoot,
  files = activeCodeFiles(root),
  configFile = path.join(root, 'eslint.config.mjs'),
} = {}) {
  assertCodeFileList(files, root);
  const eslint = new ESLint({ cwd: root, overrideConfigFile: configFile, errorOnUnmatchedPattern: true, fix: false });
  const results = await eslint.lintFiles(files);
  if (
    results.length !== files.length ||
    results.some((result) => result.fatalErrorCount || result.errorCount || result.warningCount)
  ) {
    const formatter = await eslint.loadFormatter('stylish');
    const summary = formatter.format(results);
    const error = new Error('QUALITY_LINT_FAILED');
    error.diagnostics = summary;
    throw error;
  }
  return { filesChecked: results.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 2)
      throw new Error('QUALITY_LINT_ARGUMENTS: this gate always checks the complete active scope');
    console.log(JSON.stringify(await lintSources()));
  } catch (error) {
    if (typeof error.diagnostics === 'string') console.error(error.diagnostics);
    console.error(error.message);
    process.exitCode = 1;
  }
}

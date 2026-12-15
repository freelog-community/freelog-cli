/** Command entry only; the version-pinned OS workaround is shared in platform/os. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareMacosPty } from '../../packages/cli/src/platform/os/macos-pty.mjs';
export { prepareMacosPty };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 2) throw new Error('MAC_PTY_NO_ARGUMENTS');
    console.log(JSON.stringify(prepareMacosPty()));
  } catch (error) {
    console.error(
      error instanceof Error && /^MAC_PTY_/u.test(error.message) ? error.message : 'MAC_PTY_PREPARATION_FAILED',
    );
    process.exitCode = 1;
  }
}

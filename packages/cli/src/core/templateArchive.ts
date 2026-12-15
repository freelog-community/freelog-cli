import * as nodeModule from 'node:module';
import { execa } from 'execa';

// Static program only. Package module, archive and owned destination are separate argv.
// Validate the entire archive before the first extraction write; tar's default path
// rewriting/skipping is insufficient for the CLI's all-or-nothing template boundary.
const EXTRACT_PROGRAM = String.raw`
const path = require('node:path');
const [modulePath, archive, destination] = process.argv.slice(1);
const tar = require(modulePath);
try {
  let entries = 0;
  tar.t({ file: archive, sync: true, strict: true, onReadEntry(entry) {
    const name = entry.path;
    const parts = name.replaceAll('\\', '/').split('/');
    if (!name || path.posix.isAbsolute(name) || path.win32.isAbsolute(name)
      || /^[A-Za-z]:/.test(name) || parts.includes('..')
      || parts[0] !== 'package' || !['File', 'OldFile', 'Directory'].includes(entry.type)) {
      throw new Error('UNSAFE_TEMPLATE_ARCHIVE');
    }
    entries += 1;
  }});
  if (!entries) throw new Error('EMPTY_TEMPLATE_ARCHIVE');
  tar.x({ file: archive, cwd: destination, sync: true, strict: true, preservePaths: false });
} catch {
  process.stderr.write('TEMPLATE_ARCHIVE_REJECTED\n');
  process.exitCode = 1;
}
`;

/** Isolated synchronous tar work stops before the caller cleans its temporary directory. */
export async function extractTemplateArchive(archive: string, destination: string): Promise<void> {
  await execa(
    process.execPath,
    [
      '--input-type=commonjs',
      '-e',
      EXTRACT_PROGRAM,
      nodeModule.createRequire(import.meta.url).resolve('tar'),
      archive,
      destination,
    ],
    {
      cwd: destination,
      shell: false,
      preferLocal: false,
      windowsHide: true,
      timeout: 30_000,
      maxBuffer: 4 * 1024 * 1024,
      stripFinalNewline: false,
      verbose: 'none',
    },
  );
}

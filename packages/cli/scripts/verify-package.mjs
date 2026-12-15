import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertPackageFileAllowed, defaultRunner, verifyInstalledPackage } from '../../../scripts/release/core.mjs';

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repositoryDir = path.resolve(packageDir, '../..');
/** Verify one owned package workspace, preserve both failure stages, and report success only after cleanup. */
export async function verifyPackage({
  runner = defaultRunner,
  io = fs,
  verifyInstalled = verifyInstalledPackage,
  write = (message) => process.stdout.write(message),
  reportFailure = (stage, reason) =>
    process.stderr.write(`package verification failed during ${stage}${reason ? `: ${reason}` : ''}\n`),
} = {}) {
  let scratchDir;
  let sourcePackage;
  let stage = 'scratch';
  let commandFailure;
  const failures = [];

  function safeReport(stage, reason) {
    try {
      reportFailure(stage, reason);
    } catch {
      // Diagnostics are best-effort; they cannot replace failures or prevent owned cleanup.
    }
  }

  function run(command, args, cwd) {
    const result = runner(command, args, { cwd, timeoutMs: 300_000 });
    if (result?.timedOut) commandFailure = 'timeout';
    else if (!result || result.error || (!Number.isInteger(result.status) && !result.signal))
      commandFailure = 'execution';
    else if (result.signal) commandFailure = 'signal';
    else if (result.status !== 0) commandFailure = `exit ${result.status}`;
    if (commandFailure) throw new Error(`Package verification ${args[0]} failed: ${commandFailure}`);
    return result.stdout;
  }

  try {
    scratchDir = await io.mkdtemp(path.join(os.tmpdir(), 'freelog-cli-pack-'));
    stage = 'source-package';
    sourcePackage = JSON.parse(await io.readFile(path.join(packageDir, 'package.json'), 'utf8'));
    stage = 'pack';
    const packed = JSON.parse(run('npm', ['pack', '--json', '--pack-destination', scratchDir], packageDir));
    stage = 'manifest';
    if (
      !Array.isArray(packed) ||
      packed.length !== 1 ||
      packed[0].name !== sourcePackage.name ||
      packed[0].version !== sourcePackage.version ||
      typeof packed[0].filename !== 'string' ||
      path.basename(packed[0].filename) !== packed[0].filename ||
      !Array.isArray(packed[0].files) ||
      packed[0].files.length === 0
    )
      throw new Error('Package manifest differs from approved source');
    for (const file of packed[0].files) assertPackageFileAllowed(file.path);
    const tarball = path.join(scratchDir, packed[0].filename);
    const installDir = path.join(scratchDir, 'install');
    stage = 'install';
    await io.mkdir(installDir);
    run(
      'npm',
      [
        'install',
        '--ignore-scripts',
        '--no-package-lock',
        '--no-audit',
        '--no-fund',
        '--registry',
        'https://registry.npmjs.org/',
        '--prefix',
        installDir,
        tarball,
      ],
      scratchDir,
    );
    stage = 'installed-package';
    await verifyInstalled(repositoryDir, installDir, sourcePackage.version, runner);
  } catch (error) {
    failures.push(error);
    safeReport(stage, commandFailure);
  }
  if (scratchDir !== undefined) {
    try {
      // Native cross-platform retries are finite; never retry pack/install or delete other runs.
      await io.rm(scratchDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch (error) {
      failures.push(error);
      safeReport('cleanup');
    }
  }
  if (failures.length === 2) throw new AggregateError(failures, 'Package verification and cleanup failed');
  if (failures.length === 1) throw failures[0];
  write(
    `package smoke passed: ${sourcePackage.name}@${sourcePackage.version}; runtime-only package, online documentation\n`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await verifyPackage();
  } catch {
    // Stage diagnostics above are fixed safe text; unknown errors/stacks may contain private output.
    process.exitCode = 1;
  }
}

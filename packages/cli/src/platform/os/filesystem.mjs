import fs from 'node:fs';

/** Preserve the existing durability contract; Windows cannot open directories for fsync here. */
export function syncDirectory(directory, { platform = process.platform, io = fs } = {}) {
  if (platform === 'win32') return;
  let fd;
  try {
    fd = io.openSync(directory, 'r');
    io.fsyncSync(fd);
  } catch (error) {
    if (!['EINVAL', 'ENOTSUP', 'EISDIR'].includes(error?.code)) throw error;
  } finally {
    if (fd !== undefined) io.closeSync(fd);
  }
}

/** Git executable-mode identity is observable on POSIX, not the Windows working tree. */
export function executableModeFingerprint(file, platform = process.platform) {
  if (platform === 'win32') return '';
  return fs.lstatSync(file).mode & 0o111 ? 'executable\0' : 'regular\0';
}

/** Compare the working-tree executable bit with Git's mode without inventing Windows bits. */
export function matchesGitExecutableMode(file, gitMode, platform = process.platform) {
  if (platform === 'win32') return true;
  return Boolean(fs.lstatSync(file).mode & 0o111) === (gitMode === '100755');
}

/** Explicit node-pty 1.1.0 archive-mode workaround, confined to disposable macOS CI. */
import { accessSync, chmodSync, constants, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const repository = realpathSync(fileURLToPath(new URL('../../../../../', import.meta.url)));
// Official npm 1.1.0 archive, integrity verified before recording these exact helper bytes.
const digests = Object.freeze({
  arm64: '21c589109bca43e287df884f3c34ab888033a83927ea7d273949ac5030583f26',
  x64: '46a4455777c6122d7e71cd706ea4b37b19bedd297684be8b6dabb833ff2a3965',
});
const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const check = (value, code) => {
  if (!value) throw new Error(code);
};
const inside = (root, file) => {
  const relative = path.relative(root, file);
  return relative !== '' && !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative);
};
const actualPermissions = {
  mode: (file) => lstatSync(file).mode & 0o7777,
  chmod: chmodSync,
  executable: (file) => {
    try {
      accessSync(file, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  },
};

/** Injected permission IO is used only by isolated tests; live entry always uses OS permission checks. */
export function prepareMacosPty({
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  repoRoot = repository,
  packageRoot,
  nativeDirectory,
  permissions = actualPermissions,
} = {}) {
  if (platform !== 'darwin') return { status: 'NOT_APPLICABLE', platform };
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_OS === 'macOS', 'MAC_PTY_CI_ONLY');
  check(
    typeof env.GITHUB_WORKSPACE === 'string' &&
      path.resolve(env.GITHUB_WORKSPACE) === repoRoot &&
      realpathSync(env.GITHUB_WORKSPACE) === repoRoot &&
      realpathSync(repoRoot) === repoRoot,
    'MAC_PTY_WORKSPACE',
  );
  check(Object.hasOwn(digests, arch), 'MAC_PTY_ARCH');
  const modules = path.join(repoRoot, 'node_modules');
  check(realpathSync(modules) === modules, 'MAC_PTY_MODULES');
  packageRoot ??= realpathSync(path.dirname(require.resolve('node-pty/package.json')));
  check(inside(modules, packageRoot) && realpathSync(packageRoot) === packageRoot, 'MAC_PTY_PACKAGE_PATH');
  const pkg = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
  check(pkg.name === 'node-pty' && pkg.version === '1.1.0', 'MAC_PTY_PACKAGE_VERSION');
  if (nativeDirectory === undefined) {
    const utilsFile = require.resolve('node-pty/lib/utils.js');
    check(realpathSync(path.dirname(path.dirname(utilsFile))) === packageRoot, 'MAC_PTY_NATIVE_PACKAGE');
    nativeDirectory = path.resolve(path.dirname(utilsFile), require(utilsFile).loadNativeModule('pty').dir);
  }
  const helper = path.join(nativeDirectory, 'spawn-helper');
  check(
    inside(packageRoot, nativeDirectory) &&
      realpathSync(nativeDirectory) === nativeDirectory &&
      realpathSync(helper) === helper &&
      lstatSync(helper).isFile() &&
      !lstatSync(helper).isSymbolicLink(),
    'MAC_PTY_HELPER_PATH',
  );
  check(digest(helper) === digests[arch], 'MAC_PTY_HELPER_BYTES');
  const beforeMode = permissions.mode(helper),
    beforeExecutable = permissions.executable(helper);
  check(Number.isInteger(beforeMode) && beforeMode >= 0 && beforeMode <= 0o7777, 'MAC_PTY_MODE');
  const expectedMode = beforeExecutable ? beforeMode : beforeMode | 0o111;
  if (!beforeExecutable) permissions.chmod(helper, expectedMode);
  check(
    permissions.mode(helper) === expectedMode && permissions.executable(helper) && digest(helper) === digests[arch],
    'MAC_PTY_VERIFY',
  );
  return {
    status: 'PASS',
    changed: !beforeExecutable,
    helper: path.relative(repoRoot, helper).split(path.sep).join('/'),
    beforeMode: beforeMode.toString(8),
    afterMode: expectedMode.toString(8),
    sha256: digests[arch],
  };
}

/** Real isolated Git checkout controls; no host Git configuration or platform branch. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runCommandSync } from '../../packages/cli/src/platform/os/process.mjs';

for (const autoCrlf of ['true', 'false'])
  test(`code checkout stays LF and binary bytes stay intact with core.autocrlf=${autoCrlf}`, (t) => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'freelog-code-eol-')));
    t.after(() => {
      assert.equal(path.dirname(realpathSync(root)), realpathSync(tmpdir()));
      assert.ok(path.basename(root).startsWith('freelog-code-eol-'));
      rmSync(root, { recursive: true, force: false });
    });
    const repository = path.join(root, 'repo'),
      hooks = path.join(root, 'hooks'),
      global = path.join(root, 'empty-gitconfig');
    mkdirSync(repository);
    mkdirSync(hooks);
    writeFileSync(global, '');
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        ([key, value]) =>
          /^(?:PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|TEMP|TMP|LANG|LC_ALL|TZ)$/iu.test(key) &&
          typeof value === 'string',
      ),
    );
    Object.assign(env, {
      HOME: root,
      USERPROFILE: root,
      APPDATA: root,
      LOCALAPPDATA: root,
      XDG_CONFIG_HOME: root,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: global,
      NODE_OPTIONS: '',
    });
    const git = (...args) => {
      const result = runCommandSync('git', ['-c', `core.hooksPath=${hooks}`, ...args], {
        cwd: repository,
        env,
        encoding: 'utf8',
        timeout: 10000,
      });
      assert.equal(result.status, 0, 'Isolated Git operation must complete.');
      assert.equal(result.signal, null);
      return result.stdout;
    };
    git('init', '-q');
    git('config', 'core.autocrlf', autoCrlf);
    const attributes = new URL('../../.gitattributes', import.meta.url);
    if (existsSync(attributes)) writeFileSync(path.join(repository, '.gitattributes'), readFileSync(attributes));
    const files = ['ts', 'mts', 'cts', 'tsx', 'js', 'mjs', 'cjs', 'jsx'].map((extension) => `sample.${extension}`);
    const text = Buffer.from('const value = 1;\nexport { value };\n'),
      binary = Buffer.from([0, 13, 10, 255, 13, 10, 0]);
    for (const file of files) writeFileSync(path.join(repository, file), text);
    writeFileSync(path.join(repository, 'sample.png'), binary);
    const attributesResult = git('check-attr', 'text', 'eol', '--', ...files, 'README.md', 'sample.png')
      .trim()
      .split(/\r?\n/u);
    assert.deepEqual(attributesResult, [
      ...files.flatMap((file) => [`${file}: text: set`, `${file}: eol: lf`]),
      'README.md: text: unspecified',
      'README.md: eol: unspecified',
      'sample.png: text: unspecified',
      'sample.png: eol: unspecified',
    ]);
    git('add', '.');
    git(
      '-c',
      'user.name=Synthetic Git test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '--no-gpg-sign',
      '-qm',
      'synthetic local fixture',
    );
    for (const file of [...files, 'sample.png']) rmSync(path.join(repository, file));
    git('checkout', '--', ...files, 'sample.png');
    for (const file of files)
      assert.deepEqual(
        readFileSync(path.join(repository, file)),
        text,
        `${file} checkout must agree with the LF formatter.`,
      );
    assert.deepEqual(readFileSync(path.join(repository, 'sample.png')), binary);
    assert.equal(git('status', '--porcelain'), '');
  });

import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';

const root = new URL('../../', import.meta.url);
const read = (file) => readFileSync(new URL(file, root), 'utf8').replaceAll('\r\n', '\n');

test('项目与内联授权包采用一致的非商业许可，并保留版权主体和完整条款', () => {
  const license = read('LICENSE');
  for (const directory of ['', 'packages/cli/', 'packages/auth-cli/']) {
    assert.equal(JSON.parse(read(`${directory}package.json`)).license, 'PolyForm-Noncommercial-1.0.0');
    assert.equal(read(`${directory}LICENSE`), license);
  }
  assert.match(license, /^# PolyForm Noncommercial License 1\.0\.0\n/);
  assert.match(license, /Required Notice: Copyright \(c\) 2026 飞致网络（深圳）有限公司/);
  assert.deepEqual(license.match(/^## .+$/gm), [
    '## Acceptance',
    '## Copyright License',
    '## Distribution License',
    '## Notices',
    '## Changes and New Works License',
    '## Patent License',
    '## Noncommercial Purposes',
    '## Personal Uses',
    '## Noncommercial Organizations',
    '## Fair Use',
    '## No Other Rights',
    '## Patent Defense',
    '## Violations',
    '## No Liability',
    '## Definitions',
  ]);
  assert.match(license, /Any noncommercial purpose is a permitted purpose\./);
  assert.match(license, /without any anticipated commercial application/);
});

test('内联 SDK 的原 MIT 许可随 CLI 分发，未被项目主许可覆盖', () => {
  const sdkLicense = read('packages/tools-lib/LICENSE');
  const notices = read('packages/cli/LICENSE.thirdparty');
  assert.equal(JSON.parse(read('packages/tools-lib/package.json')).license, 'MIT');
  assert.match(sdkLicense, /Copyright \(c\) 2021 liu-kai-github/);
  assert.ok(notices.includes(sdkLicense.trim()), '分发声明必须包含 SDK 的完整原始许可');
  assert.equal(read('LICENSE.thirdparty'), notices);
  assert.ok(JSON.parse(read('packages/cli/package.json')).files.includes('LICENSE.thirdparty'));
});

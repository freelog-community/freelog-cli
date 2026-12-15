import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

import test from 'node:test';
import * as url from 'node:url';
import vm from 'node:vm';
import { exerciseProducer as exercise } from './helpers/producer-sandbox.mjs';

const producers = [
  'verify-collection-policy.mjs',
  'verify-scenarios.mjs',
  'verify-multi-resource-tty.mjs',
  'verify-draft-safety.mjs',
];

const fakePassword = `SYNTHETIC_PRIVATE_${'x'.repeat(1_300)}_END`;

const noSecrets = (
  text,
  values = ['SYNTHETIC_PRIVATE_', 'SYNTHETIC_AUTH', 'SYNTHETIC_COOKIE', 'SYNTHETIC_REFRESH'],
) => {
  for (const value of values) assert.equal(String(text).includes(value), false, `Leaked synthetic marker ${value}`);
};

// Node 22 needs this flag for its native VM modules. Root verify can invoke the test normally.
if (!vm.SourceTextModule) {
  test('legacy producer synthetic VM regressions', () => {
    // An inherited node:test worker context can suppress nested test discovery.
    const child = spawnSync(
      process.execPath,
      ['--experimental-vm-modules', '--test-reporter=tap', '--test', url.fileURLToPath(import.meta.url)],
      {
        encoding: 'utf8',
        timeout: 60_000,
        env: {
          ...Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'NODE_TEST_CONTEXT')),
          NODE_OPTIONS: '',
        },
      },
    );
    assert.equal(child.status, 0, `${child.stdout}\n${child.stderr}`);
    const expectedCount = producers.length * 4;
    assert.match(
      child.stdout,
      new RegExp(`^# tests ${expectedCount}$`, 'mu'),
      'Every fixed inner VM case must execute; exit zero alone is insufficient',
    );
  });
} else {
  for (const file of producers)
    for (const mode of ['parse', 'read']) {
      test(`${file}: credential ${mode} failure has a fixed safe boundary, no CLI or network`, async () => {
        const result = await exercise(file, mode);
        assert.notEqual(result.exitCode, 0);
        assert.notEqual(result.exitCode, null);
        assert.equal(result.calls.length, 0);
        assert.equal(result.network, 0);
        noSecrets([...result.logs, ...result.files.values(), JSON.stringify(result.reports)].join('\n'), ['PW839']);
        assert.match(
          result.logs.join('\n') + [...result.files.values()].join('\n'),
          /凭据.*(?:读取|解析|读取或解析).*失败/u,
        );
        if (result.error) assert.equal(result.error.cause, undefined);
      });
    }
  for (const file of producers)
    for (const mode of ['output', 'throw']) {
      test(`${file}: ${mode} diagnostic sinks redact before slicing and retain failure`, async () => {
        const result = await exercise(file, mode);
        assert.notEqual(result.exitCode, 0);
        assert.ok(result.calls.length > 0, result.logs.join('\n'));
        assert.equal(result.network, 0);
        const firstCall = result.calls[0];
        assert.ok(firstCall.input?.trimEnd() === fakePassword, 'First dev login must receive the synthetic password');
        const sinks = [...result.logs, ...result.files.values(), JSON.stringify(result.reports)].join('\n');
        noSecrets(sinks);

        assert.ok(!result.reports.some((cases) => cases.some((item) => item.status === 'PASS')));
        for (const contents of result.files.values()) assert.doesNotMatch(contents, /结果: PASS/u);
      });
    }
}

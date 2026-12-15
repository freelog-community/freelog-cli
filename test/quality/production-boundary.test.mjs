import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { verifyProductionBoundary } from '../../scripts/release/production-boundary.mjs';

function fixture(t, script) {
  const temp = realpathSync(tmpdir());
  const root = mkdtempSync(path.join(temp, 'freelog-production-boundary-unit-'));
  t.after(() => {
    assert.equal(path.dirname(realpathSync(root)), temp);
    assert.ok(path.basename(root).startsWith('freelog-production-boundary-unit-'));
    rmSync(root, { recursive: true, force: true });
  });
  const cliBin = path.join(root, 'cli.mjs');
  writeFileSync(cliBin, script);
  return { cliBin, version: '1.0.0', binSha256: createHash('sha256').update(script).digest('hex') };
}

test('rejects prereleases and mismatched installed bytes before starting a child', (t) => {
  const candidate = fixture(t, 'throw new Error("must not execute");\n');
  assert.throws(
    () => verifyProductionBoundary({ ...candidate, version: '1.0.0-rc.1' }),
    /expected a stable candidate/u,
  );
  assert.throws(() => verifyProductionBoundary({ ...candidate, binSha256: '1'.repeat(64) }), /digest differs/u);
});

test('a stable entry exposing the environment switch in help fails the boundary check', (t) => {
  const candidate = fixture(
    t,
    `
    if (process.argv.includes('--cli-version')) console.log('1.0.0');
    else console.log('--help --env');
  `,
  );
  assert.throws(() => verifyProductionBoundary(candidate), /boundary check failed: help$/u);
});

test('a swallowed network denial cannot turn a version check into a passing probe', (t) => {
  const candidate = fixture(
    t,
    `
    import { request } from 'node:https';
    try { request({ hostname: 'api.devfreelog.com', method: 'GET' }); } catch {}
    console.log('1.0.0');
  `,
  );
  assert.throws(() => verifyProductionBoundary(candidate), /version: incomplete guard or attempted unexpected I\/O/u);
});

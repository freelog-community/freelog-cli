import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { consoleCatalogUrl, refreshConsoleCatalog } from '../../scripts/i18n/update-console-catalog.mjs';

// Independent synthetic source: retain all languages, including literal dotted keys. No live OSS in tests.
const translations = { 'literal.key': { zh_CN: '中文', en_US: 'English' } };
const instant = new Date('2026-11-16T00:00:00.000Z');

test('refresh uses public credential-free fixed source and binds one atomic snapshot to its digest', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'freelog-catalog-'));
  const target = path.join(directory, 'catalog.json');
  try {
    await writeFile(target, 'old');
    const calls = [];
    const result = await refreshConsoleCatalog({
      target,
      now: () => instant,
      fetchImpl: async (...args) => {
        calls.push(args);
        return new Response(JSON.stringify(translations));
      },
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], `${consoleCatalogUrl}?timestamp=${instant.getTime()}`);
    assert.equal(calls[0][1].credentials, 'omit');
    assert.equal(calls[0][1].redirect, 'error');
    assert.equal(calls[0][1].headers, undefined);
    const stored = JSON.parse(await readFile(target, 'utf8'));
    assert.deepEqual(stored.translations, translations);
    assert.equal(stored.fetchedAt, instant.toISOString());
    assert.equal(stored.source, consoleCatalogUrl);
    assert.equal(stored.entryCount, 1);
    assert.equal(stored.sha256, createHash('sha256').update(JSON.stringify(translations)).digest('hex'));
    assert.equal(result.sha256, stored.sha256);
    assert.deepEqual(await readdir(directory), ['catalog.json']);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

for (const [name, response] of [
  ['HTTP failure', () => new Response('{}', { status: 503 })],
  ['created response', () => new Response(JSON.stringify(translations), { status: 201 })],
  ['partial valid table', () => new Response(JSON.stringify(translations), { status: 206 })],
  ['bad JSON', () => new Response('{')],
  ['empty table', () => new Response('{}')],
  ['invalid Chinese', () => new Response('{"key":{"zh_CN":null}}')],
  ['array table', () => new Response('[]')],
  ['invalid extra language', () => new Response('{"key":{"zh_CN":"中","en_US":{}}}')],
  ['oversized body without Content-Length', () => new Response('x'.repeat(1025))],
]) {
  test(`failed refresh preserves old bytes: ${name}`, async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'freelog-catalog-'));
    const target = path.join(directory, 'catalog.json');
    try {
      await writeFile(target, 'old-snapshot-bytes');
      await assert.rejects(refreshConsoleCatalog({ target, fetchImpl: async () => response(), maxBytes: 1024 }));
      assert.equal(await readFile(target, 'utf8'), 'old-snapshot-bytes');
      assert.deepEqual(await readdir(directory), ['catalog.json']);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
}

test('deadline includes stalled response body and ignores a late body without replacing the old snapshot', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'freelog-catalog-'));
  const target = path.join(directory, 'catalog.json');
  let finish;
  const stream = new ReadableStream({
    start(controller) {
      finish = controller;
    },
  });
  try {
    await writeFile(target, 'old');
    await assert.rejects(
      refreshConsoleCatalog({ target, fetchImpl: async () => new Response(stream), timeoutMs: 15 }),
      /超时/u,
    );
    finish.enqueue(new TextEncoder().encode(JSON.stringify(translations)));
    finish.close();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(await readFile(target, 'utf8'), 'old');
    assert.deepEqual(await readdir(directory), ['catalog.json']);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('checked-in snapshot matches its declared source, entry count and digest', async () => {
  const stored = JSON.parse(
    await readFile(new URL('../../packages/tools-lib/src/i18n/console-catalog.json', import.meta.url), 'utf8'),
  );
  assert.equal(stored.source, consoleCatalogUrl);
  assert.ok(Number.isFinite(Date.parse(stored.fetchedAt)));
  assert.equal(stored.entryCount, Object.keys(stored.translations).length);
  assert.equal(stored.sha256, createHash('sha256').update(JSON.stringify(stored.translations)).digest('hex'));
});

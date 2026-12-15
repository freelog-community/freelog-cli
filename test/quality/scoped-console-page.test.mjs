import assert from 'node:assert/strict';
import test from 'node:test';
import { scopedConsolePageUrl, validateScopedConsolePage } from '../acceptance/scoped-console-page.mjs';

const origin = 'https://console.devfreelog.com';
const ids = { image: 'a'.repeat(24), exhibit: 'b'.repeat(24), collection: 'c'.repeat(24), storage: 'object_123' };
const pages = {
  image: {
    expected: { id: ids.image, version: '1.0.0', title: '新发行的图片', filename: 'image.png' },
    route: `/resource/sidebar/versionInfo/${ids.image}?version=1.0.0`,
    rows: [
      `  24 link Description: 新发行的图片, Value: console.devfreelog.com/resource/details/${ids.image}`,
      '    31 text 版本 1.0.0',
      '    37 text image.png',
    ],
    change: ['text 版本 1.0.0', 'text 版本 1.0.1'],
  },
  exhibit: {
    expected: {
      id: ids.exhibit,
      name: 'exhibit-one',
      resourceName: 'owner/resource-one',
      policyName: '免费节点授权',
      title: '新签入的展品',
    },
    route: `/node/exhibit/formal/${ids.exhibit}`,
    rows: [
      '  25 text 未上架',
      '  29 heading 新签入的展品, Value: 2',
      '    34 text 图片/照片 | 展品授权标识：本人节点/exhibit-one',
      '    38 text owner/resource-one',
      '    59 text owner ｜图片 / 照片 \uE6A1 免费节点授权',
    ],
    change: ['｜图片 / 照片 \uE6A1 免费节点授权', '｜图片 / 照片 \uE6A1 其他授权'],
  },
  storage: {
    expected: { id: ids.storage, bucketName: 'example-bucket', filename: 'image.png' },
    route: `/storage?bucketName=example-bucket&objectID=${ids.storage}`,
    rows: ['  36 heading example-bucket, Value: 1', '    110 text example-bucket/image.png'],
    change: ['text example-bucket/image.png', 'text example-bucket/another-image.png'],
  },
  collection: {
    expected: { id: ids.collection, title: '作者合集', itemResourceTitle: '已编辑的单品' },
    route: `/resource/collectionSidebar/versionInfo/${ids.collection}`,
    rows: [
      `  24 link Description: 作者合集, Value: console.devfreelog.com/resource/collectionDetails/${ids.collection}`,
      '  49 link Description: 已编辑的单品 仅用于测试 更多信息： 已编辑的单品 | 阅读/文章 | 发布时间 2026-12-02 非公开上架, Help: 点击查看单品合约或处理授权',
    ],
    change: ['更多信息： 已编辑的单品 |', '更多信息： 已编辑的单品副本 |'],
  },
};

function fixture(kind = 'image') {
  const page = pages[kind];
  const identity = {
    kind,
    url: origin + page.route,
    runId: 'scoped-run-1',
    nonce: 'd'.repeat(32),
    cliBin: 'C:/fixed/install/node_modules/@freelog/cli/dist/bin/index.js',
    binSha256: 'e'.repeat(64),
  };
  return {
    request: {
      ...identity,
      requestedAt: '2026-12-02T01:00:00.000Z',
      expiresAt: '2026-12-02T01:02:00.000Z',
      expected: page.expected,
    },
    capture: {
      ...identity,
      startedAt: '2026-12-02T01:00:01.000Z',
      finishedAt: '2026-12-02T01:00:02.000Z',
      axState: [
        `Browser tab: 3, Title: "Freelog", URL: "${identity.url}".`,
        `1 AXWebArea Freelog, URL: console.devfreelog.com${page.route}`,
        ...page.rows,
      ].join('\n'),
    },
  };
}

const invalid = /does not match/u;

test('the four exact read-only routes and their visible AX facts verify', () => {
  for (const kind of Object.keys(pages)) {
    const { request, capture } = fixture(kind);
    assert.equal(scopedConsolePageUrl(kind, request.expected), request.url);
    assert.deepEqual(validateScopedConsolePage(request, capture), {
      actualUrl: request.url,
      startedAt: capture.startedAt,
      finishedAt: capture.finishedAt,
    });
  }
});

test('each profile rejects changed source facts even when identity and times match', () => {
  for (const kind of Object.keys(pages)) {
    const { request, capture } = fixture(kind);
    const axState = capture.axState.replace(...pages[kind].change);
    assert.notEqual(axState, capture.axState);
    assert.throws(() => validateScopedConsolePage(request, { ...capture, axState }), invalid, kind);
  }
});

test('rejects another candidate, run, nonce, time window or a status supplied by the caller', () => {
  const { request, capture } = fixture();
  for (const values of [
    { binSha256: 'f'.repeat(64) },
    { cliBin: 'C:/elsewhere/install/node_modules/@freelog/cli/dist/bin/index.js' },
    { runId: 'scoped-run-2' },
    { nonce: 'e'.repeat(32) },
    { startedAt: '2026-12-02T00:59:59.999Z' },
    { finishedAt: '2026-12-02T01:02:00.001Z' },
    { finishedAt: '2026-12-02T01:00:00.000Z' },
    { finishedAt: '2026-12-02 01:00:02 Z' },
    { status: 'PASS' },
  ])
    assert.throws(() => validateScopedConsolePage(request, { ...capture, ...values }), invalid);
});

test('rejects URL changes in the outer request, browser envelope or AX root', () => {
  const { request, capture } = fixture();
  for (const url of [
    request.url.replace('console.devfreelog.com', 'console.devfreelog.com.example'),
    request.url.replace('console.devfreelog.com', 'console.freelog.com'),
    request.url.replace(ids.image, ids.collection),
    request.url.replace('1.0.0', '1.1.0'),
    request.url + '&other=1',
  ]) {
    assert.throws(() => validateScopedConsolePage({ ...request, url }, { ...capture, url }), invalid);
  }
  for (const axState of [
    capture.axState.replace(request.url, origin + '/other'),
    capture.axState.replace(`URL: console.devfreelog.com${pages.image.route}`, 'URL: console.devfreelog.com/other'),
    capture.axState + '\n  159 AXWebArea Other, URL: console.devfreelog.com/other',
  ])
    assert.throws(() => validateScopedConsolePage(request, { ...capture, axState }), invalid);
});

test('rejects duplicated evidence, unlabelled text and credential fields', () => {
  const { request, capture } = fixture();
  for (const axState of [
    capture.axState + '\n  160 text image.png',
    capture.axState.replace('37 text image.png', '37 heading image.png'),
    capture.axState + '\n  161 secure text field',
    capture.axState + '\n  162 text password: synthetic-only',
  ])
    assert.throws(() => validateScopedConsolePage(request, { ...capture, axState }), invalid);
});

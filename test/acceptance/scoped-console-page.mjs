/** Validate the raw AX observations used by the read-only 0.11.0 Console checks. */
import path from 'node:path';
import { redactEvidence } from './evidence-redaction.mjs';

const origin = 'https://console.devfreelog.com';
const identityKeys = ['kind', 'url', 'runId', 'nonce', 'cliBin', 'binSha256'];
const pageId = /^[a-f0-9]{24}$/u;
const objectId = /^[A-Za-z0-9_-]+$/u;
const label = (value) =>
  typeof value === 'string' && Boolean(value) && value.trim() === value && !/[\p{Cc}\p{Cf}]/u.test(value);
const exactKeys = (object, keys) =>
  object !== null &&
  typeof object === 'object' &&
  !Array.isArray(object) &&
  Object.keys(object).length === keys.length &&
  keys.every((key) => Object.hasOwn(object, key));

function fail() {
  throw new Error('Scoped Console capture does not match its request or visible page facts.');
}

function time(value) {
  const timestamp = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString() !== value) fail();
  return timestamp;
}

function observed(nodes, predicate) {
  if (nodes.filter(predicate).length !== 1) fail();
}

function textNode(nodes, text) {
  observed(nodes, (node) => node === `text ${text}`);
}

function pageLink(nodes, title, route) {
  observed(
    nodes,
    (node) =>
      node === `link Description: ${title}, Value: ${origin.slice('https://'.length)}${route}` ||
      node === `link Description: ${title}, Value: ${origin}${route}`,
  );
}

const scopedConsolePages = Object.freeze({
  image: {
    fields: ['id', 'version', 'title', 'filename'],
    route: ({ id, version }) => `/resource/sidebar/versionInfo/${id}?version=${version}`,
    read(nodes, { id, version, title, filename }) {
      pageLink(nodes, title, `/resource/details/${id}`);
      textNode(nodes, `版本 ${version}`);
      textNode(nodes, filename);
    },
  },
  exhibit: {
    fields: ['id', 'name', 'resourceName', 'policyName', 'title'],
    route: ({ id }) => `/node/exhibit/formal/${id}`,
    read(nodes, { name, resourceName, policyName, title }) {
      observed(nodes, (node) => node === `heading ${title}, Value: 2`);
      textNode(nodes, '未上架');
      observed(nodes, (node) => {
        const match = node.match(/^text [^|]+ \| 展品授权标识：(?:[^/]+\/)?([^/]+)$/u);
        return match?.[1] === name;
      });
      textNode(nodes, resourceName);
      observed(nodes, (node) => {
        const match = node.match(/^text (.+) ｜[^｜]+ [\uE000-\uF8FF] (.+)$/u);
        return match?.[1] === resourceName.split('/')[0] && match[2] === policyName;
      });
    },
  },
  storage: {
    fields: ['id', 'bucketName', 'filename'],
    route: ({ id, bucketName }) => `/storage?bucketName=${encodeURIComponent(bucketName)}&objectID=${id}`,
    read(nodes, { bucketName, filename }) {
      observed(nodes, (node) => node === `heading ${bucketName}, Value: 1`);
      textNode(nodes, `${bucketName}/${filename}`);
    },
  },
  collection: {
    fields: ['id', 'title', 'itemResourceTitle'],
    route: ({ id }) => `/resource/collectionSidebar/versionInfo/${id}`,
    read(nodes, { id, title, itemResourceTitle }) {
      pageLink(nodes, title, `/resource/collectionDetails/${id}`);
      observed(nodes, (node) => {
        const match = node.match(
          /^link Description: (.+) 更多信息： ([^|]+) \| [^|]+ \| 发布时间 .+, Help: 点击查看单品合约或处理授权$/u,
        );
        return (
          match?.[2] === itemResourceTitle &&
          (match[1] === itemResourceTitle || match[1].startsWith(`${itemResourceTitle} `))
        );
      });
    },
  },
});

function pageNodes(axState, url) {
  if (
    typeof axState !== 'string' ||
    Buffer.byteLength(axState, 'utf8') > 2_000_000 ||
    redactEvidence(axState) !== axState
  )
    fail();
  const lines = axState.split(/\r?\n/u).filter((line) => Boolean(line.trim()));
  const envelope = lines.shift()?.match(/^Browser tab: \d+, Title: ".*", URL: "(https:\/\/[^"\s]+)"\.$/u);
  if (envelope?.[1] !== url) fail();
  if (lines.at(-1)?.startsWith('The focused UI element is ')) lines.pop();
  const nodes = lines.map((line) => {
    const row = line.match(/^\s*\d+ (.+)$/u);
    if (!row || /^(?:secure text field|password field)\b/iu.test(row[1])) fail();
    return row[1];
  });
  const root = nodes[0]?.match(/^AXWebArea[^\n]*, URL: (\S+)$/u);
  if (
    !root ||
    (root[1].startsWith('https://') ? root[1] : `https://${root[1]}`) !== url ||
    nodes.filter((node) => node.startsWith('AXWebArea')).length !== 1
  )
    fail();
  return nodes;
}

/** Use the same exact route for request creation and evidence validation. */
export function scopedConsolePageUrl(kind, expected) {
  if (typeof kind !== 'string' || !Object.hasOwn(scopedConsolePages, kind)) fail();
  const page = scopedConsolePages[kind];
  if (
    !exactKeys(expected, page.fields) ||
    !page.fields.every((key) => label(expected[key])) ||
    !(kind === 'storage' ? objectId : pageId).test(expected.id) ||
    (kind === 'image' && !/^\d+\.\d+\.\d+$/u.test(expected.version)) ||
    (kind === 'exhibit' && !/^[^/]+\/[^/]+$/u.test(expected.resourceName))
  )
    fail();
  return `${origin}${page.route(expected)}`;
}

/** Return only the time and address verified from the fixed request and original tool output. */
export function validateScopedConsolePage(request, capture) {
  if (
    !exactKeys(request, [...identityKeys, 'requestedAt', 'expiresAt', 'expected']) ||
    !exactKeys(capture, [...identityKeys, 'startedAt', 'finishedAt', 'axState']) ||
    !identityKeys.every((key) => capture[key] === request[key]) ||
    typeof request.runId !== 'string' ||
    !/^[A-Za-z0-9-]{1,80}$/u.test(request.runId) ||
    typeof request.nonce !== 'string' ||
    !/^[a-f0-9]{32}$/u.test(request.nonce) ||
    typeof request.binSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/u.test(request.binSha256) ||
    !label(request.cliBin) ||
    !(path.isAbsolute(request.cliBin) || path.win32.isAbsolute(request.cliBin)) ||
    request.url !== scopedConsolePageUrl(request.kind, request.expected)
  )
    fail();
  const requestedAt = time(request.requestedAt);
  const expiresAt = time(request.expiresAt);
  const startedAt = time(capture.startedAt);
  const finishedAt = time(capture.finishedAt);
  if (requestedAt >= expiresAt || startedAt < requestedAt || finishedAt < startedAt || finishedAt > expiresAt) fail();
  scopedConsolePages[request.kind].read(pageNodes(capture.axState, request.url), request.expected);
  return { actualUrl: request.url, startedAt: capture.startedAt, finishedAt: capture.finishedAt };
}

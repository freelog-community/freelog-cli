import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { FServiceAPI, FUtil } from '../packages/tools-lib/dist/node.mjs';
import { resolveCliBin } from './acceptance/cli-bin.mjs';
import { redactEvidence } from './acceptance/evidence-redaction.mjs';
import { readPrivateJson } from './acceptance/read-private-json.mjs';

export const testRoot = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(testRoot, '..');
export const cliBin = resolveCliBin(repoRoot);
export const apiBase = 'https://api.devfreelog.com';
const knownSecrets = [];

export class BlockedError extends Error {}

export function readJson(file) {
  if (path.basename(file) === '.freelog-test-credentials.local.json') {
    const value = readPrivateJson(file);
    knownSecrets.push(value?.primary?.password);
    return value;
  }
  return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

export function redact(value) {
  return redactEvidence(value, knownSecrets);
}

export function makeContext(name, env) {
  const reportDir = path.join(tmpdir(), 'freelog-runtime-cli-verification');
  const reportPath = path.join(reportDir, `${name}.txt`);
  const lines = [];
  const log = (line) => {
    const safe = redact(line);
    console.log(safe);
    lines.push(safe);
  };
  const finish = (result, message = '') => {
    mkdirSync(reportDir, { recursive: true });
    writeFileSync(
      reportPath,
      `${lines.join('\n')}\n\n结果: ${result}${message ? `\n原因: ${redact(message)}` : ''}\n`,
      'utf8',
    );
    log(`报告: ${reportPath}`);
  };
  return { env, reportDir, reportPath, lines, log, finish };
}

export function runCli(ctx, label, args, { cwd, input, expectFailure = false, expectIncludes } = {}) {
  if (args.includes('--password-stdin') && typeof input === 'string') knownSecrets.push(input.trimEnd());
  const result = spawnSync(process.execPath, [cliBin, ...args], {
    cwd: cwd ?? repoRoot,
    input,
    encoding: 'utf8',
    timeout: label === 'login' ? 15_000 : 180_000,
  });
  const out = (result.stdout ?? '').trim();
  const err = (result.stderr ?? '').trim();
  const output = `${out}\n${err}`;
  const completed = result.status !== null && !result.error && !result.signal;
  const ok =
    completed &&
    (expectFailure ? result.status !== 0 && (!expectIncludes || output.includes(expectIncludes)) : result.status === 0);
  ctx.log(`${ok ? 'PASS' : 'FAIL'} ${label} (exit ${result.status})`);
  if (out) ctx.log(`  stdout: ${redact(out).slice(0, 700).replaceAll('\n', ' | ')}`);
  if (err) ctx.log(`  stderr: ${redact(err).slice(0, 700).replaceAll('\n', ' | ')}`);
  return { ok, out, err, output, status: result.status };
}

export function requireOk(result, message) {
  if (!result.ok) throw new Error(message);
  return result;
}

export async function loginForApi(primary) {
  knownSecrets.push(primary.password);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(`${apiBase}/v2/passport/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ loginName: primary.loginName, password: primary.password, isRemember: 1 }),
      signal: controller.signal,
    });
    const setCookies = response.headers.getSetCookie
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean);
    const cookie = setCookies.map((item) => item.split(';')[0]).join('; ');
    knownSecrets.push(cookie);
    if ((response.status !== 200 && response.status !== 302) || !cookie)
      throw new Error(`API 登录失败 HTTP ${response.status}`);
    FUtil.configurePlatform({ getEnv: () => 'dev', getHeaders: async () => ({ cookie }) });
  } finally {
    clearTimeout(timer);
  }
}

function dataOf(result) {
  if (
    !result ||
    typeof result !== 'object' ||
    Array.isArray(result) ||
    result.ret !== 0 ||
    result.errCode !== 0 ||
    !Object.hasOwn(result, 'data')
  )
    throw new Error('平台响应不是可信成功信封。');
  return result.data;
}

export async function resourceInfo(resourceIdOrName) {
  return dataOf(
    await FServiceAPI.Resource.info({
      resourceIdOrName,
      isLoadLatestVersionInfo: 1,
      isLoadPolicyInfo: 1,
      isTranslate: 1,
    }),
  );
}

function pngChunk(type, payload) {
  const chunk = Buffer.alloc(12 + payload.length);
  chunk.writeUInt32BE(payload.length, 0);
  chunk.write(type, 4, 'ascii');
  payload.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + payload.length)), 8 + payload.length);
  return chunk;
}

function crc32(input) {
  let crc = 0xffffffff;
  for (const byte of input) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function writeUniquePng(destination) {
  const width = 67;
  const height = 43;
  const stamp = Date.now();
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let row = 0; row < height; row += 1) {
    const start = row * (width * 3 + 1);
    for (let column = 0; column < width; column += 1) {
      const pixel = start + 1 + column * 3;
      raw[pixel] = (stamp + row + column) & 255;
      raw[pixel + 1] = ((stamp >>> 8) + row * 3) & 255;
      raw[pixel + 2] = ((stamp >>> 16) + column * 5) & 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  writeFileSync(
    destination,
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      pngChunk('IHDR', ihdr),
      pngChunk('IDAT', deflateSync(raw)),
      pngChunk('IEND', Buffer.alloc(0)),
    ]),
  );
}

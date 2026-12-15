import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { build } from 'tsup';
import { afterAll, beforeAll, expect, it } from 'vitest';
import cliBuild from '../../tsup.config';

const exec = promisify(execFile);
const packageRoot = fileURLToPath(new URL('../../', import.meta.url));
const loader = new URL('../../../../test/acceptance/collection-recovery-loader.mjs', import.meta.url).href;
const preload = new URL('../fixtures/platform-proxy-preload.mjs', import.meta.url).href;
let outDir: string;
let temporary: string;

beforeAll(async () => {
  const cache = path.join(packageRoot, 'node_modules', '.cache');
  await mkdir(cache, { recursive: true });
  outDir = await mkdtemp(path.join(cache, 'freelog-cli-proxy-'));
  temporary = await realpath(tmpdir());
  // Use the production entry/config without rebuilding the CLI another terminal is testing.
  await build({
    ...cliBuild,
    entry: { 'bin/index': path.join(packageRoot, 'src/bin/index.ts') },
    config: false,
    outDir: path.join(outDir, 'dist'),
    silent: true,
  });
  // This transport suite binds to dev-only loopback fixtures regardless of the real release version.
  const manifest = JSON.parse(await readFile(path.join(packageRoot, 'package.json'), 'utf8'));
  await writeFile(path.join(outDir, 'package.json'), JSON.stringify({ ...manifest, version: '0.0.0-dev.1' }));
}, 25_000);

afterAll(async () => {
  if (outDir && path.dirname(outDir) === path.join(packageRoot, 'node_modules', '.cache'))
    await rm(outDir, { recursive: true, force: true });
});

it.each([
  { args: ['resource', 'show', 'a'.repeat(24)], mode: 'disconnect', json: true, code: 'RESOURCE_INFO_REQUEST_FAILED' },
  { args: ['node', 'list'], mode: 'disconnect', json: true, code: 'PLATFORM_REQUEST_FAILED' },
  { args: ['market', 'search', 'example'], mode: 'disconnect', json: true, code: 'PLATFORM_REQUEST_FAILED' },
  { args: ['node', 'list'], mode: 'silent', json: false, code: 'PLATFORM_REQUEST_FAILED' },
  ...['disconnect', 'silent'].map((mode) => ({
    args: ['storage', 'upload', 'sample.txt', '--bucket', 'lab', '--yes'],
    mode,
    json: true,
    code: 'STORAGE_WRITE_UNKNOWN',
  })),
])(
  '$args exits normally when CONNECT is $mode (json=$json)',
  async ({ args, mode, json, code }) => {
    const storage = args[0] === 'storage';
    const work = await mkdtemp(path.join(temporary, 'freelog-collection-recovery-work-'));
    const controls = await mkdtemp(path.join(temporary, 'freelog-collection-recovery-controls-'));
    const sockets = new Set<Socket>();
    const sample = 'SSE storage fixture';
    const sha1 = createHash('sha1').update(sample).digest('hex');
    const bucket = { userId: 7, bucketType: 1, bucketName: 'lab', createDate: '2026-11-20T00:00:00Z' };
    const storageReads = new Map<string, unknown>([
      ['/v2/storages/buckets', [bucket]],
      ['/v2/storages/buckets/lab', bucket],
      ['/v2/storages/objects/list', []],
      ['/v2/storages/files/fileIsExist', [{ sha1, isExisting: true }]],
    ]);
    const server = http.createServer((req, res) => {
      const data = storageReads.get(req.url?.split('?', 1)[0] ?? '');
      if (!storage || req.method !== 'GET' || data === undefined) {
        res.writeHead(500).end();
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ret: 0, errCode: 0, data }));
    });
    let attempts = 0;
    server.on('connection', (socket) => {
      sockets.add(socket);
      socket.on('error', () => undefined);
      socket.on('close', () => sockets.delete(socket));
    });
    server.on('connect', (_request, socket) => {
      attempts++;
      socket.on('end', () => socket.end());
      socket.resume();
      if (mode === 'disconnect') socket.end();
    });
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Test proxy is not listening.');
      const auth = path.join(work, '.freelog');
      await mkdir(auth);
      if (storage) await writeFile(path.join(work, 'sample.txt'), sample);
      await writeFile(
        path.join(auth, 'auth'),
        JSON.stringify({
          schemaVersion: 1,
          credentialKey: 'v1/dev/7',
          env: 'dev',
          userId: 7,
          username: 'alice',
          createdAt: '2026-11-20T00:00:00.000Z',
        }),
      );
      const trace = path.join(controls, 'trace.jsonl');
      const control = path.join(controls, 'control.json');
      await writeFile(trace, '');
      await writeFile(control, JSON.stringify({ cwd: work, port: address.port, trace, fault: 'none' }));
      const isolatedEnv = Object.fromEntries(
        Object.entries(process.env).filter(([key]) =>
          /^(SYSTEMROOT|WINDIR|SYSTEMDRIVE|COMSPEC|TEMP|TMP|PATH)$/iu.test(key),
        ),
      );
      const command = [
        '--disable-warning=ExperimentalWarning',
        '--experimental-loader',
        loader,
        '--import',
        preload,
        path.join(outDir, 'dist/bin/index.js'),
        ...args,
        '--env',
        'dev',
        '--cwd',
        work,
        ...(json ? ['--json'] : []),
      ];
      const result = await exec(process.execPath, command, {
        cwd: work,
        env: {
          ...isolatedEnv,
          TEMP: temporary,
          TMP: temporary,
          TMPDIR: temporary,
          HOME: controls,
          USERPROFILE: controls,
          APPDATA: controls,
          LOCALAPPDATA: controls,
          NO_COLOR: '1',
          HTTPS_PROXY: `http://127.0.0.1:${address.port}`,
          FREELOG_TEST_RECOVERY_CONTROL: control,
          ...(storage ? { FREELOG_TEST_PROXY_STORAGE: '1' } : {}),
        },
        timeout: 7_000,
      }).then(
        ({ stdout, stderr }) => ({ code: 0, stdout, stderr, killed: false }),
        ({ code, stdout, stderr, killed }) => ({ code, stdout, stderr, killed }),
      );
      expect(
        attempts,
        `Child stopped before CONNECT: ${result.stderr.slice(0, 700)} ${result.stdout.slice(0, 350)}`,
      ).toBe(1);
      expect(result.killed).toBe(false);
      expect(result.code).toBe(storage ? 6 : 1);
      if (json) {
        expect(result.stderr).toBe('');
        expect(JSON.parse(result.stdout)).toMatchObject(
          storage
            ? { code, message: expect.stringContaining('属性解析'), category: 'result_unknown', outcome: 'unknown' }
            : { code, category: 'other', outcome: 'error' },
        );
      } else {
        expect(result.stdout).toBe('');
        expect(result.stderr).toMatch(/网络|代理|超时/u);
      }
      expect(result.stderr).not.toMatch(/unsettled top-level await|ERR_INTERNAL_ASSERTION/u);
      await expect.poll(() => sockets.size, { timeout: 500 }).toBe(0);
      expect(await readFile(trace, 'utf8')).not.toContain('"event":"blocked"');
      if (storage) {
        const operations = path.join(controls, '.freelog', 'storage-operations', 'dev', '7');
        const records = (await readdir(operations)).filter((name) => name.endsWith('.json'));
        expect(records).toHaveLength(1);
        expect(JSON.parse(await readFile(path.join(operations, records[0]!), 'utf8'))).toMatchObject({
          stage: 'file-ready',
          sha1,
        });
      }
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await Promise.all(
        [work, controls]
          .filter((dir) => path.dirname(dir) === temporary)
          .map((dir) => rm(dir, { recursive: true, force: true })),
      );
    }
  },
  12_000,
);

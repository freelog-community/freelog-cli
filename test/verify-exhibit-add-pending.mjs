#!/usr/bin/env node
/** Verify exhibit signing and management recovery in an isolated installation. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cleanupWorkspace } from './acceptance/cleanup.mjs';
import { requireInstalledCli } from './verify-command-parameters.mjs';
import { resourceRecoveryChildEnvironment } from './verify-resource-recovery.mjs';

const loader = new URL('./acceptance/collection-recovery-loader.mjs', import.meta.url).href;
const preload = new URL('./acceptance/exhibit-add-pending-preload.mjs', import.meta.url).href;
const workPrefix = 'freelog-collection-recovery-work-flcli77-';
const controlPrefix = 'freelog-collection-recovery-controls-flcli77-';
const operationId = 'ec32bb8c-718e-4065-8e61-238aea224d77';
const current = {
  presentableId: 'existing-exhibit',
  presentableName: 'existing',
  presentableTitle: '原展品',
  nodeId: 12,
  onlineStatus: 1,
  subjectType: 1,
  version: '1.0.0',
  policies: [],
  resourceInfo: { resourceId: 'source', resourceType: ['图片'] },
};
const json = (value) => `${JSON.stringify(value)}\n`;

function execute(bin, argv, cwd, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['--no-warnings', '--experimental-loader', loader, '--import', preload, bin, ...argv],
      {
        cwd,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        timeout: 15_000,
      },
    );
    const stdout = [],
      stderr = [];
    child.stdout.on('data', (chunk) => stdout.push(chunk));
    child.stderr.on('data', (chunk) => stderr.push(chunk));
    child.once('error', reject);
    child.once('close', (code, signal) =>
      resolve({
        code,
        signal,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
      }),
    );
  });
}

async function verify() {
  const installed = requireInstalledCli();
  const cwd = realpathSync(mkdtempSync(path.join(tmpdir(), workPrefix)));
  const controls = realpathSync(mkdtempSync(path.join(tmpdir(), controlPrefix)));
  const home = path.join(controls, 'home');
  const operations = path.join(home, '.freelog', 'operations', 'dev', '7');
  const journal = path.join(operations, `${operationId}.json`);
  mkdirSync(operations, { recursive: true });
  mkdirSync(path.join(cwd, '.freelog'));
  writeFileSync(
    path.join(cwd, '.freelog', 'auth'),
    json({
      schemaVersion: 1,
      credentialKey: 'v1/dev/7',
      env: 'dev',
      userId: 7,
      username: 'alice',
      createdAt: new Date().toISOString(),
    }),
  );
  const recorded = json({
    schemaVersion: 1,
    operationId,
    env: 'dev',
    userId: 7,
    kind: 'exhibit-shelf',
    state: 'sending',
    targetType: 2,
    sourceId: '12',
    targetId: current.presentableId,
    onlineStatus: 1,
    policyIds: [],
    previousIds: [],
    requestSha256: 'a'.repeat(64),
    previousStateSha256: 'b'.repeat(64),
    createdAt: new Date().toISOString(),
  });
  writeFileSync(journal, recorded);

  let reuse = false;
  let creationResult = 'success';
  const posts = [];
  const unexpected = [];
  const server = createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk) => {
      body += chunk;
    });
    request.on('end', () => {
      const route = new URL(request.url, 'http://127.0.0.1');
      let data;
      if (request.method === 'POST' && route.pathname === '/v2/presentables') {
        posts.push(JSON.parse(body).nodeId);
        if (creationResult === 'forbidden') {
          response.writeHead(403, { 'content-type': 'application/json' });
          response.end(json({ msg: '无权操作该节点' }));
          return;
        }
        if (creationResult === 'disconnected') {
          response.destroy();
          return;
        }
        data = { presentableId: 'created-exhibit' };
      } else if (request.method === 'GET') {
        switch (route.pathname) {
          case '/v2/nodes/12':
          case '/v2/nodes/13':
            data = {
              nodeId: Number(route.pathname.split('/').at(-1)),
              ownerUserId: creationResult === 'forbidden' ? 8 : 7,
              status: 1,
              nodeTitle: '测试节点',
              nodeName: 'node',
            };
            break;
          case '/v2/resources/source':
            data = {
              resourceId: 'source',
              resourceName: 'alice/source',
              resourceTitle: '测试资源',
              subjectType: 1,
              resourceTypeCode: 'RT005001',
              latestVersion: '1.0.0',
              status: 1,
              baseUpcastResources: [],
              policies: [{ policyId: 'free', policyName: '免费', policyText: 'FOR PUBLIC', status: 1 }],
            };
            break;
          case '/v2/resources/source/versions':
            data = [{ resourceId: 'source', version: '1.0.0' }];
            break;
          case '/v2/resources/types/getInfoByCode':
            data = { presentableConfig: { versionShowMode: 0 } };
            break;
          case '/v2/presentables/list':
            data = reuse ? [current] : [];
            break;
          case '/v2/presentables/detail':
            data = null;
            break;
          case '/v2/presentables/existing-exhibit':
            data = current;
            break;
        }
      }
      if (data === undefined) unexpected.push(`${request.method} ${route.pathname}`);
      response.writeHead(data === undefined ? 400 : 200, { 'content-type': 'application/json' });
      response.end(json({ ret: 0, errCode: data === undefined ? 1 : 0, data }));
    });
  });
  const trace = path.join(controls, 'trace.jsonl');
  const control = path.join(controls, 'control.json');
  const steps = [];
  let passed = false;
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    writeFileSync(control, json({ cwd, port: server.address().port, trace, fault: 'none' }));
    const env = resourceRecoveryChildEnvironment(process.env, home, control);
    const add = (id) => [
      'exhibit',
      'add',
      'source',
      '--node',
      String(id),
      '--name',
      'created',
      '--sign-policy',
      'source=free',
      '--yes',
    ];
    async function check(name, argv, exitCode, expectedPosts) {
      writeFileSync(trace, '');
      const before = posts.length;
      const result = await execute(installed.cliBin, [...argv, '--env', 'dev', '--json'], cwd, env);
      const events = readFileSync(trace, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
      assert.equal(result.signal, null, name);
      assert.equal(result.code, exitCode, `${name}: ${result.stdout} ${result.stderr}`);
      assert.equal(result.stderr, '', name);
      assert.deepEqual(unexpected, [], name);
      assert.equal(events.filter((event) => event.event === 'ready').length, 1, name);
      assert.equal(events.filter((event) => event.event === 'blocked').length, 0, name);
      assert.deepEqual(posts.slice(before), expectedPosts, name);
      assert.equal(
        events.filter((event) => event.event === 'request' && event.method === 'POST').length,
        expectedPosts.length,
        name,
      );
      steps.push({ name, exitCode, posts: expectedPosts.length });
      return JSON.parse(result.stdout);
    }
    const created = await check('create on same node with a pending management record', add(12), 0, [12]);
    assert.equal(created.exhibitId, 'created-exhibit');
    assert.equal(created.reused, false);
    assert.equal(readFileSync(journal, 'utf8'), recorded);
    assert.deepEqual(
      readdirSync(operations).filter((name) => name.endsWith('.json')),
      [`${operationId}.json`],
    );
    const other = await check('other node', add(13), 0, [13]);
    assert.equal(other.exhibitId, 'created-exhibit');
    reuse = true;
    const existing = await check(
      'reuse while pending',
      ['exhibit', 'add', 'source', '--node', '12', '--name', 'created'],
      0,
      [],
    );
    assert.equal(existing.reused, true);
    reuse = false;
    const blocked = await check(
      'pending record still blocks another exhibit management write',
      ['exhibit', 'offline', current.presentableId, '--yes'],
      6,
      [],
    );
    assert.equal(blocked.code, 'REMOTE_OPERATION_PENDING');
    assert.ok(blocked.message.includes(`exhibit recover ${operationId}`));
    const readback = await check('recover preview', ['exhibit', 'recover', operationId], 0, []);
    assert.equal(readback.confirmed, true);
    assert.equal(readback.closed, false);
    const close = await check('recover close', ['exhibit', 'recover', operationId, '--apply', '--yes'], 0, []);
    assert.equal(close.confirmed, true);
    assert.equal(close.closed, true);
    assert.equal(existsSync(journal), false);
    await check('same node after recovery', add(12), 0, [12]);
    creationResult = 'forbidden';
    const denied = await check('HTTP denial during FLCLI-80 handoff', add(13), 6, [13]);
    assert.deepEqual(denied, {
      code: 'EXHIBIT_CREATE_UNKNOWN',
      message: '创建展品结果未确认，请查询节点展品，勿直接重试',
      category: 'result_unknown',
      outcome: 'unknown',
    });
    creationResult = 'disconnected';
    const unknown = await check('creation response lost', add(12), 6, [12]);
    assert.equal(unknown.code, 'EXHIBIT_CREATE_UNKNOWN');
    assert.deepEqual(
      readdirSync(operations).filter((name) => name.endsWith('.json')),
      [],
    );
    passed = true;
    console.log(
      JSON.stringify({ status: 'PASS', version: installed.version, binSha256: installed.binSha256, steps }, null, 2),
    );
  } finally {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    for (const [directory, prefix] of [
      [cwd, workPrefix],
      [controls, controlPrefix],
    ])
      cleanupWorkspace(directory, {
        success: passed,
        prefixes: [prefix],
        log: (text) => {
          if (!passed) console.error(text);
        },
      });
  }
}

try {
  await verify();
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Exhibit signing installation check failed.');
  process.exitCode = 1;
}

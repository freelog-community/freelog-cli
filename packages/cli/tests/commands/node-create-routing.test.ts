import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runCli } from '../../src/bin/program';
import * as creation from '../../src/domain/node/create';
import { loginAccount } from '../../src/domain/account/login';
import { applyCliEnv, resetEnvForTests } from '../../src/domain/env';
import { terminalPrompts } from '../../src/adapters/terminalInteraction';

vi.mock('../../src/adapters/terminalInteraction', async (original) => {
  const actual = await original<typeof import('../../src/adapters/terminalInteraction')>();
  return {
    ...actual,
    terminalPrompts: {
      ...actual.terminalPrompts,
      askInput: vi.fn(async () => {
        throw new Error('unexpected terminal input');
      }),
      confirmQuestion: vi.fn(async () => {
        throw new Error('unexpected terminal confirmation');
      }),
    },
  };
});

let homeDir: string;
const ok = (data: unknown) => ({ ret: 0, errCode: 0, data });
const realCreate = creation.createNode;
const fact = { nodeId: 99, ownerUserId: 7, status: 1, nodeTitle: 'Title', nodeName: 'myNode', nodeDomain: 'my-node' };
beforeEach(async () => {
  homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-node-routing-'));
  applyCliEnv({ flag: 'test' });
  await loginAccount({
    cwd: homeDir,
    homeDir,
    loginName: 'synthetic',
    password: 'synthetic',
    loginApi: async () => ({ ret: 0, errCode: 0, data: { userId: 7, username: 'synthetic', token: 'synthetic' } }),
  });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(homeDir, { force: true, recursive: true });
  resetEnvForTests();
});
function fixture() {
  let created = false;
  const nodeCreate = vi.fn(async () => {
    created = true;
    return ok(fact);
  });
  const apis = {
    nodeList: async () => ok({ dataList: [], totalItem: 0 }),
    nodeDetails: async () => ok(created ? fact : null),
    nodeCreate,
  };
  const route = vi.spyOn(creation, 'createNode').mockImplementation((input) => realCreate({ ...input, homeDir, apis }));
  return { nodeCreate, route };
}
const args = () => [
  'node',
  'create',
  '--env',
  'test',
  '--cwd',
  homeDir,
  '--title',
  'Title',
  '--name',
  'myNode',
  '--domain',
  'my-node',
  '--json',
];
it('JSON缺专用确认不打开TTY且不创建，即使带yes', async () => {
  const f = fixture();
  const ask = terminalPrompts.askInput,
    confirm = terminalPrompts.confirmQuestion;
  const errors: string[] = [];
  expect(await runCli([...args(), '--yes'], { writeErr: (s) => errors.push(s), writeOut: (s) => errors.push(s) })).toBe(
    1,
  );
  expect(errors.join('')).toContain('NODE_CREATE_CONFIRM_REQUIRED');
  expect(ask).not.toHaveBeenCalled();
  expect(confirm).not.toHaveBeenCalled();
  expect(f.nodeCreate).not.toHaveBeenCalled();
});
it('完整参数与专用确认正确路由领域后返回节点', async () => {
  const f = fixture();
  expect(await runCli([...args(), '--confirm-create', 'myNode'])).toBe(0);
  expect(f.route).toHaveBeenCalledWith(
    expect.objectContaining({
      cwd: homeDir,
      title: 'Title',
      name: 'myNode',
      domain: 'my-node',
      confirmCreate: 'myNode',
    }),
  );
  expect(f.nodeCreate).toHaveBeenCalledOnce();
  expect(console.log).toHaveBeenCalledWith(JSON.stringify(fact, null, 2));
});

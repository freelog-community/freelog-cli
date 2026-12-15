/** Strict node plans must bind the real request and identity, not merely contain self-consistent hash strings. */
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import {
  createRemoteOperation,
  listRemoteOperations,
  type RemoteOperationIntent,
} from '../../src/local/remoteOperations';
import { authorizationPlanDigest as digest } from '../../src/local/remoteOperationPlans';

const homes: string[] = [];
const scope = () => {
  const homeDir = mkdtempSync(path.join(os.tmpdir(), 'node-plan-'));
  homes.push(homeDir);
  return { homeDir, env: 'test' as const, userId: 7 };
};
afterEach(() => homes.splice(0).forEach((home) => rmSync(home, { recursive: true, force: true })));
const before = {
  nodeId: 12,
  ownerUserId: 7,
  status: 8,
  nodeName: 'ExactName',
  nodeDomain: 'exact-domain',
  nodeTitle: 'Node',
  nodeShortDescription: '',
  nodeLogo: 'old.gif',
  coverImage: '',
  nodeThemeId: 'theme',
  nodeSuspendInfo: ' keep ',
  exhibitMatchTags: [' # '],
  accessMode: 'paused',
};
const desired = { ...before, status: 1, accessMode: 'public' };
const accessPlan = { before, desired, request: { nodeId: 12, status: 1 } };
const account = {
  accountType: 2,
  ownerId: 12,
  ownerUserId: 7,
  status: 1,
  totalBalance: 0,
  availableBalance: 0,
  freezeBalance: 0,
};
const deleted = { nodeId: 12, ownerUserId: 7, status: -1 };
const deletePlan = { before, account, exhibitIds: ['item-a', 'item-b'], desired: deleted };
const access = {
  kind: 'node-access',
  targetId: '12',
  targetType: 2,
  sourceId: '12',
  policyIds: [],
  previousIds: [],
  requestSha256: digest(accessPlan.request),
  previousStateSha256: digest(before),
  desiredStateSha256: digest(desired),
  nodeAccessPlan: accessPlan,
};
const remove = {
  kind: 'node-delete',
  targetId: '12',
  targetType: 2,
  sourceId: '12',
  policyIds: [],
  previousIds: [],
  nodeDeletePlan: deletePlan,
  requestSha256: digest({ method: 'DELETE', path: '/v2/nodes/12' }),
  previousStateSha256: digest({ node: before, account, exhibitIds: deletePlan.exhibitIds }),
  desiredStateSha256: digest(deleted),
};
it.each([access, remove])('accepts a complete, request-bound $kind plan', (intent) => {
  const owner = scope();
  expect(createRemoteOperation(owner, intent as RemoteOperationIntent).operation).toMatchObject({
    kind: intent.kind,
    state: 'prepared',
  });
});

it('persists an explicitly absent account and binds that distinct fact into the previous-state digest', () => {
  const owner = scope();
  const intent = {
    ...remove,
    nodeDeletePlan: { ...deletePlan, account: null },
    previousStateSha256: digest({ node: before, account: null, exhibitIds: deletePlan.exhibitIds }),
  };
  const record = createRemoteOperation(owner, intent as RemoteOperationIntent);
  expect(listRemoteOperations(owner)[0]).toEqual(record);
  expect(record.operation.nodeDeletePlan?.account).toBeNull();
  expect(record.operation.previousStateSha256).not.toBe(remove.previousStateSha256);
});

it.each([null, undefined, {}])('an account change without a matching digest is rejected: %j', (accountFact) => {
  const owner = scope();
  const intent = { ...remove, nodeDeletePlan: { ...deletePlan, account: accountFact } };
  expect(() => createRemoteOperation(owner, intent as RemoteOperationIntent)).toThrowError(
    expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }),
  );
  expect(listRemoteOperations(owner)).toEqual([]);
});
it.each([
  { ...access, sourceId: '13' },
  {
    ...access,
    nodeAccessPlan: { ...accessPlan, desired: { ...desired, nodeTitle: 'unauthorized' } },
    desiredStateSha256: digest({ ...desired, nodeTitle: 'unauthorized' }),
  },
  { ...access, requestSha256: 'a'.repeat(64) },
  { ...access, nodeAccessPlan: { ...accessPlan, before: { ...before, ownerUserId: 8 } } },
  { ...remove, nodeDeletePlan: { ...deletePlan, exhibitIds: ['item-a', 'item-a'] } },
  { ...remove, nodeDeletePlan: { ...deletePlan, account: { ...account, totalBalance: 1 } } },
  {
    ...remove,
    nodeDeletePlan: { ...deletePlan, exhibitIds: ['item-b', 'item-a'] },
    previousStateSha256: digest({ node: before, account, exhibitIds: ['item-b', 'item-a'] }),
  },
  {
    ...remove,
    nodeDeletePlan: { ...deletePlan, account: { ...account, ownerId: 13 } },
    previousStateSha256: digest({
      node: before,
      account: { ...account, ownerId: 13 },
      exhibitIds: deletePlan.exhibitIds,
    }),
  },
  {
    ...access,
    nodeAccessPlan: { ...accessPlan, request: { ...accessPlan.request, nodeTitle: 'hidden-write' } },
    requestSha256: digest({ ...accessPlan.request, nodeTitle: 'hidden-write' }),
  },
  {
    ...access,
    nodeAccessPlan: { ...accessPlan, request: { ...accessPlan.request, nodeSuspendInfo: ' not trimmed ' } },
    requestSha256: digest({ ...accessPlan.request, nodeSuspendInfo: ' not trimmed ' }),
  },
  { ...access, nodeDeletePlan: deletePlan },
  { ...remove, targetType: 4 },
  { ...remove, policyIds: ['policy'] },
  { ...access, previousIds: ['12'] },
  { ...access, kind: 'node-info' },
  {
    ...remove,
    contractPlan: {
      context: { kind: 'collection-item', items: [{ resourceId: 'x', version: '1.0.0' }] },
      subjectType: 1,
      policyTextSha256: 'b'.repeat(64),
    },
  },
])('rejects tampered or mixed $kind plans before journaling', (intent) => {
  const owner = scope();
  expect(() => createRemoteOperation(owner, intent as RemoteOperationIntent)).toThrowError(
    expect.objectContaining({ code: 'REMOTE_OPERATION_INVALID' }),
  );
  expect(listRemoteOperations(owner)).toEqual([]);
});

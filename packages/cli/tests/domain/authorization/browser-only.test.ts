import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { signSourceContract } from '../../../src/domain/authorization/contracts/sourceSign';
import { applyCliEnv } from '../../../src/domain/env';

vi.mock('../../../src/domain/account/requireAuth', () => ({
  requireAuth: () => ({ userId: 21, env: 'dev', token: 'SYNTHETIC_TEST_TOKEN' }),
}));
const homes: string[] = [];
afterEach(() => homes.splice(0).forEach((home) => rmSync(home, { recursive: true, force: true })));
function fixture() {
  applyCliEnv({ flag: 'dev' });
  const homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-browser-only-'));
  homes.push(homeDir);
  const query = vi.fn(async () => ({ ret: 0, errCode: 0, data: [] }));
  const write = vi.fn(async () => ({ ret: 0, errCode: 0, data: [{ contractId: 'contract' }] }));
  return { homeDir, query, write, scope: { homeDir, env: 'dev' as const, userId: 21 } };
}
it.each([2, 4] as const)('已有对象乙方%s不走旧补签POST', async (type) => {
  const f = fixture();
  await expect(
    signSourceContract({
      scope: f.scope,
      licensee: { id: type === 2 ? 80000001 : 'collection', type },
      subject: { id: 'source', type: 1 },
      context:
        type === 2
          ? { kind: 'exhibit', exhibitId: 'exhibit', rootResourceId: 'source', rootSubjectType: 1, version: '1.0.0' }
          : { kind: 'collection-item', items: [{ resourceId: 'item', version: '1.0.0' }] },
      policyId: 'policy',
      yes: true,
      revalidate: async () => {},
      verifySubject: async () => {},
      assertActor: () => {},
      readPolicies: async () => [{ policyId: 'policy', policyName: 'Paid', policyText: 'Pay 1 CNY', status: 1 }],
      apis: { contracts: f.query, signContracts: f.write },
    }),
  ).rejects.toMatchObject({ code: 'CONTRACT_BROWSER_REQUIRED' });
  expect(f.write).not.toHaveBeenCalled();
});

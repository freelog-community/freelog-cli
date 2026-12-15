import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { it, expect } from 'vitest';
import { assertNoExhibitPending } from '../../../src/domain/exhibit/manage';
import { createRemoteOperation } from '../../../src/local/remoteOperations';

it('an unresolved write for exhibit A blocks exhibit B on the same node but not another node', () => {
  const homeDir = mkdtempSync(path.join(os.tmpdir(), 'freelog-node-pending-'));
  try {
    const scope = { homeDir, env: 'dev' as const, userId: 7 };
    createRemoteOperation(scope, {
      kind: 'exhibit-shelf',
      targetId: 'exhibit-a',
      targetType: 2,
      sourceId: '12',
      policyIds: [],
      previousIds: [],
      onlineStatus: 1,
      requestSha256: 'a'.repeat(64),
    });
    expect(() => assertNoExhibitPending(scope, 12, 'exhibit-b')).toThrow('未决');
    expect(() => assertNoExhibitPending(scope, 13, 'exhibit-b')).not.toThrow();
  } finally {
    rmSync(homeDir, { recursive: true, force: true });
  }
});

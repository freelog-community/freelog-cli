import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createIdentity, readIdentity, identityFilePath, prepareIdentityUpdate } from '../../src/local/identity';
import { resolveIdentity } from '../../src/local/resolve';
import type { ResourceIdentityWriteInput } from '../../src/local/types';

const folders: string[] = [];
const project = () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'freelog-storage-source-'));
  folders.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const source = {
  objectId: 'object-1',
  bucketId: 'bucket-1',
  bucketName: 'test-bucket',
  objectName: 'video.mp4',
  sha1: 'a'.repeat(40),
  ownerUserId: 7,
  env: 'dev',
};
const remoteInput = () =>
  ({ subject: 'resource', typeCode: 'RT006003', storageSource: source }) as unknown as ResourceIdentityWriteInput;

it('remote resource identity stores its exact source without a fake local path', () => {
  const cwd = project(),
    identity = createIdentity(cwd, remoteInput());
  expect(JSON.parse(readFileSync(identityFilePath(cwd, identity.n), 'utf8'))).toMatchObject({ storageSource: source });
  expect(readIdentity(cwd, identity.n)).not.toHaveProperty('filePath');
});
it('identity rejects ambiguous simultaneous local and remote sources', () => {
  expect(() => createIdentity(project(), { ...remoteInput(), filePath: 'local.png' })).toThrow();
});
it('switching to a real local artifact removes the remote source', () => {
  const cwd = project(),
    identity = createIdentity(cwd, remoteInput());
  const changed = prepareIdentityUpdate(cwd, identity.n, { filePath: 'local.png' });
  expect(changed.filePath).toBe('local.png');
  expect(changed).not.toHaveProperty('storageSource');
});
it('remote identities do not match a local artifact selector', () => {
  const cwd = project();
  createIdentity(cwd, remoteInput());
  expect(() => resolveIdentity(cwd, 'artifact:video.mp4')).toThrow();
});

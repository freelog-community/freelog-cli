/** Storage-specific durable intents; no credentials or executable API requests are persisted. */
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { z } from 'zod';
import { atomicWriteFile } from '../core/atomicWrite';
import { withLocalFileLock } from './lock';
import { CliError } from '../core/errors';
const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const storageEnvironment = z.enum(['prod', 'dev', 'test']);
const schema = z
  .object({
    id: z.string().uuid(),
    userId: z.number().int().positive(),
    env: storageEnvironment,
    createdAt: z.string().datetime(),
    action: z.enum(['bucket-create', 'bucket-remove', 'upload', 'object-remove']),
    bucketName: z.string().regex(/^([a-z0-9][a-z0-9-]{0,61})?[a-z0-9]$/u),
    bucketStamp: z.string().optional(),
    objectId: z
      .string()
      .regex(/^[A-Za-z0-9_-]+$/u)
      .optional(),
    objectName: z.string().min(1).optional(),
    sha1: z
      .string()
      .regex(/^[a-f0-9]{40}$/u)
      .optional(),
    beforeHash: hash.optional(),
    metadataHash: hash.optional(),
    usageHash: hash.optional(),
    stage: z.enum(['prepared', 'sending-file', 'file-ready', 'sending-object', 'sending', 'rejected']),
    rejection: z.object({ ret: z.number().int(), errCode: z.number().int() }).strict().optional(),
  })
  .strict()
  .superRefine((r, c) => {
    if (
      (r.action !== 'bucket-create' && !r.bucketStamp) ||
      (r.action === 'upload' && (!r.objectName || !r.sha1)) ||
      (r.action === 'object-remove' && (!r.objectId || !r.beforeHash || !r.sha1 || !r.usageHash)) ||
      (r.action !== 'upload' && ['sending-file', 'file-ready', 'sending-object'].includes(r.stage)) ||
      (r.action === 'upload' && r.stage === 'sending') ||
      (r.stage === 'rejected'
        ? !r.rejection || (r.rejection.ret === 0 && r.rejection.errCode === 0)
        : r.rejection !== undefined)
    )
      c.addIssue({ code: z.ZodIssueCode.custom, message: 'Incomplete storage intent' });
  });
export type StorageOperation = z.infer<typeof schema>;
export type StorageScope = Pick<StorageOperation, 'env' | 'userId'> & { homeDir?: string };
export type StorageIntent = Omit<StorageOperation, 'id' | 'createdAt' | 'userId' | 'env' | 'stage'>;
function invalid(): never {
  throw new CliError('存储未决记录无效，已保留', 'STORAGE_OPERATION_INVALID');
}
function dir(s: StorageScope): string {
  if (!Number.isSafeInteger(s.userId) || s.userId <= 0 || !storageEnvironment.safeParse(s.env).success)
    return invalid();
  let p = path.resolve(s.homeDir ?? os.homedir());
  for (const v of ['.freelog', 'storage-operations', s.env, String(s.userId)]) {
    p = path.join(p, v);
    if (existsSync(p) && (!lstatSync(p).isDirectory() || lstatSync(p).isSymbolicLink())) return invalid();
  }
  return p;
}
function file(s: StorageScope, id: string) {
  if (!z.string().uuid().safeParse(id).success) return invalid();
  return path.join(dir(s), `${id}.json`);
}
/** Serialize account/environment storage writes across projects and working directories. */
export function withStorageLock<T>(s: StorageScope, run: () => T): T {
  return withLocalFileLock(path.join(dir(s), '.lock'), 'storage-operation', run);
}
/** Fail closed on malformed or foreign records instead of silently skipping unknown writes. */
export function storageOperations(s: StorageScope): StorageOperation[] {
  const p = dir(s);
  if (!existsSync(p)) return [];
  return readdirSync(p)
    .filter((n) => n !== '.lock')
    .sort()
    .map((n) => {
      try {
        const f = path.join(p, n),
          stat = lstatSync(f);
        if (!stat.isFile() || stat.isSymbolicLink()) return invalid();
        const r = schema.parse(JSON.parse(readFileSync(f, 'utf8')));
        if (n !== `${r.id}.json` || r.userId !== s.userId || r.env !== s.env) return invalid();
        return r;
      } catch {
        return invalid();
      }
    });
}
/** Record intent before any network mutation; callers hold the same account lock. */
export function beginStorageOperation(s: StorageScope, intent: StorageIntent): StorageOperation {
  return withStorageLock(s, () => {
    if (
      storageOperations(s).some(
        (r) =>
          r.bucketName === intent.bucketName || (r.action === 'bucket-create' && intent.action === 'bucket-create'),
      )
    )
      throw new CliError('存储空间有未决操作，请先 storage recover', 'STORAGE_PENDING');
    const r = schema.parse({
      ...intent,
      userId: s.userId,
      env: s.env,
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      stage: 'prepared',
    });
    mkdirSync(dir(s), { recursive: true });
    atomicWriteFile(file(s, r.id), JSON.stringify(r));
    return r;
  });
}
/** Advance only the exact previously observed journal; external edits are never overwritten. */
export function advanceStorageOperation(
  s: StorageScope,
  r: StorageOperation,
  stage: StorageOperation['stage'],
  rejection?: { ret: number; errCode: number },
): StorageOperation {
  return withStorageLock(s, () => {
    const current = storageOperations(s).find((v) => v.id === r.id);
    if (JSON.stringify(current) !== JSON.stringify(r)) return invalid();
    const allowed: Record<StorageOperation['stage'], StorageOperation['stage'][]> = {
      prepared: ['sending', 'sending-file', 'file-ready'],
      'sending-file': ['file-ready', 'rejected'],
      'file-ready': ['sending-object'],
      'sending-object': ['rejected'],
      sending: ['rejected'],
      rejected: [],
    };
    if (!allowed[r.stage].includes(stage)) return invalid();
    const next = schema.parse({ ...r, stage, ...(rejection ? { rejection } : {}) });
    atomicWriteFile(file(s, r.id), JSON.stringify(next));
    return next;
  });
}
/** Remove an exact verified record without touching resource drafts or storage content. */
export function closeStorageOperation(s: StorageScope, r: StorageOperation): void {
  withStorageLock(s, () => {
    const current = storageOperations(s).find((v) => v.id === r.id);
    if (JSON.stringify(current) !== JSON.stringify(r)) return invalid();
    unlinkSync(file(s, r.id));
  });
}

import { describe, expect, it } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readTokenFromFile } from '../src/bin/read-token-file.js';

describe('readTokenFromFile', () => {
  it('reads and trims token file contents', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'auth-cli-token-'));
    const file = join(dir, 'token.txt');
    try {
      await writeFile(file, '  abc.def.ghi  \n', 'utf8');
      await expect(readTokenFromFile(file)).resolves.toBe('abc.def.ghi');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('rejects empty token file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'auth-cli-token-'));
    const file = join(dir, 'empty.txt');
    try {
      await writeFile(file, '   \n', 'utf8');
      await expect(readTokenFromFile(file)).rejects.toMatchObject({ code: 'INVALID_INIT' });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

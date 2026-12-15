/** L-only fixed image projection; every other state file retains full original bytes. */
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { listingAssets, listingHash } from './collection-listing-evidence.mjs';

export function listingSnapshot(root, { external = false } = {}) {
  const allowed = new Set(external ? ['cover.png'] : Object.keys(listingAssets())),
    entries = [];
  function walk(directory) {
    for (const name of readdirSync(directory).sort()) {
      const file = path.join(directory, name),
        stat = lstatSync(file),
        relative = path.relative(root, file).split(path.sep).join('/');
      if (stat.isSymbolicLink()) throw new Error('Owned listing snapshot has a symlink.');
      if (stat.isDirectory()) {
        entries.push({ path: relative, kind: 'directory' });
        walk(file);
      } else if (stat.isFile()) {
        const bytes = readFileSync(file);
        entries.push(
          allowed.has(relative)
            ? { path: relative, kind: 'file', size: bytes.length, sha256: listingHash(bytes) }
            : { path: relative, kind: 'file', bytes: bytes.toString('base64') },
        );
      } else throw new Error('Owned listing snapshot has a special file.');
    }
  }
  walk(root);
  return entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

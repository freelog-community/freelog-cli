/** C04 installed transport and one exact cache-rename fault; no native credentials or real network. */
import fs, { realpathSync } from 'node:fs';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import { loadRecoveryControl, recoveryTrace } from './collection-recovery-control.mjs';
import { installCollectionLocalTransport } from './collection-local-transport.mjs';
import { listingRouteAllowed } from './collection-listing-evidence.mjs';
const config = loadRecoveryControl();
if (!['none', 'cleanup'].includes(config.fault) || realpathSync(process.cwd()) !== config.cwd)
  throw new Error('Invalid listing fault/cwd; CLI execution forbidden.');
const rename = fs.renameSync;
fs.renameSync = function listingCacheFault(source, target) {
  if (config.fault === 'cleanup' && path.resolve(String(target)) === path.join(config.cwd, '.freelog', '1.json')) {
    recoveryTrace(config, { event: 'fault', kind: 'listing-cache-rename' });
    const error = new Error('Synthetic owned identity rename fault.');
    error.code = 'EIO';
    throw error;
  }
  return rename.call(this, source, target);
};
installCollectionLocalTransport(config, listingRouteAllowed);
let streamBytes = 0;
for (const [kind, stream] of [
  ['stdout', process.stdout],
  ['stderr', process.stderr],
]) {
  const write = stream.write;
  stream.write = function tracedWrite(chunk, encoding, callback) {
    const bytes = Buffer.isBuffer(chunk)
      ? chunk
      : Buffer.from(String(chunk), typeof encoding === 'string' ? encoding : 'utf8');
    streamBytes += bytes.length;
    if (streamBytes > 1_000_000) throw new Error('Listing stream observation limit exceeded.');
    recoveryTrace(config, { event: 'stream', kind, bytes: bytes.toString('base64') });
    return write.call(this, chunk, encoding, callback);
  };
}
syncBuiltinESMExports();
recoveryTrace(config, {
  event: 'ready',
  guard: 'collection-listing-local-v1',
  tty: {
    stdin: process.stdin.isTTY === true,
    stdout: process.stdout.isTTY === true,
    stderr: process.stderr.isTTY === true,
  },
});
process.once('exit', () => recoveryTrace(config, { event: 'finished' }));

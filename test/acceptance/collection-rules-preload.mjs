/** Reuse the existing isolated transport/keyring; only C05 routes are admitted. */
import { realpathSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { loadRecoveryControl, recoveryTrace } from './collection-recovery-control.mjs';
import { installCollectionLocalTransport } from './collection-local-transport.mjs';
import { rulesRouteAllowed } from './collection-rules-control.mjs';
const config = loadRecoveryControl();
if (config.fault !== 'none' || realpathSync(process.cwd()) !== config.cwd)
  throw new Error('Invalid C05 fault/cwd; CLI forbidden.');
installCollectionLocalTransport(config, rulesRouteAllowed);
syncBuiltinESMExports();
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
    if (streamBytes > 1_000_000) throw new Error('Rules stream observation limit exceeded.');
    recoveryTrace(config, { event: 'stream', kind, bytes: bytes.toString('base64') });
    return write.call(this, chunk, encoding, callback);
  };
}
recoveryTrace(config, {
  event: 'ready',
  guard: 'collection-rules-local-v1',
  tty: {
    stdin: process.stdin.isTTY === true,
    stdout: process.stdout.isTTY === true,
    stderr: process.stderr.isTTY === true,
  },
});
process.once('exit', () => recoveryTrace(config, { event: 'finished' }));

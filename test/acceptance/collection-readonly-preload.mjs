/** R89 loopback-only, synthetic read-only keyring and actual pipe/terminal flags. */
import { realpathSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { loadRecoveryControl, recoveryTrace } from './collection-recovery-control.mjs';
import { installCollectionLocalTransport } from './collection-local-transport.mjs';
import { readonlyRouteAllowed } from './collection-readonly-evidence.mjs';
const config = loadRecoveryControl();
if (config.fault !== 'none' || realpathSync(process.cwd()) !== config.cwd)
  throw new Error('Invalid readonly fault/cwd; CLI execution forbidden.');
installCollectionLocalTransport(config, readonlyRouteAllowed);
syncBuiltinESMExports();
recoveryTrace(config, {
  event: 'ready',
  guard: 'collection-readonly-local-v1',
  terminal: {
    stdin: process.stdin.isTTY === true,
    stdout: process.stdout.isTTY === true,
    stderr: process.stderr.isTTY === true,
  },
});
process.once('exit', () => recoveryTrace(config, { event: 'finished' }));

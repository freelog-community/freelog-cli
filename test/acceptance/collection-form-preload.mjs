/** C06 actual SDK GET isolation. No domain or response mocks. */
import { realpathSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { loadRecoveryControl, recoveryTrace } from './collection-recovery-control.mjs';
import { installCollectionLocalTransport } from './collection-local-transport.mjs';
import { formRouteAllowed } from './collection-form-evidence.mjs';
const config = loadRecoveryControl();
if (config.fault !== 'none' || realpathSync(process.cwd()) !== config.cwd)
  throw new Error('Invalid owned form control; CLI execution forbidden.');
installCollectionLocalTransport(config, formRouteAllowed);
syncBuiltinESMExports();
recoveryTrace(config, {
  event: 'ready',
  guard: 'collection-form-local-v1',
  terminal: {
    stdin: process.stdin.isTTY === true,
    stdout: process.stdout.isTTY === true,
    stderr: process.stderr.isTTY === true,
  },
});
process.once('exit', () => recoveryTrace(config, { event: 'finished' }));

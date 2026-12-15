/** Only the B4 fixed routes may use the existing isolated loopback/keyring transport. */
import { syncBuiltinESMExports } from 'node:module';
import { installCollectionLocalTransport } from './collection-local-transport.mjs';
import { loadRecoveryControl, recoveryTrace } from './collection-recovery-control.mjs';
import { managementRouteAllowed } from './resource-management-matrix-evidence.mjs';
const config = loadRecoveryControl();
installCollectionLocalTransport(config, managementRouteAllowed);
syncBuiltinESMExports();
recoveryTrace(config, { event: 'ready', guard: 'resource-management-local-v1' });
process.once('exit', () => recoveryTrace(config, { event: 'finished' }));

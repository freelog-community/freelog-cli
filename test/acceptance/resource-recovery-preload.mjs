/** Single-resource route adapter; reuses the existing native-credential and loopback isolation. */
import { syncBuiltinESMExports } from 'node:module';
import { installCollectionLocalTransport } from './collection-local-transport.mjs';
import { loadRecoveryControl, recoveryTrace } from './collection-recovery-control.mjs';
import { resourceRecoveryRouteAllowed } from './resource-recovery-evidence.mjs';
const config = loadRecoveryControl();
installCollectionLocalTransport(config, resourceRecoveryRouteAllowed);
syncBuiltinESMExports();
recoveryTrace(config, { event: 'ready', guard: 'resource-recovery-local-v1' });
process.once('exit', () => recoveryTrace(config, { event: 'finished' }));

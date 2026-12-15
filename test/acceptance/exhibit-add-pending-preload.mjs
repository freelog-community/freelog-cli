/** Limit the installed exhibit signing check to synthetic node, source and exhibit routes. */
import { syncBuiltinESMExports } from 'node:module';
import { installCollectionLocalTransport } from './collection-local-transport.mjs';
import { loadRecoveryControl, recoveryTrace } from './collection-recovery-control.mjs';

const config = loadRecoveryControl();
const reads = new Set([
  '/v2/nodes/12',
  '/v2/nodes/13',
  '/v2/resources/source',
  '/v2/resources/source/versions',
  '/v2/resources/types/getInfoByCode',
  '/v2/presentables/list',
  '/v2/presentables/detail',
  '/v2/presentables/existing-exhibit',
]);
installCollectionLocalTransport(
  config,
  (method, route) =>
    typeof route === 'string' &&
    ((method === 'GET' && reads.has(route.split('?')[0])) || (method === 'POST' && route === '/v2/presentables')),
);
syncBuiltinESMExports();
recoveryTrace(config, { event: 'ready' });

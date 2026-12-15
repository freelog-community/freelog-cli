import { afterAll, afterEach, beforeEach } from 'vitest';
// Reuse the single transport guard; package tests inject clients/fetch, never real platform credentials.
import { installUnitNetworkGuard } from '../../cli/tests/helpers/unit-network-guard.mjs';

const guard = installUnitNetworkGuard();
beforeEach(() => guard.assertClean());
afterEach(() => guard.assertClean());
afterAll(() => {
  try {
    guard.assertClean();
  } finally {
    guard.dispose();
  }
});

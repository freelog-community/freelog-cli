import { afterAll, afterEach, beforeEach, vi } from 'vitest';
import { installUnitNetworkGuard } from './helpers/unit-network-guard.mjs';

const networkGuard = installUnitNetworkGuard();

// Temp home只隔离selector文件，不隔离OS keyring。原生模块须在生产适配器导入前封锁；
// 漏注入或resetModules后恢复默认store时也只能失败，不能读写宿主凭据。
vi.mock('@napi-rs/keyring', () => ({
  Entry: class {
    constructor() {
      throw new Error('UNIT_NATIVE_CREDENTIAL_ACCESS_FORBIDDEN');
    }
  },
}));

let releaseCredentials: (() => void) | undefined;

beforeEach(async () => {
  // A skipped cleanup cannot retain the preceding test's in-memory credentials.
  releaseCredentials?.();
  releaseCredentials = undefined;
  // Do not clear attempt counters here: a swallowed top-level request must still fail.
  networkGuard.assertClean();
  const { applyCliEnv } = await import('../src/domain/env');
  applyCliEnv({ flag: 'dev' });
  const { setCredentialStoreForTests } = await import('../src/local/auth');
  const values = new Map<string, string>();
  setCredentialStoreForTests({
    get: (key) => values.get(key),
    set: (key, value) => {
      values.set(key, value);
    },
    delete: (key) => values.delete(key),
  });
  // resetModules可创建新auth实例，静态导出的旧实例仍须解除本项Map引用。
  releaseCredentials = () => {
    values.clear();
    setCredentialStoreForTests();
  };
});

async function finishIsolation(dispose = false): Promise<void> {
  const failures: unknown[] = [];
  try {
    releaseCredentials?.();
    releaseCredentials = undefined;
    const { setCredentialStoreForTests } = await import('../src/local/auth');
    setCredentialStoreForTests();
  } catch (error) {
    failures.push(error);
  }
  try {
    networkGuard.assertClean();
  } catch (error) {
    failures.push(error);
  } finally {
    if (dispose) networkGuard.dispose();
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, 'UNIT_ISOLATION_CLEANUP_FAILED');
}

afterEach(() => finishIsolation());
// Setup hooks run before test hooks; its final afterAll runs after their cleanup in stack order.
afterAll(() => finishIsolation(true));

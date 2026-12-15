import { beforeEach, expect, it, vi } from 'vitest';
import { withAuthModuleRequests } from '../../src/adapters/authModuleRequests';
import { FUtil } from '../../src/platform/api';

vi.mock('../../src/platform/api', () => ({ FUtil: { Request: vi.fn() } }));

const sdkRequest = vi.mocked(FUtil.Request);
const config = { method: 'GET', url: '/example' };

function gate() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

beforeEach(() => {
  sdkRequest.mockReset();
});

it('only applies an explicit interceptor in its command and forwards all SDK arguments', async () => {
  const options = { noRedirect: true, noErrorAlert: true };
  const response = { data: 'sample' };
  const resume = gate();
  const intercept = vi.fn(async (_config, send: () => ReturnType<typeof FUtil.Request>) => send());
  sdkRequest.mockResolvedValue(response);

  const scoped = withAuthModuleRequests(async () => {
    await resume.wait;
    return FUtil.Request(config, options);
  }, intercept);
  try {
    await expect(withAuthModuleRequests(() => FUtil.Request(config))).resolves.toBe(response);
    expect(intercept).not.toHaveBeenCalled();
  } finally {
    resume.open();
  }
  await expect(scoped).resolves.toBe(response);
  expect(intercept).toHaveBeenCalledExactlyOnceWith(config, expect.any(Function));
  expect(sdkRequest.mock.calls).toEqual([[config], [config, options]]);
});

it.each([false, true])('releases the rule once the command finishes (rejects: %s)', async (rejects) => {
  const resume = gate();
  const failure = new Error('SDK response error');
  const intercept = vi.fn();
  sdkRequest.mockRejectedValueOnce(failure);
  let delayed!: Promise<unknown>;

  const command = withAuthModuleRequests(async () => {
    delayed = resume.wait.then(() => FUtil.Request(config));
    if (rejects) throw failure;
  }, intercept);
  if (rejects) await expect(command).rejects.toBe(failure);
  else await expect(command).resolves.toBeUndefined();

  const result = expect(delayed).rejects.toBe(failure);
  resume.open();
  await result;
  expect(intercept).not.toHaveBeenCalled();
  expect(sdkRequest).toHaveBeenCalledExactlyOnceWith(config);
});

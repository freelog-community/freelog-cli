/** Node SDK request lifecycles. Buffered requests and streams release resources at different stages. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { Agent, globalAgent } from 'node:https';
import { Readable } from 'node:stream';
import { AxiosError, CanceledError, isAxiosError, type AxiosRequestConfig } from 'axios';

const requestProtection = new AsyncLocalStorage<true>();
const DEFAULT_TIMEOUT_MS = 30_000;

function createRequestAgent(signal: AbortSignal): Agent {
  // Axios forwards these options to its proxy agent before CONNECT completes.
  const options = { ...globalAgent.options, keepAlive: false, timeout: 0, signal };
  return new Agent(options);
}

/** Scope only the SDK call, preserving its sync return shape as well as async context. */
export function withNodeRequestProtection<T>(request: () => T): T {
  return requestProtection.run(true, request);
}

export async function dispatchNodeRequest<T>(
  config: AxiosRequestConfig,
  dispatch: (config: AxiosRequestConfig) => Promise<T>,
): Promise<T> {
  // FormData uploads finish when their own sender settles. Raw Axios SSE bypasses this entry.
  if (!requestProtection.getStore() || config.responseType === 'stream' || config.data instanceof FormData)
    return dispatch(config);

  const caller = config.signal;
  if (caller?.aborted) throw new CanceledError();
  const timeout =
    config.timeout && config.timeout > 0 ? Math.min(config.timeout, DEFAULT_TIMEOUT_MS) : DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const agent =
    config.httpsAgent === undefined && config.adapter === undefined ? createRequestAgent(controller.signal) : undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel: (() => void) | undefined;
  try {
    const stop = new Promise<never>((_resolve, reject) => {
      const fail = (error: Error) => {
        // Publish the known cause before aborting the adapter to preserve its classification.
        reject(error);
        controller.abort();
      };
      cancel = () => fail(new CanceledError());
      caller?.addEventListener?.('abort', cancel);
      timer = setTimeout(() => fail(new AxiosError('Platform request timed out', AxiosError.ETIMEDOUT)), timeout);
    });
    return await Promise.race([
      stop,
      dispatch({ ...config, timeout, signal: controller.signal, ...(agent ? { httpsAgent: agent } : {}) }),
    ]);
  } finally {
    clearTimeout(timer);
    if (cancel) caller?.removeEventListener?.('abort', cancel);
    agent?.destroy();
  }
}

function closeResponseStream(stream: unknown): void {
  if (stream instanceof Readable && !stream.destroyed) stream.destroy();
}

/** Bound response opening; the consumer retains its own deadline for reading the stream. */
export async function withNodeStreamRequest<T extends AsyncIterable<unknown>, R>(
  open: (controls: { signal: AbortSignal; httpsAgent: Agent }) => Promise<T>,
  consume: (stream: T) => Promise<R>,
): Promise<R> {
  const controller = new AbortController();
  const agent = createRequestAgent(controller.signal);
  let stream: T | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new AxiosError('Platform stream connection timed out', AxiosError.ETIMEDOUT));
        controller.abort();
      }, DEFAULT_TIMEOUT_MS);
    });
    const opening = open({ signal: controller.signal, httpsAgent: agent }).then(
      (response) => {
        if (controller.signal.aborted) closeResponseStream(response);
        return response;
      },
      (error: unknown) => {
        // A rejected HTTP response can still carry an unread Node stream.
        if (isAxiosError(error)) closeResponseStream(error.response?.data);
        throw error;
      },
    );
    stream = await Promise.race([opening, deadline]).finally(() => clearTimeout(timer));
    return await consume(stream);
  } finally {
    clearTimeout(timer);
    closeResponseStream(stream);
    controller.abort();
    agent.destroy();
  }
}

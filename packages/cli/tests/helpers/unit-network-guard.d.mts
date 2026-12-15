/** Vitest process-local transport guard; it does not sandbox DNS, child processes, workers or native extensions. */
export function installUnitNetworkGuard(): { assertClean(): void; dispose(): void };
/** Register one already-bound, caller-owned numeric loopback HTTP origin and return its cleanup. */
export function allowUnitLoopback(origin: string): () => void;

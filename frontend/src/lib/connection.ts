import { create } from "zustand";

/**
 * Whether the server can be reached. The browser says when it is offline at once; everything else is learned from
 * requests: one that fails is followed by a look of our own, and two failures in a row mean the connection is gone.
 */
export const useConnection = create<{ down?: "offline" | "server" }>(() => ({}));

/** Between looks while the server can't be reached. */
export const PROBE_MS = 4000;
const PROBE_LIMIT_MS = 10_000;
/** Requests that fail closer together than this failed for the same reason. */
const TOGETHER_MS = 1000;
const FAILURES = 2;

let failures = 0;
let lastFailure = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

/** A gateway or tunnel answered in the server's place. */
export const isGateway = (status: number) => status === 502 || status === 504 || (status >= 520 && status <= 530);

/** Calls back each time the server answers again after a failure. */
export function onBack(callback: () => void): () => void {
  listeners.add(callback);
  return () => void listeners.delete(callback);
}

/** At once while the server can be reached, otherwise when it can be again. */
export function whenBack(): Promise<void> {
  if (!useConnection.getState().down) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = onBack(() => {
      stop();
      resolve();
    });
  });
}

/** The server answered, whatever it said. */
export function reachable() {
  if (failures === 0 && !useConnection.getState().down) return;
  failures = 0;
  clearTimeout(timer);
  timer = undefined;
  useConnection.setState({ down: undefined });
  for (const callback of [...listeners]) callback();
}

/** A request got no answer from the server. */
export function unreachable() {
  const now = Date.now();
  if (failures === 0 || now - lastFailure >= TOGETHER_MS) {
    failures += 1;
    lastFailure = now;
  }
  if (globalThis.navigator?.onLine === false) useConnection.setState({ down: "offline" });
  else if (failures >= FAILURES) useConnection.setState({ down: "server" });
  timer ??= setTimeout(() => void probe(), PROBE_MS);
}

async function probe() {
  clearTimeout(timer);
  timer = undefined;
  const stop = new AbortController();
  const limit = setTimeout(() => stop.abort(), PROBE_LIMIT_MS);
  try {
    const { status } = await fetch("/api/health", { cache: "no-store", signal: stop.signal });
    if (isGateway(status)) unreachable();
    else reachable();
  } catch {
    unreachable();
  } finally {
    clearTimeout(limit);
  }
}

globalThis.window?.addEventListener("offline", () => unreachable());
globalThis.window?.addEventListener("online", () => void probe());
// A phone that wakes up looks at once instead of when an old timer runs
globalThis.document?.addEventListener("visibilitychange", () => {
  if (timer !== undefined && document.visibilityState === "visible") void probe();
});

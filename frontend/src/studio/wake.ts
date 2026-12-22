/**
 * Phones stop a page's timers while the screen is locked or another app is open. These helpers carry on
 * the moment the person is back, instead of when an old timer happens to run.
 */
const EVENTS: [EventTarget | undefined, string][] = [
  [globalThis.document, "visibilitychange"],
  [globalThis.window, "pageshow"],
  [globalThis.window, "online"],
];

/** Calls back when the page is shown again or the network returns. Returns a function that stops it. */
export function onWake(callback: () => void): () => void {
  const wake = () => {
    if (globalThis.document?.visibilityState !== "hidden") callback();
  };
  for (const [target, name] of EVENTS) target?.addEventListener(name, wake);
  return () => {
    for (const [target, name] of EVENTS) target?.removeEventListener(name, wake);
  };
}

/** Waits, but ends early when the page wakes up. */
export function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const end = () => {
      clearTimeout(timer);
      stop();
      resolve();
    };
    const timer = setTimeout(end, ms);
    const stop = onWake(end);
  });
}

/** Waits the full time by the clock, also when the page slept for part of it. */
export async function waitUntil(time: number): Promise<void> {
  while (Date.now() < time) await pause(time - Date.now());
}

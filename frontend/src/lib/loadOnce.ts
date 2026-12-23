/** Loads something at most once, and keeps it at hand for whoever asks later. A load that failed is tried again. */
export function loadOnce<T>(load: () => Promise<T>): { start: () => Promise<void>; ready: () => T | undefined } {
  let result: T | undefined;
  let running: Promise<void> | undefined;
  return {
    ready: () => result,
    start: () => (running ??= load().then(
      (value) => { result = value; },
      (err) => {
        running = undefined;
        throw err;
      },
    )),
  };
}

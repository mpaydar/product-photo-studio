import { ApiError } from "../lib/http";

/** How long a collage file waits for its photos' serial checks, in all, and how often it asks again. */
export const SERIALS_WAIT_MS = 120_000;
export const SERIALS_RETRY_MS = 2_000;

/** Said while waiting: the server's estimate when it gave one, else the time waited so far. */
export const hidingLine = (seconds: number) => `Hiding serials… (${Math.max(1, Math.round(seconds))} s)`;
/** Said when the wait is over and the checks still aren't done: nothing was made. */
export const SERIALS_LATE = "The photos are still being checked for serial numbers, so the collage wasn't made. Try again in a minute.";

/**
 * Orders a collage file, the server first hiding serials in its photos: while it answers 409 text_pending, asks again
 * every 2 s (never sooner than it asked), saying how long, for up to 2 minutes. Never a silent loop: past that,
 * it throws with SERIALS_LATE. Other errors are thrown as they are.
 */
export async function orderWithSerials<T>(order: () => Promise<T>, {
  onWait, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now(), signal,
}: { onWait: (line: string | undefined) => void; sleep?: (ms: number) => Promise<unknown>; now?: () => number; signal?: AbortSignal }): Promise<T> {
  const start = now();
  for (;;) {
    try {
      const made = await order();
      onWait(undefined);
      return made;
    } catch (err) {
      if (!(err instanceof ApiError) || err.code !== "text_pending") {
        onWait(undefined);
        throw err;
      }
      const waited = now() - start;
      if (waited >= SERIALS_WAIT_MS || signal?.aborted) {
        onWait(undefined);
        throw new Error(SERIALS_LATE);
      }
      onWait(hidingLine(err.estimateSeconds ?? waited / 1000));
      await sleep(Math.max(SERIALS_RETRY_MS, Math.min(err.retryAfterMs ?? 0, 30_000)));
    }
  }
}

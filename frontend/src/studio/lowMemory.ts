import { ApiError } from "../lib/http";

/** The server had too little free memory. Nothing was saved, and the same request can go again. */
export const isLowMemory = (err: unknown): boolean => err instanceof ApiError && err.code === "low_memory";

export const BUSY_NOW = "The app is busy right now. Please try again in a moment.";

export const BUSY_PAUSE_MS = 5000;
const MORE_TRIES = 3;

/** Waiting for room ended because the seller went on: Undo, another cutout, or the photo was left. Nothing to say. */
export class NoLongerWanted extends Error {}

/**
 * Sends the same again by itself while the server has too little free memory, so a short busy moment is nobody's
 * chore. Safe to repeat: the server saved nothing then. `wanted` is asked before each further try.
 */
export async function untilThereIsRoom<T>(send: () => Promise<T>, wanted: () => boolean): Promise<T> {
  for (let left = MORE_TRIES; ; left--) {
    try {
      return await send();
    } catch (err) {
      if (!isLowMemory(err) || left === 0) throw err;
    }
    await new Promise((r) => setTimeout(r, BUSY_PAUSE_MS));
    if (!wanted()) throw new NoLongerWanted();
  }
}

import { ApiError } from "../lib/http";

/** The server refused: what was sent is of a picture the photo no longer shows. */
export const isRetaken = (err: unknown) => err instanceof ApiError && err.code === "picture_changed";

/**
 * Whether what this device has of a photo fits the picture the server shows now. The server numbers each photo's
 * pictures (`picture`): another number means it was retaken, or a retake undone, here or on another device. Asked
 * before any edit revision is compared: a photo without a saved edit keeps revision 0 through a retake.
 */
export type Fits = "yes" | "no" | "unsure";

export interface Copy {
  /** The number kept with it. Copies from before the app kept one have none. */
  picture?: number;
  /** The cutout it draws. */
  cutoutRevision?: number | null;
  /** The repaired original it draws, if any. */
  originalRevision?: number | null;
}

/**
 * `now`: the server's number, missing on an older server: then everything fits, as before. `cutouts`: the cutout
 * numbers the server has for the present picture, read just now, needed only for a copy without a number: one above
 * `now` may belong to a retake that was undone.
 */
export function fits(copy: Copy, now: number | undefined, cutouts?: number[]): Fits {
  if (now === undefined) return "yes";
  if (copy.picture !== undefined) return copy.picture === now ? "yes" : "no";
  if (copy.originalRevision && copy.originalRevision <= now) return "no";
  const cutout = copy.cutoutRevision ?? undefined;
  // The first picture; a cutout the server doesn't know may be of a retake that was undone, or just an old one
  if (now === 0) return cutout === undefined || cutouts?.includes(cutout) ? "yes" : "unsure";
  if (cutout === undefined) return "unsure";
  if (cutout <= now) return "no";
  return cutouts ? (cutouts.includes(cutout) ? "yes" : "no") : "unsure";
}

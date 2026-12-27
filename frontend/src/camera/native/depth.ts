import { loadLocalEdit } from "../../studio/edits";
import type { StudioPhoto } from "../../studio/photos";

const SAYS = { used: "depth edge", not_used: "depth saved, usual edge", none: "no depth" };

/** By cutout version: whether the photo's depth helped make it. A version that isn't there isn't known. */
export type CutoutDepth = Record<number, keyof typeof SAYS>;

/** The trial server's `cutout_depth`. Undefined from a server without depth: then nothing about it shows. */
export function readDepth(value: unknown): CutoutDepth | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  return Object.fromEntries(Object.entries(value).filter(([, word]) => typeof word === "string" && Object.hasOwn(SAYS, word))) as CutoutDepth;
}

/** Which way made the cutout that shows, by the server's word: after an Undo it's an older one. */
export function depthSays(photo: Pick<StudioPhoto, "key" | "cutoutRevision" | "stopped" | "depth">): string | undefined {
  if (!photo.depth || photo.stopped) return undefined;
  const source = loadLocalEdit(photo.key)?.source;
  // Without a cutout's number, as after a retake, the edit takes the photo's newest and says nothing of the background
  if (source && source.cutoutRevision !== null && !source.removeBackground) return undefined;
  const showing = source?.cutoutRevision ?? photo.cutoutRevision, word = showing === undefined ? undefined : photo.depth[showing];
  return word && SAYS[word];
}

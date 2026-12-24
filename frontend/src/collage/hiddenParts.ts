import { readEditState, type Cover } from "../editor/editState";
import { currentEdit } from "../studio/currentEdit";
import { localEdit } from "../studio/edits";
import type { StudioPhoto } from "../studio/photos";
import { mergeCovers } from "../studio/mergeCovers";
import { getEdit } from "../studio/server";

type Photo = Pick<StudioPhoto, "key" | "cutoutRevision" | "stopped" | "picture"> & { imageId: string };

/** How long the server may take before it counts as not reached. */
const WITHIN_MS = 15_000;

/**
 * What the seller hid on a photo in the editor, by hand or by the app, from its newest edit: for a collage, which
 * draws the photo itself. Undefined when that isn't known, which is never the same as nothing hidden; "full" when two
 * devices hid more than one photo can have, which only the seller can sort out.
 */
export async function hiddenParts(photo: Photo, within = WITHIN_MS): Promise<Cover[] | "full" | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((done) => { timer = setTimeout(() => done(undefined), within); });
  const found = await Promise.race([look(photo).catch(() => undefined), late]);
  clearTimeout(timer);
  return found;
}

async function look(photo: Photo): Promise<Cover[] | "full" | undefined> {
  const now = await currentEdit(photo);
  // Unasked: something may have been hidden on another device
  if (now.kind === "edit") return now.unasked ? undefined : (now.state.covers ?? []);
  if (now.kind === "unread") return undefined;
  // Changed here and somewhere else: what is hidden in either stays hidden. Also after a retake on another device, as
  // the collage may still draw the old picture
  const { state } = await getEdit(photo.imageId);
  const there = state === null ? undefined : readEditState(state).covers;
  return mergeCovers(localEdit(photo.key)?.state.covers, there) ?? "full";
}

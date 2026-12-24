import { MAX_COVERS, readEditState, type Cover } from "../editor/editState";
import { currentEdit } from "../studio/currentEdit";
import { localEdit } from "../studio/edits";
import type { StudioPhoto } from "../studio/photos";
import { getEdit } from "../studio/server";

type Photo = Pick<StudioPhoto, "key" | "cutoutRevision" | "stopped"> & { imageId: string };

/** How long the server may take before it counts as not reached. */
const WITHIN_MS = 15_000;

/**
 * What the seller hid on a photo in the editor, by hand or by the app, from its newest edit: for a collage, which
 * draws the photo itself. Undefined when that isn't known, which is never the same as nothing hidden.
 */
export async function hiddenParts(photo: Photo, within = WITHIN_MS): Promise<Cover[] | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((done) => { timer = setTimeout(() => done(undefined), within); });
  const found = await Promise.race([look(photo).catch(() => undefined), late]);
  clearTimeout(timer);
  return found;
}

async function look(photo: Photo): Promise<Cover[] | undefined> {
  const now = await currentEdit(photo);
  // Unasked: something may have been hidden on another device
  if (now.kind === "edit") return now.unasked ? undefined : (now.state.covers ?? []);
  if (now.kind === "unread") return undefined;
  // Changed here and somewhere else: what is hidden in either stays hidden
  const there = readEditState((await getEdit(photo.imageId)).state).covers ?? [];
  const here = localEdit(photo.key)?.state.covers ?? [];
  const both = [...here, ...there.filter((c) => !here.some((h) => JSON.stringify(h) === JSON.stringify(c)))];
  return both.length > MAX_COVERS ? undefined : both;
}

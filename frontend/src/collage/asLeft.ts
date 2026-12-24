import { readEditState, type Cover, type EditState } from "../editor/editState";
import { currentEdit } from "../studio/currentEdit";
import { localEdit, meetEdits } from "../studio/edits";
import type { StudioPhoto } from "../studio/photos";
import { mergeCovers } from "../studio/mergeCovers";
import { getEdit, hasRevision } from "../studio/server";

type Photo = Pick<StudioPhoto, "key" | "cutoutRevision" | "stopped"> & { imageId: string };

/** What a collage takes from a photo's edit: everything that decides which parts of it can be seen. Not its light or background. */
export interface AsLeft extends Pick<EditState, "crop" | "orient" | "brush"> {
  covers: Cover[];
  /** The version the edit uses: Tap to erase and the edge brush are saved in it. */
  cutoutRevision: number | null;
}

/** How long the server may take before it counts as not reached. */
const WITHIN_MS = 15_000;

/**
 * A photo as the seller left it in the editor, from its newest edit, for a collage, which draws the photo itself.
 * Undefined when that isn't known, which is never the same as nothing hidden. Changed on two
 * devices, both are brought together. Two answers when that can't be done, so the photo is left out: "full", they hid
 * more than one photo can have; "two", it was cropped or turned so differently that no part is shown on both.
 */
export async function asLeft(photo: Photo, within = WITHIN_MS): Promise<AsLeft | "full" | "two" | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((done) => { timer = setTimeout(() => done(undefined), within); });
  const found = await Promise.race([look(photo).catch(() => undefined), late]);
  clearTimeout(timer);
  return found;
}

async function look(photo: Photo): Promise<AsLeft | "full" | "two" | undefined> {
  const now = await currentEdit(photo);
  // Unasked: something may have been hidden on another device
  if (now.kind === "edit") return now.unasked ? undefined : existing(photo, taken(photo, now.state));
  if (now.kind === "unread") return undefined;
  // Changed here and somewhere else: what is hidden or erased in either stays so
  const theirs = readEditState((await getEdit(photo.imageId)).state);
  const local = localEdit(photo.key);
  if (!local) return undefined;
  // As the editor and the unsent saves do it
  const met = meetEdits(local.state, theirs);
  if (met) return existing(photo, taken(photo, met.state));
  return mergeCovers(local.state.covers, theirs.covers) ? "two" : "full";
}

const taken = (photo: Photo, { covers, crop, orient, brush, source }: EditState): AsLeft =>
  ({ covers: covers ?? [], crop, orient, brush, cutoutRevision: source.cutoutRevision ?? photo.cutoutRevision ?? null });

/** Only with the very version the seller saw: another one could show what they erased. */
async function existing(photo: Photo, left: AsLeft): Promise<AsLeft | undefined> {
  const { cutoutRevision: n } = left;
  if (n === null || n === photo.cutoutRevision) return left;
  return (await hasRevision(photo.imageId, n)) ? left : undefined;
}

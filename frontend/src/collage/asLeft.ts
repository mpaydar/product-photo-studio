import { newEditState, readEditState, type Cover, type EditState } from "../editor/editState";
import { currentEdit } from "../studio/currentEdit";
import { localEdit, meetEdits } from "../studio/edits";
import type { StudioPhoto } from "../studio/photos";
import { fits } from "../studio/picture";
import { mergeCovers } from "../studio/mergeCovers";
import { getEdit, hasRevision } from "../studio/server";

type Photo = Pick<StudioPhoto, "key" | "cutoutRevision" | "stopped" | "picture"> & { imageId: string };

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
 * more than one photo can have; "two", it was cropped, turned
 * or erased so differently that one could show what isn't seen on the other. "retaken": what was hidden is of another
 * picture than the photo shows now, so it's never brought together with it, nor taken for hidden here.
 */
export async function asLeft(photo: Photo, within = WITHIN_MS): Promise<AsLeft | "full" | "two" | "retaken" | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((done) => { timer = setTimeout(() => done(undefined), within); });
  const found = await Promise.race([look(photo).catch(() => undefined), late]);
  clearTimeout(timer);
  return found;
}

async function look(photo: Photo): Promise<AsLeft | "full" | "two" | "retaken" | undefined> {
  const now = await currentEdit(photo);
  // Unasked: something may have been hidden on another device
  if (now.kind === "edit") return now.unasked ? undefined : existing(photo, taken(photo, now.state));
  if (now.kind === "unread") return undefined;
  if (now.kind === "retaken") return "retaken";
  // The seller was asked which one to keep and hasn't answered
  if (localEdit(photo.key)?.open) return "two";
  // Changed here and somewhere else: what is hidden or erased in either stays so
  const saved = await getEdit(photo.imageId);
  const local = localEdit(photo.key);
  if (!local) return undefined;
  // Retaken since currentEdit asked
  if (fits({ picture: local.picture, ...local.state.source }, saved.picture) === "no") return "retaken";
  const theirs = readEditState(saved.state);
  // As the editor and the unsent saves do it
  const met = clash(photo, local.state, theirs) ? undefined : meetEdits(local.state, theirs);
  if (met) return existing(photo, taken(photo, met.state));
  return mergeCovers(local.state.covers, theirs.covers) ? "two" : "full";
}

/** Whether bringing the two together could show what one of them hides: a collage then goes without the photo. */
function clash(photo: Photo, here: EditState, there: EditState): boolean {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const [a, b] = [taken(photo, here), taken(photo, there)];
  // What was tapped away is kept in the version: another one doesn't have it
  if (a.cutoutRevision !== b.cutoutRevision) return true;
  // A part brought back is painted over what was erased before it. Fine only on top of everything there
  const onTop = b.brush.every((s, i) => same(s, a.brush[i]));
  if (!onTop && [...a.brush, ...b.brush].some((s) => s.mode === "restore")) return true;
  // A crop is of the turned photo
  const whole = (e: AsLeft) => same(e.crop, newEditState().crop);
  return !same(a.orient, b.orient) && !(whole(a) && whole(b));
}

const taken = (photo: Photo, { covers, crop, orient, brush, source }: EditState): AsLeft =>
  ({ covers: covers ?? [], crop, orient, brush, cutoutRevision: source.cutoutRevision ?? photo.cutoutRevision ?? null });

/** Only with the very version the seller saw: another one could show what they erased. */
async function existing(photo: Photo, left: AsLeft): Promise<AsLeft | undefined> {
  const { cutoutRevision: n } = left;
  if (n === null || n === photo.cutoutRevision) return left;
  return (await hasRevision(photo.imageId, n)) ? left : undefined;
}

import { readEditState, type EditState } from "../editor/editState";
import { localEdit, startState, type LocalEdit } from "./edits";
import { withCutout } from "../editor/editState";
import type { StudioPhoto } from "./photos";
import { fits, type Copy } from "./picture";
import { getEdit, presentCutouts, type SavedEdit } from "./server";

/**
 * The newest edit of a photo, for a file that leaves the app. A part hidden since, here, in another tab or on another
 * device, must be hidden in the file too; so a look that isn't known to be the newest is never taken silently.
 */
export type Current =
  /** `unasked`: the server couldn't be asked, so a change made on another device wouldn't be known. */
  | { kind: "edit"; state: EditState; unasked: boolean }
  /** No edit here, and the server couldn't be asked: there may be one, with hidden parts. Not the same as none. */
  | { kind: "unread" }
  /** Changed here and somewhere else, and not brought together yet. */
  | { kind: "both" }
  /** What's here is of a picture the photo no longer shows, or may be: no file is made of it, opening the photo tells. */
  | { kind: "retaken" };

type Photo = Pick<StudioPhoto, "key" | "imageId" | "cutoutRevision" | "stopped" | "picture">;

const same = (a: EditState, b: EditState) => JSON.stringify(a) === JSON.stringify(b);
/** A save on its way looks like a change made elsewhere until its answer is here: looked at again. */
const AGAIN_MS = 700;
const TRIES = 4;

/** `onBoth`: told at the first sign of a change made elsewhere, for a caller that can't wait for the last look. */
export async function currentEdit(photo: Photo, wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), onBoth?: () => void): Promise<Current> {
  for (let i = 1; ; i++) {
    // The seller was asked which of two versions to keep and hasn't answered: known without the server
    const open = localEdit(photo.key)?.open;
    if (open) return { kind: open.alone ? "retaken" : "both" };
    const now = await look(photo);
    if (now.kind !== "both" || i === TRIES) return now;
    onBoth?.();
    await wait(AGAIN_MS);
  }
}

async function look(photo: Photo): Promise<Current> {
  // The list may know of the retake already: then the server's answer, or its silence, changes nothing
  const copy = localEdit(photo.key);
  if (copy && fits(copyOf(copy), photo.picture) === "no") return { kind: "retaken" };
  const saved = photo.imageId ? await getEdit(photo.imageId).catch(() => undefined) : undefined;
  // Read after the answer: what was changed here meanwhile counts
  const local = localEdit(photo.key);
  // Before any revision: a photo without a saved edit keeps revision 0 through a retake
  if (saved && !(await ofThisPicture(photo, local, saved))) return { kind: "retaken" };
  if (!saved) return local ? { kind: "edit", state: local.state, unasked: true } : { kind: "unread" };
  const theirs = saved.revision > 0 && saved.state !== null ? readEditState(saved.state) : undefined;
  if (!theirs || (local && local.base === saved.revision)) return { kind: "edit", state: local?.state ?? startOf(photo), unasked: false };
  if (local?.unsent && !same(local.state, theirs)) return { kind: "both" };
  return { kind: "edit", state: theirs, unasked: false };
}

const copyOf = (local: LocalEdit): Copy => ({ picture: local.picture, ...local.state.source });

async function ofThisPicture(photo: Photo, local: LocalEdit | undefined, { picture, revision, state }: SavedEdit): Promise<boolean> {
  if (picture === undefined) return true;
  const copies: Copy[] = [photo];
  // The present picture's own cutout, as the list has it: known without asking
  const known = (cutout?: number | null) => photo.picture === picture && cutout === photo.cutoutRevision;
  // The server's own edit too: before it numbered pictures, another device could save its old look over a retake
  const theirs = revision > 0 && state !== null ? readEditState(state).source : undefined;
  if (theirs?.originalRevision) copies.push({ originalRevision: theirs.originalRevision, cutoutRevision: theirs.cutoutRevision ?? photo.cutoutRevision });
  else if (theirs?.cutoutRevision && !known(theirs.cutoutRevision)) copies.push({ cutoutRevision: theirs.cutoutRevision });
  if (local) {
    const mine = copyOf(local);
    // The same as the server's: without a cutout there is nothing to hold against it
    const agreed = mine.picture === undefined && revision > 0 && local.base === revision && !mine.cutoutRevision && !mine.originalRevision;
    if (!agreed && !(mine.picture === undefined && !mine.originalRevision && known(mine.cutoutRevision))) copies.push(mine);
  }
  let found = copies.map((c) => fits(c, picture));
  if (found.includes("unsure")) {
    const cutouts = await presentCutouts(photo.imageId!).catch(() => undefined);
    found = copies.map((c) => fits(c, picture, cutouts));
  }
  return found.every((f) => f === "yes");
}

/** What the editor would show on first opening it: the start look, with its cutout when there is one. */
function startOf(photo: Photo): EditState {
  const start = startState();
  return photo.cutoutRevision && !photo.stopped ? withCutout(start, photo.cutoutRevision) : start;
}

const copyHere = (key: string) => { const local = localEdit(key); return local && JSON.stringify(local.state); };

/** What each photo's file was drawn from, by photo key, and this browser's copy at that moment. */
export type DrawnFrom = Map<string, { photo: Photo; state: EditState; here?: string }>;
export const drawnFrom = (photo: Photo, state: EditState) => ({ photo, state, here: copyHere(photo.key) });

/**
 * Asked right before files leave the app: which photos were changed after their file was drawn, and which
 * couldn't be looked up on the server. `within`: a share must follow its tap closely, so a slow server counts as one that didn't answer.
 */
export async function changedSince(drawn: DrawnFrom, within = 10_000): Promise<{ changed: string[]; unasked: string[] }> {
  const changed = new Set<string>();
  const unasked = new Set(drawn.keys());
  /** Looks changed elsewhere, but may be a save on its way: it stays behind if the time runs out before that's known. */
  const unsure = new Set<string>();
  // What was changed in this browser, in any tab, is known at once, whatever the server does
  const lookHere = () => {
    for (const [key, { state, here }] of drawn) {
      const now = copyHere(key);
      if (now !== undefined && now !== here && now !== JSON.stringify(state)) changed.add(key);
    }
  };
  lookHere();
  // Every other photo is still asked about: those may be saved without the changed ones
  const queue = [...drawn].filter(([key]) => !changed.has(key));
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [key, { photo, state }] = next;
      const now = await currentEdit(photo, undefined, () => unsure.add(key));
      unsure.delete(key);
      if (now.kind === "both" || now.kind === "retaken" || (now.kind === "edit" && !same(now.state, state))) changed.add(key);
      if (now.kind === "edit" && !now.unasked) unasked.delete(key);
    }
  };
  const all = Promise.all(Array.from({ length: 6 }, worker));
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([all, new Promise<void>((r) => { timer = setTimeout(r, within); })]);
  clearTimeout(timer);
  lookHere(); // Something may have been hidden while the server was asked
  for (const key of unsure) changed.add(key);
  return { changed: [...changed], unasked: [...unasked].filter((key) => !changed.has(key)) };
}

import type { Cover } from "../editor/editState";
import { coversOnPhoto, markShown, readText } from "../studio/textRead";
import type { PictureState } from "./pictureState";

const key = (c: { x: number; y: number; width: number }) => `${c.x.toFixed(6)}|${c.y.toFixed(6)}|${c.width.toFixed(6)}`;

/** Per photo, the covers its layers lost (shown) and got back (hidden again) between two copies of a collage. */
export function coverChanges(before: PictureState | undefined, after: PictureState): Map<string, { shown: Cover[]; hidden: Cover[] }> {
  const out = new Map<string, { shown: Cover[]; hidden: Cover[] }>();
  if (!before) return out;
  const was = new Map(before.layers.map((l) => [l.id, l]));
  for (const l of after.layers) {
    const old = was.get(l.id);
    if (!old || old.photo.imageId !== l.photo.imageId) continue;
    const then = old.edit.covers ?? [], now = l.edit.covers ?? [];
    const nowKeys = new Set(now.map(key)), thenKeys = new Set(then.map(key));
    const shown = then.filter((c) => !nowKeys.has(key(c))), hidden = now.filter((c) => !thenKeys.has(key(c)));
    if (!shown.length && !hidden.length) continue;
    const entry = out.get(l.photo.imageId) ?? { shown: [], hidden: [] };
    entry.shown.push(...shown);
    entry.hidden.push(...hidden);
    out.set(l.photo.imageId, entry);
  }
  return out;
}

/**
 * A cover the seller took off a collage layer, if it was one of the server's finds, is told to the server as shown, or
 * it would cover it again in the collage's file; one put back (Undo) as hidden again. Matched as the server makes
 * them (Backend: the same maths, within 1e-6). The seller's own covers match no find, so nothing is sent for them.
 * A cover gained any other way (from the photo, the server's merge, or a collage opened with it) says nothing: it
 * would undo a Show the seller made in another collage.
 */
/** Per photo, the covers this page told the server were shown: only their return is a "hidden again". */
const toldShown = new Map<string, Set<string>>();

export async function reportCoverChanges(changes: ReturnType<typeof coverChanges>, sizeOf: (imageId: string) => { width: number; height: number } | undefined) {
  await Promise.all([...changes].map(async ([imageId, { shown, hidden: gained }]) => {
    let hidden = gained;
    const size = sizeOf(imageId);
    const told = toldShown.get(imageId) ?? new Set<string>();
    hidden = hidden.filter((c) => told.has(key(c)));
    if (!size || (!shown.length && !hidden.length)) return;
    const text = await readText(imageId).catch(() => undefined);
    if (text?.status !== "done" || !text.cover?.length) return;
    const ids = (covers: Cover[]) => coversOnPhoto(text.cover!, size, { covers }).map((c) => c.id);
    const off = ids(shown), on = ids(hidden);
    const matched = (covers: Cover[]) => covers.filter((c) => ids([c]).length > 0);
    for (const c of matched(shown)) told.add(key(c));
    for (const c of hidden) told.delete(key(c));
    toldShown.set(imageId, told);
    if (off.length) await markShown(imageId, off, true);
    if (on.length) await markShown(imageId, on, false);
  }));
}

import { usePhotos } from "../studio/photos";
import { setPhotosUpToDate, useCollages } from "./collages";
import { freshenEdits } from "./freshen";
import type { CheckAnswer } from "./saveHold";
import { serialsOf } from "./serials";

/** How long opening or saving a collage waits for the server's newest copy, before going on with this one. */
export const CHECK_MS = 10_000;

/**
 * A collage's photos brought up to date: each one's newest edit, and a retaken one's new cutout (`retaken`, image ids),
 * also those a met copy still waits on. Before the collage is replaced, so nothing draws the old one meanwhile.
 * Answers the photos whose edit couldn't be asked for (by key).
 */
export async function photosUpToDate(collageKey: string, retaken: string[] = []): Promise<string[]> {
  const collage = useCollages.getState().collages.find((c) => c.key === collageKey);
  const all = usePhotos.getState().photos;
  const photosOf = (imageIds: string[]) => imageIds.flatMap((id) => { const p = all.find((x) => x.imageId === id); return p ? [{ key: p.key, imageId: id }] : []; });
  const waiting = new Set(collage?.picture ? serialsOf(collage.picture).waiting : []);
  const stillMet = collage?.picture?.layers.filter((l) => collage.merged?.retaken.includes(l.id) && waiting.has(l.id)).map((l) => l.photo.imageId) ?? [];
  const unasked: string[] = [];
  const edited = await freshenEdits(photosOf([...new Set(collage?.picture?.layers.map((l) => l.photo.imageId) ?? [])]), undefined, unasked);
  const keys = new Set([...edited, ...photosOf([...retaken, ...stillMet]).map((p) => p.key)]);
  await Promise.all([...keys].map((k) => usePhotos.getState().retakenElsewhere(k)));
  return unasked;
}
setPhotosUpToDate(photosUpToDate);

/**
 * The newest copy of a collage and its photos, before it opens or saves. "replaced": the server's newer copy is in;
 * "same": nothing newer; "unchecked": the server couldn't be asked, or didn't answer within CHECK_MS (a stalled
 * connection gives no error), or a photo's edit couldn't be: this device's copy stays as it is, and a late answer
 * changes nothing.
 */
export async function upToDate(collageKey: string, ms = CHECK_MS): Promise<CheckAnswer> {
  const was = useCollages.getState().collages.find((c) => c.key === collageKey)?.refreshed;
  const stop = new AbortController();
  let done = false, unasked: string[] = [];
  const before = async (retaken: string[]) => { unasked = await photosUpToDate(collageKey, retaken); done = true; };
  const work = (async () => {
    const { asked } = await useCollages.getState().refresh(collageKey, before, stop.signal);
    if (!asked) return "unchecked" as const;
    if (!done) unasked = await photosUpToDate(collageKey);
    if (unasked.length) return "unchecked" as const;
    return useCollages.getState().collages.find((c) => c.key === collageKey)?.refreshed !== was ? "replaced" as const : "same" as const;
  })().catch(() => "unchecked" as const);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"unchecked">((resolve) => { timer = setTimeout(() => { stop.abort(); resolve("unchecked"); }, ms); });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

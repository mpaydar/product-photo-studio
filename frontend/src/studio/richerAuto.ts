import { useEffect } from "react";
import { edit, type EditState } from "../editor/editState";
import type { Picture } from "../editor/render";
import { liftedBlacks } from "../editor/richerDarks";
import { photoUrl } from "./server";
import type { StudioPhoto } from "./photos";
import { loadPicture } from "./pictures";

/**
 * "Richer darks" goes on by itself when the cutout's item has lifted blacks (rule B), once per photo:
 * - "apply": the check fired; the photo gets it when it is next drawn (the editor, Save all).
 * - "applied": it was put on; if the seller takes it off, it isn't put back.
 * - "checked": the check didn't fire.
 */
type Mark = "apply" | "applied" | "checked";
const markKey = (key: string) => `studio.richer.${key}`;
const COUNTS = "studio.richer.counts";

export function richerMark(key: string): Mark | undefined {
  try {
    const mark = localStorage.getItem(markKey(key));
    return mark === "apply" || mark === "applied" || mark === "checked" ? mark : undefined;
  } catch {
    return "checked";
  }
}

export function setRicherMark(key: string, mark: Mark) {
  try {
    localStorage.setItem(markKey(key), mark);
  } catch {
    // Storage off: it is checked again next time, and still put on at most once per editor visit
  }
}

export function forgetRicher(key: string) {
  try {
    localStorage.removeItem(markKey(key));
  } catch {
    // Nothing was stored
  }
}

/** Applied and undone counts, kept in this browser: past 50% undone, it becomes a suggestion instead. */
export function countRicher(what: "applied" | "undone") {
  try {
    const counts = { applied: 0, undone: 0, ...JSON.parse(localStorage.getItem(COUNTS) ?? "{}") };
    counts[what]++;
    localStorage.setItem(COUNTS, JSON.stringify(counts));
  } catch {
    // Not counted
  }
}

/** Rule B on the cutout, measured at no more than 512 px a side. */
export function firesOn(picture: Picture): boolean {
  const scale = Math.min(1, 512 / Math.max(picture.width, picture.height));
  const width = Math.max(1, Math.round(picture.width * scale));
  const height = Math.max(1, Math.round(picture.height * scale));
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return false;
  ctx.drawImage(picture.image, 0, 0, width, height);
  return liftedBlacks(ctx.getImageData(0, 0, width, height).data);
}

/** Light untouched, a cutout, and not on yet: the only time it is put on by itself. */
export const lightUntouched = (state: EditState) =>
  state.source.removeBackground && state.adjust.brightness === 0 && state.adjust.contrast === 0 && !state.adjust.richerDarks;

export const withRicherDarks = (state: EditState, on: boolean): EditState =>
  edit(state, { adjust: { brightness: state.adjust.brightness, contrast: state.adjust.contrast, ...(on && { richerDarks: true as const }) } });

/** For a photo drawn without the editor (Save all): on, when the check fired and Light is untouched. */
export function withAutoRicher(key: string, state: EditState): EditState {
  if (richerMark(key) !== "apply" || !lightUntouched(state)) return state;
  return withRicherDarks(state, true);
}

/** The card's small tag: never a silent change. */
export const richerTagged = (key: string, state?: EditState) =>
  state ? state.adjust.richerDarks === true && richerMark(key) === "applied" : richerMark(key) === "apply";

async function check(photo: StudioPhoto) {
  if (!photo.imageId || !photo.cutoutRevision) return;
  try {
    const picture = await loadPicture(photoUrl(photo.imageId, { revision: photo.cutoutRevision, preview: true }), 512);
    if (richerMark(photo.key)) return;
    setRicherMark(photo.key, firesOn(picture) ? "apply" : "checked");
  } catch {
    // Checked again next time
  }
}

let running: Promise<void> = Promise.resolve();

/** Home: checks each ready photo once, one at a time, as its cutout arrives (batches included). */
export function useRicherCheck(photos: StudioPhoto[], onChecked: () => void) {
  const waiting = photos.filter((p) => p.status === "ready" && p.cutoutRevision && !p.stopped && !richerMark(p.key));
  const keys = waiting.map((p) => p.key).join(",");
  useEffect(() => {
    if (!waiting.length) return;
    let current = true;
    running = running.then(async () => {
      for (const photo of waiting) {
        if (!current) return;
        if (!richerMark(photo.key)) await check(photo);
      }
      if (current) onChecked();
    });
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys]);
}

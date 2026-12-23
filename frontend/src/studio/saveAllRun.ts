import { readEditState, type EditState } from "../editor/editState";
import type { FileFormat } from "../editor/render";
import { makeZip, type ZipEntry } from "../lib/zip";
import type { Listing } from "../listing/listing";
import { getListing } from "../listing/listings";
import { useListings } from "../listing/listings";
import { listingText } from "../listing/listingText";
import { loadLocalEdit, startState } from "./edits";
import { withCutout } from "../editor/editState";
import type { StudioPhoto } from "./photos";
import { itemStem, saveAllNames, slug, zipName } from "./saveAll";
import { makeFile } from "./SaveSheet";
import { SIZES, sizeOf, withSize } from "./saving";
import { edit } from "../editor/editState";

/** Where Save all is for: each photo is made at that marketplace's size, and named for it. */
export type SaveAllTarget = "ebay" | "facebook";
import { getEdit } from "./server";

export interface SaveAllResult {
  /** In the order chosen, named for the ZIP or the share sheet. */
  files: File[];
  /** Listing texts, one per item, when asked for. */
  texts: ZipEntry[];
  /** Photos left out because they are still being uploaded or processed. */
  leftOut: number;
}

/** Still being uploaded or processed, so there is nothing to save yet. */
export const stillProcessing = (photo: StudioPhoto) => !photo.imageId || ["uploading", "waiting", "removing"].includes(photo.status);

/**
 * The photo as it would be saved: this browser's edit, else the server's, else what the editor would show on
 * first opening it (the start look, with its cutout when there is one).
 */
async function editOf(photo: StudioPhoto): Promise<EditState> {
  const local = loadLocalEdit(photo.key);
  if (local) return local;
  const saved = photo.imageId ? await getEdit(photo.imageId).catch(() => undefined) : undefined;
  if (saved && saved.revision > 0) return readEditState(saved.state);
  const start = startState();
  return photo.cutoutRevision && !photo.stopped ? withCutout(start, photo.cutoutRevision) : start;
}

/** True when the seller started a listing draft for the photo here. */
export function hasDraft(photo: StudioPhoto): boolean {
  const l = useListings.getState().entries[photo.key]?.listing;
  return Boolean(l?.category || l?.brand || l?.model);
}

async function listingOf(photo: StudioPhoto): Promise<Listing | undefined> {
  const kept = useListings.getState().entries[photo.key]?.listing;
  if (kept?.category || kept?.brand || kept?.model) return kept;
  return photo.imageId ? getListing(photo.imageId).catch(() => kept) : kept;
}

/**
 * Draws each chosen photo with the same exporter as Save, one at a time. Photos still processing, or never
 * given a look, are left out and counted.
 */
export async function prepareSaveAll(photos: StudioPhoto[], { target, withText, onProgress, signal }: {
  target: SaveAllTarget;
  withText: boolean;
  onProgress: (done: number, total: number) => void;
  signal: AbortSignal;
}): Promise<SaveAllResult> {
  const made: { file: File; item: string; stem: string; look: string; format: FileFormat; listing?: Listing }[] = [];
  let leftOut = 0;
  onProgress(0, photos.length);
  for (const [i, photo] of photos.entries()) {
    if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
    if (stillProcessing(photo)) {
      leftOut++;
    } else {
      const saved = await editOf(photo);
      const size = SIZES.find((s) => s.slug === target)!;
      const state = sizeOf(saved)?.slug === target ? saved : edit(saved, withSize(saved, size.output));
      const format: FileFormat = state.background.kind === "transparent" && state.source.removeBackground ? "png" : "jpg";
      const full = photo.width && photo.height ? { width: photo.width, height: photo.height } : undefined;
      const [finished, listing] = await Promise.all([makeFile(state, photo.imageId!, photo.name, format, full), listingOf(photo)]);
      URL.revokeObjectURL(finished.url);
      // By the item when there is a draft, else by the photo's own name, as Save does
      const item = itemStem(listing);
      made.push({ file: finished.file, item, stem: item || slug(photo.name.replace(/\.[^.]+$/, "")), look: target, format, listing });
    }
    onProgress(i + 1, photos.length);
  }
  const names = saveAllNames(made);
  // Numbered in the grid's order, so every file browser and upload keeps the seller's main photo first
  const files = made.map((m, i) => new File([m.file], `${String(i + 1).padStart(2, "0")}-${names[i]}`, { type: m.file.type }));
  const texts: ZipEntry[] = [];
  if (withText) {
    const done = new Set<string>();
    for (const m of made) {
      if (!m.listing || !m.item || done.has(m.item)) continue;
      done.add(m.item);
      texts.push({ name: `${m.item}.txt`, data: listingText(m.listing, target) });
    }
  }
  return { files, texts, leftOut };
}

export async function zipOf(result: SaveAllResult): Promise<File> {
  const entries: ZipEntry[] = await Promise.all(result.files.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) })));
  return new File([makeZip([...entries, ...result.texts])], zipName(), { type: "application/zip" });
}

/** Phones share the photos themselves; elsewhere, or when files can't be shared, one ZIP is downloaded. */
export const sharesFiles = (files: File[]) =>
  window.matchMedia("(pointer: coarse)").matches && files.length > 0 && Boolean(navigator.canShare?.({ files }));

export function download(file: File) {
  const url = URL.createObjectURL(file);
  const a = Object.assign(document.createElement("a"), { href: url, download: file.name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

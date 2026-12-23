import { readEditState, type EditState } from "../editor/editState";
import { withAutoRicher } from "./richerAuto";
import type { FileFormat } from "../editor/render";
import { makeZip, type ZipEntry } from "../lib/zip";
import type { Listing } from "../listing/listing";
import { getListing } from "../listing/listings";
import { useListings } from "../listing/listings";
import { listingText } from "../listing/listingText";
import { loadLocalEdit, startState } from "./edits";
import { withCutout } from "../editor/editState";
import type { StudioPhoto } from "./photos";
import { isDraft, itemStem, PER_LISTING, slug, zipName } from "./saveAll";
export { extraNote, PER_LISTING } from "./saveAll";
import { makeFile } from "./SaveSheet";
import { SIZES, sizeOf, withSize } from "./saving";
import { edit } from "../editor/editState";

/** Where Save all is for: each photo is made at that marketplace's size, and named for it. */
export type SaveAllTarget = "ebay" | "facebook";
import { getEdit } from "./server";
import { COVER_WAIT_MS, coverDeps, withSerialCovers, type CoverDeps } from "./saveAllCovers";

/** One item's photos, in grid order, and its listing text. */
export interface SavedItem {
  /** "01-dell-latitude-7490": numbered in the grid's order. */
  folder: string;
  /** As the seller reads it: "Dell Latitude 7490". */
  label: string;
  /** "01-dell-latitude-7490-ebay.jpg", main photo first. */
  files: File[];
  /** Past what the marketplace takes per listing (Facebook 7, eBay 24): in the item's "extra" folder. */
  extra: File[];
  text?: string;
}



export interface SaveAllResult {
  items: SavedItem[];
  /** Every item's listing photos in grid order, for the share sheet; `extra` holds the rest. */
  files: File[];
  extra: File[];
  /** Photos left out because they are still being uploaded or processed. */
  leftOut: number;
  /** Left out because their serial-number check was still running: never saved silently uncovered (photo keys). */
  checking: string[];
  /** Saved, but their serial-number check failed or can't run here: the seller looks before posting (photo keys). */
  unchecked: string[];
  /** Photos saved with serial-number covers Save all added. */
  covered: number;
}

/** Still being uploaded or processed, so there is nothing to save yet. */
export const stillProcessing = (photo: StudioPhoto) => !photo.imageId || ["uploading", "waiting", "removing"].includes(photo.status);

/**
 * The photo as it would be saved: this browser's edit, else the server's, else what the editor would show on
 * first opening it (the start look, with its cutout when there is one).
 */
/** The photo's edit, with Richer darks when its check fired and it was never opened since. */
async function editOf(photo: StudioPhoto): Promise<EditState> {
  return withAutoRicher(photo.key, await storedEdit(photo));
}

async function storedEdit(photo: StudioPhoto): Promise<EditState> {
  const local = loadLocalEdit(photo.key);
  if (local) return local;
  const saved = photo.imageId ? await getEdit(photo.imageId).catch(() => undefined) : undefined;
  if (saved && saved.revision > 0) return readEditState(saved.state);
  const start = startState();
  return photo.cutoutRevision && !photo.stopped ? withCutout(start, photo.cutoutRevision) : start;
}

/** True when the seller started a listing draft for the photo here. */
export function hasDraft(photo: StudioPhoto): boolean {
  return isDraft(localDraft(photo));
}
export const localDraft = (photo: StudioPhoto) => useListings.getState().entries[photo.key]?.listing;

async function listingOf(photo: StudioPhoto): Promise<Listing | undefined> {
  const kept = useListings.getState().entries[photo.key]?.listing;
  if (kept?.category || kept?.brand || kept?.model) return kept;
  return photo.imageId ? getListing(photo.imageId).catch(() => kept) : kept;
}

/**
 * Draws each chosen photo with the same exporter as Save, one at a time. Photos still processing, or never
 * given a look, are left out and counted.
 */
export async function prepareSaveAll(photos: StudioPhoto[], { target, withText, onProgress, signal, covers = coverDeps }: {
  target: SaveAllTarget;
  withText: boolean;
  onProgress: (done: number, total: number) => void;
  signal: AbortSignal;
  covers?: CoverDeps;
}): Promise<SaveAllResult> {
  const made: MadeFile[] = [];
  let leftOut = 0;
  const checking: string[] = [];
  const unchecked: string[] = [];
  let covered = 0;
  // Serial numbers are covered as the editor would on opening the photo; reads still running get one wait in all
  const until = covers.now() + COVER_WAIT_MS;
  onProgress(0, photos.length);
  for (const [i, photo] of photos.entries()) {
    if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
    if (stillProcessing(photo)) {
      leftOut++;
    } else {
      const check = await withSerialCovers(photo, await editOf(photo), until, covers);
      if (check.kind === "reading") {
        checking.push(photo.key);
        onProgress(i + 1, photos.length);
        continue;
      }
      if (check.kind === "unchecked") unchecked.push(photo.key);
      if (check.kind === "covered") covered++;
      const saved = check.state;
      const size = SIZES.find((s) => s.slug === target)!;
      const state = sizeOf(saved)?.slug === target ? saved : edit(saved, withSize(saved, size.output));
      const format: FileFormat = state.background.kind === "transparent" && state.source.removeBackground ? "png" : "jpg";
      const full = photo.width && photo.height ? { width: photo.width, height: photo.height } : undefined;
      const [finished, listing] = await Promise.all([makeFile(state, photo.imageId!, photo.name, format, full), listingOf(photo)]);
      URL.revokeObjectURL(finished.url);
      // By the item when there is a draft, else by the photo's own name, as Save does
      const item = itemStem(listing);
      const base = photo.name.replace(/\.[^.]+$/, "");
      const label = listing?.brand && listing.model ? `${listing.brand} ${listing.model}` : item ? item.replace(/-/g, " ") : base;
      // Photos share a folder only by their listing draft; same-named photos ("image.jpg") stay apart
      made.push({ file: finished.file, group: item ? `item:${item}` : `photo:${photo.key}`, item, stem: item || slug(base) || "photo", label, look: target, format, listing });
    }
    onProgress(i + 1, photos.length);
  }
  return { ...groupItems(made, target, withText), leftOut, checking, unchecked, covered };
}

/** One photo made for Save all, before it's put in its item's folder. */
export interface MadeFile { file: File; group: string; item: string; stem: string; label: string; look: string; format: FileFormat; listing?: Listing }

/**
 * One folder per item, in the grid's order; photos numbered inside it, main photo first. The marketplace's photos per
 * listing (Facebook 7, eBay 24) are the item's files; the rest are its extra, never dropped.
 */
export function groupItems(made: MadeFile[], target: SaveAllTarget, withText: boolean): Omit<SaveAllResult, "leftOut" | "checking" | "unchecked" | "covered"> {
  const groups = [...new Set(made.map((m) => m.group))];
  const used = new Map<string, number>();
  const items: SavedItem[] = groups.map((group, i) => {
    const mine = made.filter((m) => m.group === group);
    // Two photos named alike get "-2" on the second one's folder and files
    const n = (used.get(mine[0].stem) ?? 0) + 1;
    used.set(mine[0].stem, n);
    const stem = n === 1 ? mine[0].stem : `${mine[0].stem}-${n}`;
    const two = (n: number) => String(n).padStart(2, "0");
    const all = mine.map((m, j) => new File([m.file], `${two(j + 1)}-${stem}-${slug(m.look)}.${m.format}`, { type: m.file.type }));
    const files = all.slice(0, PER_LISTING[target]);
    const extra = all.slice(PER_LISTING[target]);
    const listing = mine.find((m) => m.listing && m.item)?.listing;
    return { folder: `${two(i + 1)}-${stem}`, label: mine[0].label, files, extra, text: withText && listing ? listingText(listing, target) : undefined };
  });
  return { items, files: items.flatMap((item) => item.files), extra: items.flatMap((item) => item.extra) };
}

/** One item flat at the root, named after it; several items one folder each. */
export async function zipOf(result: SaveAllResult): Promise<File> {
  const flat = result.items.length === 1;
  const entries: ZipEntry[] = [];
  for (const item of result.items) {
    const dir = flat ? "" : `${item.folder}/`;
    for (const f of item.files) entries.push({ name: dir + f.name, data: new Uint8Array(await f.arrayBuffer()) });
    for (const f of item.extra) entries.push({ name: `${dir}extra/${f.name}`, data: new Uint8Array(await f.arrayBuffer()) });
    if (item.text) entries.push({ name: `${dir}listing.txt`, data: item.text });
  }
  const name = flat ? `${result.items[0].folder.replace(/^\d+-/, "")}.zip` : zipName();
  return new File([makeZip(entries)], name, { type: "application/zip" });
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

/** One photo as it would be saved for Facebook (square), for pages that show the finished picture. Revoke nothing: the file is the caller's. */
export async function finishedPhoto(photo: StudioPhoto): Promise<File> {
  const saved = await editOf(photo);
  const size = SIZES.find((s) => s.slug === "facebook")!;
  const state = sizeOf(saved)?.slug === "facebook" ? saved : edit(saved, withSize(saved, size.output));
  const format: FileFormat = state.background.kind === "transparent" && state.source.removeBackground ? "png" : "jpg";
  const full = photo.width && photo.height ? { width: photo.width, height: photo.height } : undefined;
  const finished = await makeFile(state, photo.imageId!, photo.name, format, full);
  URL.revokeObjectURL(finished.url);
  return finished.file;
}

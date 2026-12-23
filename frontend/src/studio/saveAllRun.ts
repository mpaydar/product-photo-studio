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
  /** Where each photo still being checked belongs, kept from this Save all, so Save it / Save them fills the gaps. */
  late: LatePlan;
}

/** A photo's place in a Save all: its item folder (as planned, before any rename on disk), file name, extra/ or not. */
export interface Place { folder: string; label: string; name: string; extra: boolean }
export type LatePlan = Map<string, Place>;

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
export async function prepareSaveAll(photos: StudioPhoto[], { target, withText, onProgress, signal, covers = coverDeps, late, parts }: {
  target: SaveAllTarget;
  withText: boolean;
  onProgress: (done: number, total: number) => void;
  signal: AbortSignal;
  covers?: CoverDeps;
  /** Save it / Save them: these photos go where the first Save all placed them, not numbered afresh. */
  late?: LatePlan;
  /**
   * A big Save all in parts of `size` photos: each part is handed over as soon as it's made, while the next one
   * is made, so the first photos are saved within a minute and a part saved stays saved. The next part is handed
   * over only once `onPart` for the one before has finished. Not for Save it / Save them.
   */
  parts?: { size: number; onPart: (part: SaveAllPart) => Promise<void> };
}): Promise<SaveAllResult> {
  const made: MadeFile[] = [];
  const total = parts && !late ? partsOf(photos, parts.size) : 0;
  const inParts = total > 1;
  const folders = new ItemFolders(target, withText);
  let partItems: SavedItem[] = [];
  const allItems: SavedItem[] = [];
  let inPart = 0;
  let index = 0;
  let delivered: Promise<void> = Promise.resolve();
  const place = (m: MadeFile) => (inParts ? folders.add(m, partItems) : made.push(m));
  const handOver = async () => {
    index++;
    const part: SaveAllPart = { index, total, ...folders.order(partItems) };
    for (const item of partItems) {
      const kept = allItems.find((i) => i.folder === item.folder);
      if (kept) {
        kept.files.push(...item.files);
        kept.extra.push(...item.extra);
      } else allItems.push({ ...item, files: [...item.files], extra: [...item.extra] });
    }
    partItems = [];
    inPart = 0;
    // One part waits for the seller at a time; the next is made meanwhile
    await delivered;
    if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
    delivered = parts!.onPart(part);
    delivered.catch(() => undefined);
  };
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
        // Not saved, but its place is kept: the photos after it keep their numbers, and it fills the gap later
        if (!late) {
          const listing = await listingOf(photo);
          place({ key: photo.key, ...placeOf(photo, listing, target), format: "jpg", listing });
        }
        onProgress(i + 1, photos.length);
        if (inParts && ++inPart === parts!.size) await handOver();
        continue;
      }
      if (check.kind === "unchecked") unchecked.push(photo.key);
      if (check.kind === "covered") covered++;
      const saved = check.state;
      const size = SIZES.find((s) => s.slug === target)!;
      const state = sizeOf(saved)?.slug === target ? saved : edit(saved, withSize(saved, size.output));
      const format: FileFormat = state.background.kind === "transparent" && state.source.removeBackground ? "png" : "jpg";
      const full = photo.width && photo.height ? { width: photo.width, height: photo.height } : undefined;
      const [finished, listing] = await Promise.all([makeFile(state, photo.imageId!, photo.name, format, full, { measure: false }), listingOf(photo)]);
      if (finished.url) URL.revokeObjectURL(finished.url);
      place({ key: photo.key, file: finished.file, ...placeOf(photo, listing, target), format, listing });
      if (inParts && ++inPart === parts!.size) {
        onProgress(i + 1, photos.length);
        await handOver();
      }
    }
    onProgress(i + 1, photos.length);
    // Taps and scrolling get their turn between photos
    await nextTask();
  }
  if (inParts) {
    if (inPart > 0 || partItems.length > 0) await handOver();
    await delivered;
    return { ...folders.order(allItems), leftOut, checking, unchecked, covered, late: folders.late };
  }
  if (late) return { ...placeLate(made, late), leftOut, checking, unchecked, covered, late: new Map([...late].filter(([k]) => checking.includes(k))) };
  return { ...groupItems(made, target, withText), leftOut, checking, unchecked, covered };
}

/** By the item when there is a draft, else by the photo's own name, as Save does. */
function placeOf(photo: StudioPhoto, listing: Listing | undefined, target: SaveAllTarget) {
  const item = itemStem(listing);
  const base = photo.name.replace(/\.[^.]+$/, "");
  const label = listing?.brand && listing.model ? `${listing.brand} ${listing.model}` : item ? item.replace(/-/g, " ") : base;
  // Photos share a folder only by their listing draft; same-named photos ("image.jpg") stay apart
  return { group: item ? `item:${item}` : `photo:${photo.key}`, item, stem: item || slug(base) || "photo", label, look: target };
}

/** Save it / Save them: each photo named and placed as the first Save all planned, into its item's folder. */
export function placeLate(made: MadeFile[], late: LatePlan): Pick<SaveAllResult, "items" | "files" | "extra"> {
  const items: SavedItem[] = [];
  for (const m of made) {
    const place = m.key ? late.get(m.key) : undefined;
    if (!place || !m.file) continue;
    let item = items.find((i) => i.folder === place.folder);
    if (!item) items.push((item = { folder: place.folder, label: place.label, files: [], extra: [] }));
    (place.extra ? item.extra : item.files).push(new File([m.file], place.name, { type: m.file.type }));
  }
  return { items, files: items.flatMap((item) => item.files), extra: items.flatMap((item) => item.extra) };
}

/** One part of a big Save all: its photos in their item folders (an item can go on into the next part). */
export interface SaveAllPart extends Pick<SaveAllResult, "items" | "files" | "extra"> {
  /** From 1. */
  index: number;
  total: number;
}

/** How many parts of `size` the photos make: the ones still processing aren't saved, so they don't count. */
export const partsOf = (photos: StudioPhoto[], size: number) => Math.ceil(photos.filter((p) => !stillProcessing(p)).length / size);

/** "photo-studio-2026-12-22-part-2-of-6.zip" */
export const partZipName = (part: Pick<SaveAllPart, "index" | "total">, now = new Date()) =>
  zipName(now).replace(/\.zip$/, `-part-${part.index}-of-${part.total}.zip`);

/**
 * The next task, so the page answers taps between photos. A message, not a timer: timers slow to once a second
 * when the tab is in the background, and the parts would slow with them.
 */
export function nextTask(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (scheduler?.yield) return scheduler.yield();
  if (typeof MessageChannel === "undefined") return Promise.resolve();
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}

/** One photo made for Save all, before it's put in its item's folder. */
export interface MadeFile { key?: string; /** None while its serial check runs: its place is kept. */ file?: File; group: string; item: string; stem: string; label: string; look: string; format: FileFormat; listing?: Listing }

const two = (n: number) => String(n).padStart(2, "0");

/**
 * Puts made photos in their item folders one at a time, so Save all can hand over a part while it makes the rest.
 * Folders are numbered in the grid's order, photos numbered inside them, main photo first; two items named alike
 * get "-2". The marketplace's photos per listing (Facebook 7, eBay 24) are the item's files; the rest are its
 * extra, never dropped. Photos still being checked keep their numbers, and their places wait in `late`.
 */
export class ItemFolders {
  private groups = new Map<string, { index: number; folder: string; label: string; stem: string; count: number; text?: string; given: boolean }>();
  private used = new Map<string, number>();
  readonly late: LatePlan = new Map();
  private target: SaveAllTarget;
  private withText: boolean;
  constructor(target: SaveAllTarget, withText: boolean) {
    this.target = target;
    this.withText = withText;
  }

  /** Places one photo; with a file, it goes into its item in `items` (made there the first time). */
  add(m: MadeFile, items: SavedItem[]) {
    let g = this.groups.get(m.group);
    if (!g) {
      const n = (this.used.get(m.stem) ?? 0) + 1;
      this.used.set(m.stem, n);
      const stem = n === 1 ? m.stem : `${m.stem}-${n}`;
      const index = this.groups.size + 1;
      const text = this.withText && m.listing && m.item ? listingText(m.listing, this.target) : undefined;
      g = { index, folder: `${two(index)}-${stem}`, label: m.label, stem, count: 0, text, given: false };
      this.groups.set(m.group, g);
    }
    const j = g.count++;
    const name = `${two(j + 1)}-${g.stem}-${slug(m.look)}.${m.format}`;
    const isExtra = j >= PER_LISTING[this.target];
    if (!m.file) return void (m.key && this.late.set(m.key, { folder: g.folder, label: g.label, name, extra: isExtra }));
    let item = items.find((i) => i.folder === g.folder);
    if (!item) {
      // The listing text goes with the item's first file, in whichever part that is
      items.push((item = { folder: g.folder, label: g.label, files: [], extra: [], text: g.given ? undefined : g.text }));
      g.given = true;
    }
    (isExtra ? item.extra : item.files).push(new File([m.file], name, { type: m.file.type }));
  }

  /** The items in their folders' order, and every file in it. */
  order(items: SavedItem[]): Pick<SaveAllResult, "items" | "files" | "extra"> {
    const at = (folder: string) => Number(folder.slice(0, folder.indexOf("-")));
    const sorted = [...items].sort((a, b) => at(a.folder) - at(b.folder));
    return { items: sorted, files: sorted.flatMap((item) => item.files), extra: sorted.flatMap((item) => item.extra) };
  }
}

/** All the photos at once: one folder per item, in the grid's order (see ItemFolders). */
export function groupItems(made: MadeFile[], target: SaveAllTarget, withText: boolean): Omit<SaveAllResult, "leftOut" | "checking" | "unchecked" | "covered"> {
  const folders = new ItemFolders(target, withText);
  const items: SavedItem[] = [];
  for (const m of made) folders.add(m, items);
  return { ...folders.order(items), late: folders.late };
}

/** One item flat at the root, named after it; several items one folder each. */
export async function zipOf(result: Pick<SaveAllResult, "items">, named?: string, { folders = false } = {}): Promise<File> {
  // A part keeps its folders, so the parts unzip into one set of item folders
  const flat = result.items.length === 1 && !folders;
  const entries: ZipEntry[] = [];
  for (const item of result.items) {
    const dir = flat ? "" : `${item.folder}/`;
    for (const f of item.files) entries.push({ name: dir + f.name, data: new Uint8Array(await f.arrayBuffer()) });
    for (const f of item.extra) entries.push({ name: `${dir}extra/${f.name}`, data: new Uint8Array(await f.arrayBuffer()) });
    if (item.text) entries.push({ name: `${dir}listing.txt`, data: item.text });
  }
  const name = named ?? (flat ? `${result.items[0].folder.replace(/^\d+-/, "")}.zip` : zipName());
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

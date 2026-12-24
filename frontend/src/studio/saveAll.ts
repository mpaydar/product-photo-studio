import type { Listing } from "../listing/listing";
import { categoryName } from "../listing/listing";

/** Lower case, letters and digits joined by "-": "Dell Latitude 7490" → "dell-latitude-7490". */
export function slug(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
}

/** The item a photo shows, from its listing draft: brand and model, else brand and item. "" for an untitled item. */
export function itemStem(listing: Pick<Listing, "brand" | "model" | "category" | "category_other"> | undefined): string {
  const item = listing?.category === "other" ? listing.category_other?.trim() : listing?.category ? categoryName(listing.category) : undefined;
  const words = listing?.brand && listing.model ? [listing.brand, listing.model] : [listing?.brand, listing?.model, item];
  return slug(words.filter(Boolean).join(" "));
}

/**
 * File names for Save all, in the order chosen: the item and its look, "nintendo-switch-oled-ebay.jpg";
 * a repeat gets "-2", "-3"; an untitled item is "photo-1.jpg", "photo-2.jpg".
 */
export function saveAllNames(files: { stem: string; look: string; format: string }[]): string[] {
  const taken = new Set<string>();
  let untitled = 0;
  return files.map(({ stem, look, format }) => {
    let base = stem ? [stem, slug(look)].filter(Boolean).join("-") : `photo-${++untitled}`;
    while (!stem && taken.has(`${base}.${format}`)) base = `photo-${++untitled}`;
    let name = `${base}.${format}`;
    for (let n = 2; taken.has(name); n++) name = `${base}-${n}.${format}`;
    taken.add(name);
    return name;
  });
}

/** The ZIP's name, by the local date: photo-studio-2026-12-22.zip. */
export function zipName(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `photo-studio-${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}.zip`;
}

/** The note after saving when some photos were left out. */
export function leftOutNote(count: number, zip: boolean): string | undefined {
  if (count === 0) return undefined;
  const where = zip ? "in the ZIP" : "saved";
  return count === 1 ? `1 photo is still processing, so it isn't ${where}.` : `${count} photos are still processing, so they aren't ${where}.`;
}

/**
 * Left out: this browser has no copy of their edits and the server couldn't be asked, so a hidden part might have shown.
 * Up to 3 names. `again`: Try again didn't help. Try again follows.
 */
export function unreadLine(names: string[], again = false): string {
  return `${again ? "Still can't reach the server. " : ""}Not saved: ${upToThree(names)}. ${names.length === 1 ? "It has" : "They have"} no copy on this device and we can't reach the server.`;
}
/** A photo's name as the seller knows it: its own, without ".jpg", else its number. */
export const shortName = (photo: { name: string }, index: number) => photo.name.replace(/\.[^.]+$/, "").trim() || `Photo ${index + 1}`;
/** Left out: changed after its file was made, so the file could show what was hidden since. Save it again follows. */
export const changedLine = (names: string[]) =>
  `Not saved: ${upToThree(names)}. ${names.length === 1 ? "You changed it while it was being saved." : "You changed them while they were being saved."}`;
/** Left out. No way to open it from here: today the editor would take one of its two edits and drop the other. */
export const bothLine = (names: string[]) => `Not saved: ${upToThree(names)}. ${bothWhy(names.length)}`;
export const bothWhy = (count: number) => (count === 1
  ? "It was changed on another device at the same time, so we don't know which version to save."
  : "They were changed on another device at the same time, so we don't know which versions to save.");
/** "Front, Back, Left and 2 more" */
export const upToThree = (names: string[]) => names.slice(0, 3).join(", ") + (names.length > 3 ? ` and ${names.length - 3} more` : "");
/** Saved, but the server couldn't be asked for newer edits. The count only when it isn't every photo saved. */
export function unaskedLine(count: number, saved: number): string | undefined {
  if (count === 0) return undefined;
  return `Saved from this device's copy. We couldn't check for changes made on another device.${count < saved ? ` (${count} photo${count === 1 ? "" : "s"})` : ""}`;
}

/** Photos per listing: eBay takes 24; Facebook takes 10, kept to 7 for the seller's comfort (the user's call). */
export const PER_LISTING: Record<"ebay" | "facebook", number> = { ebay: 24, facebook: 7 };

/** "Facebook: first 7 photos. The rest are in 'extra'." when any item has more. */
export function extraNote(result: { items: { extra: unknown[] }[] }, target: "ebay" | "facebook"): string | undefined {
  if (!result.items.some((item) => item.extra.length)) return undefined;
  return `${target === "facebook" ? "Facebook" : "eBay"}: first ${PER_LISTING[target]} photos. The rest are in ‘extra’.`;
}

/** A draft worth a listing.txt: the seller said what the item is. */
export const isDraft = (l: Pick<Listing, "category" | "brand" | "model"> | undefined) => Boolean(l?.category || l?.brand || l?.model);

/**
 * Which chosen photos have a listing draft: the one kept here, else the server's (after a reload, or a draft made on
 * another device), as Save all itself reads them. Each photo is asked once.
 */
export async function findDrafts<P extends { key: string; imageId?: string }>(
  photos: P[],
  local: (photo: P) => Listing | undefined,
  fetchDraft: (imageId: string) => Promise<Listing | undefined>,
): Promise<Set<string>> {
  const found = new Set<string>();
  await Promise.all(photos.map(async (photo) => {
    if (isDraft(local(photo))) return found.add(photo.key);
    if (!photo.imageId) return;
    const served = await fetchDraft(photo.imageId).catch(() => undefined);
    if (isDraft(served)) found.add(photo.key);
  }));
  return found;
}

/**
 * The phone shares only the listing's photos; it says, per item, what stayed in the app:
 * "Facebook takes 7 photos per item. 1 more of Dell Latitude E6430 stays in the app."
 */
export function phoneExtraNote(result: { items: { label: string; extra: unknown[] }[] }, target: "ebay" | "facebook"): string | undefined {
  const left = result.items.filter((item) => item.extra.length);
  if (!left.length) return undefined;
  const lines = left.map((item) => `${item.extra.length} more of ${item.label} ${item.extra.length === 1 ? "stays" : "stay"} in the app.`);
  return [`${target === "facebook" ? "Facebook" : "eBay"} takes ${PER_LISTING[target]} photos per item.`, ...lines].join("\n");
}

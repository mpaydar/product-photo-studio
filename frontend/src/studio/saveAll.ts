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

/** Photos per listing: eBay takes 24; Facebook takes 10, kept to 7 for the seller's comfort (the user's call). */
export const PER_LISTING: Record<"ebay" | "facebook", number> = { ebay: 24, facebook: 7 };

/** "Facebook: first 7 photos. The rest are in 'extra'." when any item has more. */
export function extraNote(result: { items: { extra: unknown[] }[] }, target: "ebay" | "facebook"): string | undefined {
  if (!result.items.some((item) => item.extra.length)) return undefined;
  return `${target === "facebook" ? "Facebook" : "eBay"}: first ${PER_LISTING[target]} photos. The rest are in ‘extra’.`;
}

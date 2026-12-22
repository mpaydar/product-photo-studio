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

/** The item a photo shows, from its listing draft: brand and model, else brand and item, else the photo's own name. */
export function itemStem(listing: Pick<Listing, "brand" | "model" | "category" | "category_other"> | undefined, photoName: string): string {
  const item = listing?.category === "other" ? listing.category_other?.trim() : listing?.category ? categoryName(listing.category) : undefined;
  const words = listing?.brand && listing.model ? [listing.brand, listing.model] : [listing?.brand, listing?.model, item];
  return slug(words.filter(Boolean).join(" ")) || slug(photoName.replace(/\.[^.]+$/, "")) || "photo";
}

/** File names for the ZIP, numbered per item in the order chosen: dell-latitude-7490_1.jpg, dell-latitude-7490_2.jpg. */
export function zipNames(stems: string[], format: string): string[] {
  const counts = new Map<string, number>();
  return stems.map((stem) => {
    const n = (counts.get(stem) ?? 0) + 1;
    counts.set(stem, n);
    return `${stem}_${n}.${format}`;
  });
}

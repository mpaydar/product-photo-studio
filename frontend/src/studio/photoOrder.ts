/** The photo before or after this one, in the order the start screen shows them. No wrapping round. */
export function neighbour<T extends { key: string }>(photos: T[], key: string, step: -1 | 1): T | undefined {
  const at = photos.findIndex((p) => p.key === key);
  return at < 0 ? undefined : photos[at + step];
}

/** "3 of 12", or nothing when there is only one photo. */
export function placeLine(photos: { key: string }[], key: string): string | undefined {
  const at = photos.findIndex((p) => p.key === key);
  return at < 0 || photos.length < 2 ? undefined : `${at + 1} of ${photos.length}`;
}

/** What a photo shows, in words: "Dell Latitude 7490", "Laptop", or the photo's own name. */
export function itemName(listing: { brand: string | null; model: string | null; category: string | null; category_other: string | null } | undefined, photoName: string, categoryName: (c: string) => string): string {
  const item = listing?.category === "other" ? listing.category_other?.trim() : listing?.category ? categoryName(listing.category) : undefined;
  const words = listing?.brand && listing.model ? [listing.brand, listing.model] : [listing?.brand, listing?.model, item];
  return words.filter((w) => w?.trim()).join(" ") || photoName.replace(/\.[^.]+$/, "") || "Photo";
}

import { categoryLabel } from "./CategoryPicker";
import type { Item } from "./shots";

/**
 * Folders you can see (UX 2026-12-23): a folder is an item. Home shows the started ones as tiles; a photo on
 * its own is in the photo grid, not a folder.
 */
export const isFolder = (item: Item) => item.photo_ids.length > 1 || item.category !== null || item.title.trim() !== "";

/** The name on the tile and the saved folder: the seller's title, else the category, else "Folder N". */
export function folderName(item: Item, index: number): string {
  if (item.title.trim()) return item.title.trim();
  if (item.category && item.category !== "other") return categoryLabel(item.category);
  return `Folder ${index + 1}`;
}

export const photoCount = (n: number) => `${n} ${n === 1 ? "photo" : "photos"}`;

/** Still being worked on: a cutout queued. Shown as a small dot on the tile. */
export const working = (item: Item) => (item.cutouts?.queued ?? 0) > 0;

/** The tile's stack: the main photo on top, then up to 2 more behind it. */
export const stackOf = (item: Item) => item.photo_ids.slice(0, 3);

/** "Laptop", or "Folder 3": what New folder suggests (the listing's title is passed in when there is one). */
export function suggestName(folders: Item[], opts: { title?: string; category?: string | null } = {}): string {
  if (opts.title?.trim()) return opts.title.trim();
  if (opts.category && opts.category !== "other") return categoryLabel(opts.category);
  return `Folder ${folders.length + 1}`;
}

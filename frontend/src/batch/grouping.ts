/** Groups a batch's photos into items for sale, and edits those groups. Every function returns new data. */

export interface GroupPhoto {
  id: string;
  name: string;
  /** Path inside a dropped folder, such as "mugs/blue/1.jpg". */
  relativePath?: string;
  /** When the photo was taken, in milliseconds. */
  takenAt?: number;
}

export interface Item {
  id: string;
  /** Name found in the folder or file names. It also fills in the SKU, unless it is a generic name. */
  label?: string;
  sku: string;
  photoIds: string[];
}

export type GroupMethod = "folder" | "filename" | "time" | "none";

export const TIME_GAP_MS = 60_000;

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const byName = (a: GroupPhoto, b: GroupPhoto) =>
  collator.compare(a.relativePath ?? a.name, b.relativePath ?? b.name);

// Folder names that say nothing about the item, so they make poor SKUs
const GENERIC_NAME = /^(new folder|untitled|dcim|camera|photos?|images|pictures|downloads|\d{3}[a-z_]{5})(\s*\(?\d*\)?)$/i;

let nextId = 0;
const newItem = (photoIds: string[], label?: string): Item => ({
  id: `item-${Date.now().toString(36)}-${nextId++}`,
  label,
  sku: label && !GENERIC_NAME.test(label) ? label : "",
  photoIds,
});

function folderOf(photo: GroupPhoto): string | undefined {
  const parts = (photo.relativePath ?? "").split("/").slice(0, -1).filter(Boolean);
  return parts.length > 0 ? parts.join("/") : undefined;
}

// Names cameras, phones and apps give photos. Their numbers say nothing about the item.
const CAMERA_NAME =
  /^(img|dsc[fn]?|dcim|pxl|mvimg|gopr|p\d{7}|\d{8}[_-]?\d{4,6}|whatsapp image|screenshot|image|photo|picture)([\s_\-(.\d]|$)/i;

function splitName(name: string): { stem: string; base?: string; number?: number } | undefined {
  const stem = name.replace(/\.[^.]+$/, "").trim();
  if (!stem || CAMERA_NAME.test(stem) || /^\d+$/.test(stem)) return undefined;
  const match = stem.match(/^(.+?)[\s_\-.]*[\s_\-.(](\d{1,2})\)?$/);
  return match ? { stem, base: match[1], number: Number(match[2]) } : { stem };
}

/**
 * The item name in each photo's file name: "MUG-014_1" and "MUG-014_2" both give "MUG-014".
 * A number counts photos only if several files share the rest of the name and the numbers run from
 * about 1. Otherwise it is part of the name, as in "Air Max 90" or in "MUG-14" next to "MUG-15".
 */
export function nameLabels(photos: GroupPhoto[]): Map<string, string> {
  const parts = photos.flatMap((p) => {
    const split = splitName(p.name);
    return split ? [{ id: p.id, ...split }] : [];
  });
  const stems = new Set(parts.map((p) => p.stem.toLowerCase()));
  const numbers = new Map<string, number[]>();
  for (const { base, number } of parts) {
    if (base) numbers.set(base.toLowerCase(), [...(numbers.get(base.toLowerCase()) ?? []), number!]);
  }
  const isCounted = (base: string) => {
    const found = numbers.get(base.toLowerCase())!;
    const size = found.length + (stems.has(base.toLowerCase()) ? 1 : 0);
    return size > 1 && Math.min(...found) <= 2 && Math.max(...found) <= size + 2;
  };
  return new Map(parts.map((p) => [p.id, p.base && isCounted(p.base) ? p.base : p.stem]));
}

/** Groups by a key, keeping name order. Photos without a key go into one item at the end. */
function groupByKey(photos: GroupPhoto[], key: (p: GroupPhoto) => string | undefined): Item[] {
  const groups = new Map<string, { label: string; ids: string[] }>();
  const rest: string[] = [];
  for (const p of [...photos].sort(byName)) {
    const label = key(p);
    if (label === undefined) {
      rest.push(p.id);
      continue;
    }
    const group = groups.get(label.toLowerCase()) ?? { label, ids: [] };
    group.ids.push(p.id);
    groups.set(label.toLowerCase(), group);
  }
  const items = [...groups.values()].map((g) => newItem(g.ids, g.label.split("/").at(-1)));
  return rest.length > 0 ? [...items, newItem(rest)] : items;
}

function groupByTime(photos: GroupPhoto[], gapMs: number): Item[] {
  const timed = photos.filter((p) => p.takenAt !== undefined);
  timed.sort((a, b) => a.takenAt! - b.takenAt! || byName(a, b));
  const groups: string[][] = [];
  timed.forEach((p, i) => {
    if (i === 0 || p.takenAt! - timed[i - 1].takenAt! > gapMs) groups.push([]);
    groups.at(-1)!.push(p.id);
  });
  const rest = photos.filter((p) => p.takenAt === undefined).sort(byName);
  if (rest.length > 0) groups.push(rest.map((p) => p.id));
  return groups.map((ids) => newItem(ids));
}

/** Which way of grouping suits these photos best. */
export function guessMethod(photos: GroupPhoto[], gapMs = TIME_GAP_MS): GroupMethod {
  if (new Set(photos.map(folderOf).filter(Boolean)).size > 1) return "folder";

  const counts = new Map<string, number>();
  for (const label of nameLabels(photos).values()) {
    counts.set(label.toLowerCase(), (counts.get(label.toLowerCase()) ?? 0) + 1);
  }
  const shared = [...counts.values()].filter((n) => n > 1).reduce((a, b) => a + b, 0);
  if (shared > 0 && shared >= photos.length / 2) return "filename";

  const timed = photos.filter((p) => p.takenAt !== undefined);
  if (timed.length > 0 && timed.length >= photos.length / 2 && groupByTime(timed, gapMs).length > 1) return "time";
  return "none";
}

export function groupPhotos(photos: GroupPhoto[], method: GroupMethod, gapMs = TIME_GAP_MS): Item[] {
  if (photos.length === 0) return [];
  switch (method) {
    case "folder":
      return groupByKey(photos, folderOf);
    case "filename": {
      const labels = nameLabels(photos);
      return groupByKey(photos, (p) => labels.get(p.id));
    }
    case "time":
      return groupByTime(photos, gapMs);
    case "none":
      return [newItem(photos.map((p) => p.id))]; // In the order they were added
  }
}

/** Starts a new item at this photo. The first part keeps the SKU. */
export function splitAt(items: Item[], photoId: string): Item[] {
  return items.flatMap((item) => {
    const i = item.photoIds.indexOf(photoId);
    if (i <= 0) return [item];
    return [{ ...item, photoIds: item.photoIds.slice(0, i) }, newItem(item.photoIds.slice(i))];
  });
}

/** Adds an item's photos to the item above it. */
export function mergeWithAbove(items: Item[], itemId: string): Item[] {
  const i = items.findIndex((item) => item.id === itemId);
  return i <= 0 ? items : mergeItems(items, items[i - 1].id, itemId);
}

/** Adds one item's photos to another, which keeps its SKU if it has one. */
export function mergeItems(items: Item[], targetId: string, sourceId: string): Item[] {
  const source = items.find((item) => item.id === sourceId);
  if (!source || targetId === sourceId || !items.some((item) => item.id === targetId)) return items;
  return items
    .filter((item) => item !== source)
    .map((item) =>
      item.id === targetId
        ? {
            ...item,
            label: item.label ?? source.label,
            sku: item.sku || source.sku,
            photoIds: [...item.photoIds, ...source.photoIds],
          }
        : item,
    );
}

/** Takes photos out of all items. Items left empty disappear. */
export function removePhotos(items: Item[], photoIds: string[]): Item[] {
  const gone = new Set(photoIds);
  if (!items.some((item) => item.photoIds.some((id) => gone.has(id)))) return items;
  return items
    .map((item) => ({ ...item, photoIds: item.photoIds.filter((id) => !gone.has(id)) }))
    .filter((item) => item.photoIds.length > 0);
}

/** The chosen photos that exist, in the order they are shown. */
function inOrder(items: Item[], photoIds: string[]): string[] {
  const chosen = new Set(photoIds);
  return items.flatMap((item) => item.photoIds.filter((id) => chosen.has(id)));
}

/** Moves photos to the end of an existing item. */
export function movePhotos(items: Item[], photoIds: string[], targetId: string): Item[] {
  const target = items.find((item) => item.id === targetId);
  const moving = inOrder(items, photoIds).filter((id) => !target?.photoIds.includes(id));
  if (!target || moving.length === 0) return items;
  return removePhotos(items, moving).map((item) =>
    item.id === targetId ? { ...item, photoIds: [...item.photoIds, ...moving] } : item,
  );
}

/** Makes a new item from photos, placed after the item the first one came from. */
export function makeItem(items: Item[], photoIds: string[]): Item[] {
  const moving = inOrder(items, photoIds);
  if (moving.length === 0) return items;
  const from = items.findIndex((item) => item.photoIds.includes(moving[0]));
  return [
    ...removePhotos(items.slice(0, from + 1), moving),
    newItem(moving),
    ...removePhotos(items.slice(from + 1), moving),
  ];
}

export function setSku(items: Item[], itemId: string, sku: string): Item[] {
  return items.map((item) => (item.id === itemId ? { ...item, sku: sku.trim() } : item));
}

/** The first other item with the same SKU, ignoring upper and lower case. */
export function findSameSku(items: Item[], itemId: string): Item | undefined {
  const sku = items.find((item) => item.id === itemId)?.sku.toLowerCase();
  return sku ? items.find((item) => item.id !== itemId && item.sku.toLowerCase() === sku) : undefined;
}

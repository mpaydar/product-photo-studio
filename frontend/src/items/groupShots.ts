import { groupPhotos, guessMethod, type GroupPhoto } from "../batch/grouping";

/**
 * Photos taken back to back are one item (the user's ask, 2026-12-23; supervisor's design). The one place the
 * rule lives: an upload asks groupFor which item a photo goes in, once, before it's sent. Nothing moves a photo
 * afterwards but the seller (Undo, New item, Not this item, Combine).
 */
export const JOIN_WITHIN_MS = 90_000;
export const MAX_PHOTOS = 12;

/** Where a photo's time came from. Only a camera shot here and an EXIF time can join an earlier item. */
export type TimeSource = "camera" | "exif" | "file" | "none";

export interface ShotPhoto {
  key: string;
  name: string;
  /** ms; for "file", the file's lastModified (for a gallery pick often the copy time, so never used to join). */
  takenAt?: number;
  source: TimeSource;
  /** What it is, when the guess or the seller is sure: two sure kinds that differ never share an item. */
  kind?: string;
}

/** The item photos would join: the latest started on this device in this session. */
export interface RecentItem {
  id: string;
  photoCount: number;
  /** The latest photo's time, and where it came from. */
  lastTakenAt?: number;
  lastSource: TimeSource;
  kind?: string;
  /** Marked done or listed by the seller. */
  closed?: boolean;
}

export interface GroupContext {
  /** "Group photos taken together" (Settings, on by default). */
  enabled: boolean;
  /** An item the seller chose (the selling box, the angles card, an open item screen): it always decides. */
  chosen?: string;
  recent?: RecentItem;
}

export type GroupChoice = { kind: "chosen"; itemId: string } | { kind: "join"; itemId: string } | { kind: "new" };

const byTime = (s: TimeSource) => s === "camera" || s === "exif";

/** Which item one photo goes in. */
export function groupFor(photo: ShotPhoto, context: GroupContext): GroupChoice {
  if (context.chosen) return { kind: "chosen", itemId: context.chosen };
  const r = context.recent;
  if (!context.enabled || !r || r.closed || r.photoCount >= MAX_PHOTOS) return { kind: "new" };
  if (!byTime(photo.source) || !byTime(r.lastSource) || photo.takenAt === undefined || r.lastTakenAt === undefined) return { kind: "new" };
  if (Math.abs(photo.takenAt - r.lastTakenAt) > JOIN_WITHIN_MS) return { kind: "new" };
  if (photo.kind && r.kind && photo.kind !== r.kind) return { kind: "new" };
  return { kind: "join", itemId: r.id };
}

/**
 * A pick of several photos, in groups that each become one item. Timed by camera or EXIF: split at gaps over
 * 90 s, with the 12 cap. Without those times (lastModified is often the copy time), today's grouping: folder,
 * file name, else one item.
 */
export function splitPick(photos: ShotPhoto[]): ShotPhoto[][] {
  if (photos.length <= 1) return photos.length ? [photos] : [];
  const timed = photos.every((p) => byTime(p.source) && p.takenAt !== undefined);
  const asGroup: GroupPhoto[] = photos.map((p) => ({ id: p.key, name: p.name, takenAt: timed ? p.takenAt : undefined }));
  const groups = timed
    ? groupPhotos(asGroup, "time", JOIN_WITHIN_MS)
    : groupPhotos(asGroup, guessMethod(asGroup.map((p) => ({ ...p, takenAt: undefined }))));
  const of = new Map(photos.map((p) => [p.key, p]));
  return groups.flatMap((g) => {
    const list = g.photoIds.map((id) => of.get(id)!);
    // Two sure kinds that differ: a new item where the kind changes
    const byKind: ShotPhoto[][] = [];
    let groupKind: string | undefined;
    for (const p of list) {
      if (byKind.length === 0 || (p.kind && groupKind && p.kind !== groupKind)) {
        byKind.push([p]);
        groupKind = p.kind;
      } else {
        byKind.at(-1)!.push(p);
        groupKind ??= p.kind;
      }
    }
    return byKind.flatMap((part) => Array.from({ length: Math.ceil(part.length / MAX_PHOTOS) }, (_, i) => part.slice(i * MAX_PHOTOS, (i + 1) * MAX_PHOTOS)));
  });
}

/** "Added to Dell Latitude · 3 photos" (or "this item" without a name). */
export const addedLine = (name: string | undefined, count: number) => `Added to ${name?.trim() || "this item"} \u00b7 ${count} ${count === 1 ? "photo" : "photos"}`;

/** The item made just before this one, for "Combine with previous item". */
export function previousItem<T extends { id: string; created_at?: string }>(items: T[] | undefined, item: T): T | undefined {
  const at = (i: T) => String((i as { created_at?: string }).created_at ?? "");
  return items?.filter((i) => i.id !== item.id && at(i) < at(item)).sort((a, b) => at(b).localeCompare(at(a)))[0];
}

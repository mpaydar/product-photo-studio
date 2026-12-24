import { create } from "zustand";
import { exifTakenAt } from "./exifTime";
import { groupFor, MAX_PHOTOS, splitPick, type RecentItem, type ShotPhoto, type TimeSource } from "./groupShots";
import type { Item } from "./shots";
import { reloadItems, itemsOnOnce } from "./useItems";
import { moveToItem, newItemOf, type Moved } from "./api";
import { ApiError } from "../lib/http";

/**
 * Which item each new photo goes in, decided once before it's sent (groupShots.ts holds the rule). Kept for this
 * page only: an item counts as "recent" only when it was started here, in this session.
 */

/**
 * What a photo's upload sends: an item to join, the photo whose item it joins, an item still being made by a
 * move (New item), or nothing (its own item).
 */
type Plan = { itemId?: string; afterKey?: string; made?: Promise<string | undefined>; joined?: boolean };

// TODO(closed): an item marked done or listed must take no more photos (groupFor's RecentItem.closed). Items have
// no such field yet; until the listing flow adds one, "recent" means started on this page, within 90 s.
interface Recent {
  /** Known once its first photo is on the server. */
  itemId?: string;
  /** New item on a photo already sent: the item its move is making. Photos taken meanwhile wait for it. */
  made?: Promise<string | undefined>;
  firstKey: string;
  name?: string;
  photoCount: number;
  lastTakenAt?: number;
  lastSource: TimeSource;
  kind?: string;
}

const SETTING = "studio.groupShots";
export const groupingOn = () => {
  try {
    return localStorage.getItem(SETTING) !== "off";
  } catch {
    return true;
  }
};
export function setGroupingOn(on: boolean) {
  try {
    if (on) localStorage.removeItem(SETTING);
    else localStorage.setItem(SETTING, "off");
  } catch {
    // Storage off: on for this page
  }
  useGrouping.setState({ enabled: on });
}

/** The line after a join: "Added to <item> · 3 photos". */
export interface JoinLine {
  key: string;
  name?: string;
  count: number;
}

interface GroupingState {
  enabled: boolean;
  line?: JoinLine;
  /** While a move runs, then what it did (a polite status). */
  moving?: string;
  dismiss: () => void;
}
export const useGrouping = create<GroupingState>((set) => ({
  enabled: groupingOn(),
  dismiss: () => set({ line: undefined, moving: undefined }),
}));

let recent: Recent | undefined;
let chosen: string | undefined;
const plans = new Map<string, Promise<Plan>>();
/** Plans made in the order photos were added, so a later pick never jumps ahead of an earlier one. */
let chain: Promise<unknown> = Promise.resolve();

/** An item the seller chose (the selling box, the angles card, an open item screen): it decides, not the rule. */
export const chooseItem = (itemId: string | undefined) => void (chosen = itemId);

/** What the seller said the item is: a sure kind that differs from the next photo's starts a new item. */
export function setRecentKind(itemId: string, kind: string | undefined) {
  if (recent?.itemId === itemId) recent.kind = kind;
}

async function timeOf(file: File, from: "camera" | "pick", now: number): Promise<{ takenAt?: number; source: TimeSource }> {
  const exif = await exifTakenAt(file);
  if (exif !== undefined) return { takenAt: exif, source: "exif" };
  if (from === "camera") return { takenAt: now, source: "camera" };
  return file.lastModified ? { takenAt: file.lastModified, source: "file" } : { source: "none" };
}

const asRecent = (r: Recent): RecentItem => ({
  id: r.itemId ?? `key:${r.firstKey}`,
  photoCount: r.photoCount,
  lastTakenAt: r.lastTakenAt,
  lastSource: r.lastSource,
  kind: r.kind,
});

/**
 * Plans the new photos' items. from: "camera" for a shot taken in the app, "pick" for a gallery pick, drop or
 * paste. Only Home's adds are grouped; collages and retakes keep today's way.
 */
export function planGroups(photos: { key: string; name: string; file: File }[], from: "camera" | "pick") {
  const now = Date.now();
  const made = chain.then(async () => {
    const out = new Map<string, Plan>();
    if (!(await itemsOnOnce())) return out;
    const shots: ShotPhoto[] = await Promise.all(photos.map(async (p) => ({ key: p.key, name: p.name, ...(await timeOf(p.file, from, now)) })));
    for (const group of splitPick(shots)) {
      const first = group[0];
      const choice = groupFor(first, { enabled: useGrouping.getState().enabled, chosen, recent: recent && asRecent(recent) });
      let target: Plan;
      if (choice.kind === "chosen") target = { itemId: choice.itemId };
      else if (choice.kind === "join" && recent) target = recent.itemId ? { itemId: recent.itemId, joined: true } : recent.made ? { made: recent.made, joined: true } : { afterKey: recent.firstKey, joined: true };
      else target = {};
      if (choice.kind === "join" && recent) {
        recent = { ...recent, photoCount: recent.photoCount + group.length, lastTakenAt: group.at(-1)!.takenAt, lastSource: group.at(-1)!.source };
      } else if (choice.kind === "new") {
        recent = { firstKey: first.key, photoCount: group.length, lastTakenAt: group.at(-1)!.takenAt, lastSource: group.at(-1)!.source, kind: first.kind };
      }
      group.forEach((p, i) => out.set(p.key, i === 0 || target.itemId || target.afterKey || target.made ? target : { afterKey: first.key }));
      if (target.joined && recent) useGrouping.setState({ line: { key: group.at(-1)!.key, name: recent.name, count: Math.min(recent.photoCount, MAX_PHOTOS) }, moving: undefined });
      // The next photo arrived: the line and a done move's status go; a failed move's stays until dismissed
      else if (useGrouping.getState().line || (useGrouping.getState().moving && useGrouping.getState().moving !== MOVE_FAILED)) useGrouping.setState({ line: undefined, moving: useGrouping.getState().moving === MOVE_FAILED ? MOVE_FAILED : undefined });
    }
    return out;
  });
  chain = made.catch(() => undefined);
  for (const p of photos) plans.set(p.key, made.then((m) => m.get(p.key) ?? {}, () => ({})));
}

/** How the upload learns a photo's state: its server id once sent, "gone" when it failed or was deleted. */
export type Arrival = (key: string, follower: string) => Promise<string | "gone">;

/**
 * The item_id to send with this photo, or undefined for its own item. A photo joining one still being sent
 * waits for it ("Adding…" on its tile); if that one fails or is deleted, this one starts its own item.
 */
export async function itemIdFor(key: string, arrival: Arrival, listItems: () => Promise<Item[] | undefined>): Promise<string | undefined> {
  const plan = await plans.get(key);
  if (!plan) return undefined;
  if (plan.itemId) return plan.itemId;
  // Its item is being made by New item's move: once made, it goes there; if the move failed, its own item
  if (plan.made) return plan.made;
  if (!plan.afterKey) return undefined;
  const imageId = await arrival(plan.afterKey, key);
  if (imageId === "gone") {
    // Its first photo failed: this one becomes the item the next ones join
    if (recent?.firstKey === plan.afterKey && !recent.itemId) recent.firstKey = key;
    for (const [k, p] of plans) if (k !== key) void p.then((q) => q.afterKey === plan.afterKey && (q.afterKey = key));
    plans.set(key, Promise.resolve({}));
    return undefined;
  }
  const item = (await listItems().catch(() => undefined))?.find((i) => i.photo_ids.includes(imageId));
  if (item && recent?.firstKey === plan.afterKey) {
    recent.itemId = item.id;
    recent.name = item.title || undefined;
    const line = useGrouping.getState().line;
    if (line && !line.name && recent.name) useGrouping.setState({ line: { ...line, name: recent.name } });
  }
  return item?.id;
}

/**
 * Undo while it's still being sent: the photo goes on its own (no move needed). false once it's on the server,
 * where moving it needs the server's item moves.
 */
export async function undoJoin(key: string, sent: boolean): Promise<boolean> {
  useGrouping.setState({ line: undefined });
  if (sent) return false;
  // After the photo's own plan, which may still be being made
  const done = chain.then(() => {
    if (recent && recent.firstKey !== key) recent.photoCount = Math.max(1, recent.photoCount - 1);
  });
  chain = done.catch(() => undefined);
  plans.set(key, done.then(() => ({})));
  return true;
}

/**
 * New item from this photo onward, while it's still being sent: it goes on its own and the next back-to-back
 * photos join it. false once it's on the server (the move comes with the server's item moves).
 */
export function newItemFrom(key: string, sent = false): boolean {
  useGrouping.setState({ line: undefined });
  if (sent) return false;
  const done = chain.then(() => {
    recent = { firstKey: key, photoCount: 1, lastTakenAt: recent?.lastTakenAt, lastSource: recent?.lastSource ?? "none" };
  });
  chain = done.catch(() => undefined);
  plans.set(key, done.then(() => ({})));
  return true;
}

const MOVE_FAILED = "Couldn't move the photo. Try again from its item.";

/** How long a move waits while the photo is busy (its cutout right after upload, most often). */
export const BUSY_WAIT_MS = 120_000;

/** A move, tried again while the server says the photo is busy. */
async function whenFree<T>(move: () => Promise<T>, wait = (ms: number) => new Promise((r) => setTimeout(r, ms))): Promise<T> {
  const until = Date.now() + BUSY_WAIT_MS;
  for (;;) {
    try {
      return await move();
    } catch (err) {
      if (!(err instanceof ApiError && err.code === "busy") || Date.now() > until) throw err;
      await wait(2000);
    }
  }
}

/**
 * Undo or New item once the photo is on the server: it moves to a new item of its own. New item also makes that
 * the item the next back-to-back photos join; Undo leaves them joining the earlier one.
 */
export async function splitOff(key: string, imageId: string, startNew: boolean): Promise<void> {
  useGrouping.setState({ line: undefined, moving: "Moving…" });
  const move = whenFree(() => newItemOf("", [imageId]));
  // Decided at the tap, not when the server is done: shots taken while it moves join the new item (they wait for it)
  const mine: Recent | undefined = startNew
    ? { firstKey: key, photoCount: 1, lastTakenAt: recent?.lastTakenAt, lastSource: recent?.lastSource ?? "none", made: move.then((m) => m.item.id, () => undefined) }
    : undefined;
  if (mine) recent = mine;
  else if (recent) recent.photoCount = Math.max(1, recent.photoCount - 1);
  try {
    const moved = await move;
    rememberFrom(moved);
    if (mine && recent === mine) {
      recent.itemId = moved.item.id;
      recent.made = undefined;
    }
    // A shot that joined the new item meanwhile has its own line ("Added to this item · 2 photos"): that says it
    if (useGrouping.getState().line) useGrouping.setState({ moving: undefined });
    else useGrouping.setState({ moving: startNew ? "New item started." : "Moved to its own item." });
  } catch {
    // Not moved: the shots that waited for it each start their own item; the next ones start afresh
    if (mine && recent === mine) recent = undefined;
    useGrouping.setState({ moving: MOVE_FAILED });
  } finally {
    reloadItems();
  }
}

/** "Not this item": the photo goes to a new item of its own. */
export async function notThisItem(imageId: string): Promise<void> {
  rememberFrom(await whenFree(() => newItemOf("", [imageId])));
  reloadItems();
}

/** Where a moved-out photo came from: item id, for "Put back in <item>" on the new item. Kept in this browser. */
const CAME_FROM = "studio.cameFrom";
function rememberFrom(moved: Moved) {
  const source = (moved.from as { item_id?: string; emptied?: boolean }[]).find((f) => f.item_id && !f.emptied);
  if (!source?.item_id) return;
  try {
    const all = JSON.parse(localStorage.getItem(CAME_FROM) ?? "{}");
    all[moved.item.id] = source.item_id;
    localStorage.setItem(CAME_FROM, JSON.stringify(all));
  } catch {
    // Storage off: no Put back
  }
}
export function cameFrom(itemId: string): string | undefined {
  try {
    return JSON.parse(localStorage.getItem(CAME_FROM) ?? "{}")[itemId];
  } catch {
    return undefined;
  }
}
/** Put back: this item's photos go back to the item they came from (at its end), and it's forgotten. */
export async function putBack(origin: Item, item: Item, photoIds: string[]): Promise<void> {
  await whenFree(() => moveToItem(origin, photoIds));
  try {
    const all = JSON.parse(localStorage.getItem(CAME_FROM) ?? "{}");
    delete all[item.id];
    localStorage.setItem(CAME_FROM, JSON.stringify(all));
  } catch {
    // Nothing kept
  }
  reloadItems();
}

/** "Combine with previous item": every photo of this item goes to the end of the previous one. */
export async function combineWith(previous: Item, photoIds: string[]): Promise<void> {
  await whenFree(() => moveToItem(previous, photoIds));
  reloadItems();
}

/** For tests: a fresh page. */
export function resetGrouping() {
  recent = undefined;
  chosen = undefined;
  plans.clear();
  chain = Promise.resolve();
  useGrouping.setState({ line: undefined, enabled: groupingOn() });
}

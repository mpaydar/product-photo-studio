import type { Category } from "../listing/listing";
import generalFile from "./generalShots.json";
import lists from "./shotLists.json";

/**
 * The shots buyers look for, per category (Market research's file, unchanged), and what follows from an item's
 * photos: the walk, progress, the next shot, readiness and listing order. Keyed on `id`, never on position.
 */
export type Angle = "front" | "back" | "side" | "top" | "under" | "closeup" | "screen" | "together";

export interface Shot {
  id: string;
  /** What the seller reads: the card's and the row's title, the strip's chip (12 characters at most), the hint. */
  title: string;
  chip: string;
  hint: string;
  required: boolean;
  label?: "S" | "T" | "X" | "U";
  /** Shown only for label S. */
  why?: string;
  source?: string | null;
  sensitive?: boolean;
  screen_on?: boolean;
  repeatable?: boolean;
  keep_background?: boolean;
  shows_it_works?: boolean;
  angle?: Angle;
  prompt?: string;
  screen_words?: string[];
}

/** An item as the server has it (docs/items-api.md), with what the walk needs. */
export interface Item {
  id: string;
  title: string;
  category: string | null;
  guess: unknown;
  photo_ids: string[];
  shots: Record<string, { shot_id: string | null; shot_index: number | null }>;
  real_background?: string[];
  cutouts?: { done: number; queued: number; none: number };
  revision: number;
  /** The seller answered "No visible wear". */
  no_wear?: boolean;
  /** The seller has dragged the photos into their own order. */
  custom_order?: boolean;
}

type ListKey = keyof typeof lists.categories;
const FILE = lists.categories as Record<ListKey, Shot[]>;
const GENERAL = generalFile.shots as Shot[];

/** The listing's categories as the shot file names them. */
const LIST_OF: Partial<Record<Category, ListKey>> = {
  laptop: "laptop", phone: "phone", tablet: "tablet", console: "console", camera: "camera",
  headphones: "headphones", watch: "watch", monitor: "desktop_monitor",
};

const listKey = (category: string | null | undefined): ListKey | undefined =>
  category ? (LIST_OF[category as Category] ?? (category in FILE ? (category as ListKey) : undefined)) : undefined;

export const isWear = (shot: Shot) => shot.id.endsWith(".flaw");

/** A shot of a label or where the serial is printed: the card says the serial is hidden for you, if we can. */
export const isLabelShot = (shot: Shot) => /(^|[.-])(label|serial)/.test(shot.id);
export const LABEL_LINE = "We'll try to hide the serial number for you.";

/** The server's newer categories, without a list of their own yet: the general one and their label. */
const PARTS = ["ram", "ssd", "graphics_card", "desktop", "charger"];
const LABEL: Shot = {
  id: "general.label", title: "Label", chip: "Label", hint: "Get close to the sticker with the model and size.", required: false, angle: "closeup",
};

/** Every shot in file order, wear last. An unknown category gets the general four; a newer one also its label. */
export function listFor(category: string | null | undefined): Shot[] {
  const key = listKey(category);
  const shots = key ? FILE[key] : category && PARTS.includes(category) ? [...GENERAL, LABEL] : GENERAL;
  return [...shots.filter((s) => !isWear(s)), ...shots.filter(isWear)];
}

/** The walk: the list without wear, which is a question at the end. */
export const walkFor = (category: string | null | undefined): Shot[] => listFor(category).filter((s) => !isWear(s));

export const wearShot = (category: string | null | undefined): Shot => listFor(category).find(isWear)!;

/** Photo ids placed on each shot id, in their shot_index order. */
function placed(item: Item): Map<string, string[]> {
  const out = new Map<string, { id: string; index: number }[]>();
  for (const id of item.photo_ids) {
    const shot = item.shots[id];
    if (!shot?.shot_id) continue;
    const list = out.get(shot.shot_id) ?? [];
    list.push({ id, index: shot.shot_index ?? 0 });
    out.set(shot.shot_id, list);
  }
  return new Map([...out].map(([k, v]) => [k, v.sort((a, b) => a.index - b.index).map((p) => p.id)]));
}

/** The photo on a shot, if any. */
export const photoFor = (item: Item, shotId: string): string | undefined => placed(item).get(shotId)?.[0];

/** "4 of 9": walk shots with a photo, of the walk. Wear doesn't count. */
export function progress(item: Item): { done: number; total: number } {
  const walk = walkFor(item.category);
  const on = placed(item);
  return { done: walk.filter((s) => on.has(s.id)).length, total: walk.length };
}

/** Wear is done with a close-up, or the seller's "No visible wear". */
export const wearDone = (item: Item) => item.no_wear === true || placed(item).has(wearShot(item.category).id);

export type Next = { kind: "shot"; shot: Shot } | { kind: "wear" } | null;

/** The first walk shot without a photo that isn't skipped; then the skipped ones; then wear; then nothing. */
export function nextShot(item: Item, skipped: ReadonlySet<string> = new Set()): Next {
  const on = placed(item);
  const open = walkFor(item.category).filter((s) => !on.has(s.id));
  const shot = open.find((s) => !skipped.has(s.id)) ?? open[0];
  if (shot) return { kind: "shot", shot };
  return wearDone(item) ? null : { kind: "wear" };
}

/** Required shots only; optional and "Shows it works" shots never lower it. Wear counts once answered. */
export function readiness(item: Item): { done: number; total: number } {
  const on = placed(item);
  const required = listFor(item.category).filter((s) => s.required);
  const done = required.filter((s) => (isWear(s) ? wearDone(item) : on.has(s.id))).length;
  return { done, total: required.length };
}

/**
 * The listing's photo order: placed photos in shot order (wear close-ups last, by index), then the rest in upload
 * order. Once the seller has arranged them (custom_order), their order stands.
 */
export function listingOrder(item: Item): string[] {
  if (item.custom_order) return [...item.photo_ids];
  const on = placed(item);
  const ordered = listFor(item.category).flatMap((s) => on.get(s.id) ?? []);
  const all = [...ordered, ...item.photo_ids.filter((id) => !ordered.includes(id))];
  // The main photo always leads, whichever shot it is on
  const main = item.photo_ids[0];
  return main ? [main, ...all.filter((id) => id !== main)] : all;
}

/** "Shot 4 of 9 · Required", "· Optional", or "Shows it works · optional". */
export function kicker(item: Item, shot: Shot): string {
  const walk = walkFor(item.category);
  const at = walk.findIndex((s) => s.id === shot.id) + 1;
  if (shot.shows_it_works && !shot.required) return "Shows it works \u00b7 optional";
  return `Shot ${at} of ${walk.length} \u00b7 ${shot.required ? "Required" : "Optional"}`;
}

/** Every shot of every list, for checks. */
export const allShots = (): Shot[] => [...Object.values(FILE).flat(), ...GENERAL];

/**
 * Facebook's photos (UX guided angles §2.6, the user's rule: at most 7). By usefulness: the main photo; the back
 * (else the top, else the underside); one "Shows it works", battery first; up to 2 wear close-ups; the other
 * required shots; then the rest. Returned in listing order. A seller who arranged the photos gets their first 7.
 */
export function facebookPick(item: Item, limit = 7): string[] {
  const order = listingOrder(item);
  if (item.custom_order) return order.slice(0, limit);
  const list = listFor(item.category);
  const on = placed(item);
  const picked: string[] = [];
  const add = (...ids: (string | undefined)[]) => {
    for (const id of ids) if (id && !picked.includes(id) && picked.length < limit) picked.push(id);
  };
  const first = (shots: Shot[]) => shots.map((s) => on.get(s.id)?.[0]).find(Boolean);
  add(order[0]);
  const withAngle = (angle: Angle) => first(list.filter((s) => s.angle === angle && s.required)) ?? first(list.filter((s) => s.angle === angle && !isWear(s)));
  add(withAngle("back") ?? withAngle("top") ?? withAngle("under"));
  const works = list.filter((s) => s.shows_it_works);
  add(first(works.filter((s) => s.id.includes("battery"))) ?? first(works));
  if (!item.no_wear) add(...(on.get(wearShot(item.category).id) ?? []).slice(0, 2));
  add(...list.filter((s) => s.required && !isWear(s)).flatMap((s) => on.get(s.id) ?? []));
  add(...order);
  return order.filter((id) => picked.includes(id));
}

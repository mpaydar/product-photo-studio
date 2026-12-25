import type { EditState, Rect } from "../editor/editState";
import type { Point } from "../editor/geometry";
import { mapHistory, type History } from "../lib/history";
import type { Area, Box, Check } from "./select";

/** The inverse of outputToPhoto: a point on the unturned photo, as fractions, to the output. */
export function photoToOutput(point: Point, place: Rect, { crop, orient }: Pick<EditState, "crop" | "orient">): Point {
  let x: number;
  let y: number;
  switch (orient.rotate) {
    case 0:
      [x, y] = [point.x, point.y];
      break;
    case 90:
      [x, y] = [1 - point.y, point.x];
      break;
    case 180:
      [x, y] = [1 - point.x, 1 - point.y];
      break;
    case 270:
      [x, y] = [point.y, 1 - point.x];
      break;
  }
  if (orient.flip) x = 1 - x;
  return {
    x: place.x + ((x - crop.x) / crop.width) * place.width,
    y: place.y + ((y - crop.y) / crop.height) * place.height,
  };
}

/** A box on the unturned photo, as the box it covers on the output. */
export function boxToOutput(box: Box, place: Rect, state: Pick<EditState, "crop" | "orient">): Rect {
  const a = photoToOutput({ x: box.x, y: box.y }, place, state);
  const b = photoToOutput({ x: box.x + box.width, y: box.y + box.height }, place, state);
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
}

/**
 * Thin things like cables: taps find only bits of them, so the app offers the brush instead of a highlight
 * that pretends success. Under about 1% of the photo and long and thin.
 */
export function isThin(area: Area): boolean {
  const { width, height } = area.box;
  const long = Math.max(width, height) / Math.max(1e-6, Math.min(width, height));
  return width * height < 0.01 && long >= 4;
}

/** Removing most of what is kept asks first: it is probably the item itself. */
export const MOST_OF_PICTURE = 0.5;

/** A second remove within this time joins the first one's undo step, so one Undo takes back a whole tissue. */
export const SAME_STEP_MS = 5000;
/** A remove area more than this much inside the confirmed item is part of it, and never offered. */
export const PART_OF_ITEM = 0.5;


/** A tap is a short touch that hardly moves. */
export const TAP_MOVE_PX = 10;
export const TAP_MS = 1000;

/** The cutout with a new revision from the server. The server drew the strokes in, so they are cleared. */
export const withTapResult = (state: EditState, revision: number): EditState => ({
  ...state,
  source: { ...state.source, removeBackground: true, cutoutRevision: revision },
  brush: [],
});

/**
 * A tap's result on the edit as it is now, so changes made while the tap was out are kept. The server drew
 * the strokes that were `sent` into the new cutout, so only those go; strokes painted since stay.
 */
export function applyTapResult(latest: EditState, revision: number, sent: EditState["brush"]): EditState {
  const drawn = new Set(sent.map((s) => JSON.stringify(s)));
  return {
    ...latest,
    source: { ...latest.source, removeBackground: true, cutoutRevision: revision },
    brush: latest.brush.filter((s) => !drawn.has(JSON.stringify(s))),
  };
}

/** An edit without the tap: the cutout from before it and the strokes that were drawn into the tap's own. The rest stays. */
export function takeBackTap(latest: EditState, before: EditState): EditState {
  const drawn = new Set(before.brush.map((s) => JSON.stringify(s)));
  return { ...latest, source: before.source, brush: [...before.brush, ...latest.brush.filter((s) => !drawn.has(JSON.stringify(s)))] };
}

/** Less or More changed a tap's area: the server dropped the cutout it had, so every step on it moves to the new one. */
export const withOtherSize = (h: History<EditState>, was: number, now: number): History<EditState> =>
  mapHistory(h, (s) => (s.source.cutoutRevision === was ? { ...s, source: { ...s.source, cutoutRevision: now } } : s));

/**
 * The history without a tap whose cutout may be gone from the server (Less or More left nothing added): no step shows
 * `revision` any more, the tap's own step is gone, and what was edited since stays. Redo is emptied, as it could lead
 * back to that cutout.
 */
export function withoutTap(h: History<EditState>, revision: number, before: EditState): History<EditState> {
  const back = mapHistory(h, (s) => (s.source.cutoutRevision === revision ? takeBackTap(s, before) : s));
  const steps = [...back.past, back.present], was = [...h.past, h.present];
  const kept = steps.filter((s, i) => i === 0 || s === was[i] || JSON.stringify(s) !== JSON.stringify(steps[i - 1]));
  return { past: kept.slice(0, -1), present: kept.at(-1)!, future: [], group: undefined };
}

/**
 * What follows a keep tap, by what the server says it added; only a plain false means nothing. Then the page never takes
 * over the answer's cutout: at the first Add it stays as it was, and after Less or More (`again`) the tap itself is
 * taken back, so no Undo is left that changes nothing.
 */
export function keepOutcome(added: boolean | null | undefined, again: boolean): { edit: "take" | "stay" | "undo"; check: boolean; nothing: boolean } {
  if (added === false) return { edit: again ? "undo" : "stay", check: false, nothing: true };
  return { edit: "take", check: !again, nothing: false };
}

/** A short fingerprint of a long string, such as a mask's data URL. */
export function fingerprint(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return `${text.length}-${(h >>> 0).toString(36)}`;
}

const plural = (name: string) => name.endsWith("s") && !name.endsWith("ss");

/** "a cup", "an earbud", "some papers", "something". */
function withArticle(name: string | null): string {
  if (name === null) return "something";
  if (plural(name)) return `some ${name}`;
  return /^[aeiou]/i.test(name) ? `an ${name}` : `a ${name}`;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * The sentence on the check card. The item is never named by a model, so it is "your item", or the
 * seller's own name for it. A hand is "Your hand"; no person is ever named.
 */
export function checkMessage(checks: Check[], item = "your item"): string {
  const sentences: string[] = [];
  if (checks.some((c) => c.name === "hand")) sentences.push("Your hand is in the photo.");
  const things = checks.filter((c) => c.name !== "hand");
  for (const kind of ["in_front", "touching", "near", "also"] as const) {
    const group = things.filter((c) => c.kind === kind);
    if (group.length === 0) continue;
    const unnamed = group.every((c) => c.name === null);
    const who = group.length === 2 && unnamed ? "two things" : group.map((c) => withArticle(c.name)).join(" and ");
    const many = group.length > 1 || (group.length === 1 && group[0].name !== null && plural(group[0].name));
    if (kind === "in_front") {
      const subject = group.length === 1 && group[0].name ? `the ${group[0].name}` : who;
      sentences.push(`${capital(subject)} ${many ? "are" : "is"} in front of ${item}. Move ${many ? "them" : "it"} and retake for the most honest photo.`);
    } else if (kind === "touching") {
      sentences.push(`${capital(who)} ${many ? "are" : "is"} touching ${item}.`);
    } else if (kind === "near") {
      sentences.push(`${capital(who)} ${many ? "are" : "is"} close to ${item}.`);
    } else {
      // eBay reads anything shown as included
      sentences.push(`${many ? "There are" : "There's"} also ${who} in the photo. Buyers may think ${many ? "they're" : "it's"} included.`);
    }
  }
  return sentences.join(" ");
}

/** A short name for a ring's tag. */
export const tagName = (check: Check) => (check.name === "hand" ? "your hand" : check.name ?? "something");

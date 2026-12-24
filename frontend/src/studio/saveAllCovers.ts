import type { EditState } from "../editor/editState";
import { ApiError } from "../lib/http";
import { askText, autoCovers, missingCovers, readText, reading, textMemory, withCovers, type TextRead } from "./textRead";

/**
 * What Save all found on a photo before writing it, as the editor's covers would on opening it:
 * - covered: the server's serials, IMEIs and names it's sure of are covered (count of them);
 * - clear: read, nothing to cover (or a server without the text check);
 * - reading: still being read when the wait ran out, so it isn't saved: it's never saved silently uncovered;
 * - unchecked: the read failed or can't run here, so it's saved with "check for serial numbers";
 * - missing: a cover put on in the editor was undone (and not shown on purpose): Save all asks before saving it.
 *   `state` is without it, `covered` with it back.
 */
export type CoverCheck =
  | { kind: "covered"; state: EditState; count: number }
  | { kind: "clear"; state: EditState }
  | { kind: "reading" }
  | { kind: "unchecked"; state: EditState }
  | { kind: "missing"; state: EditState; covered: EditState; count: number };

export interface CoverDeps {
  read: (imageId: string) => Promise<TextRead>;
  ask: (imageId: string) => Promise<TextRead>;
  /** The covers already put on this photo once on this device: one the seller showed again stays shown. */
  applied: (key: string) => ReadonlySet<string>;
  /** Put on and expected to stay, unless the seller chose to show them again (Show it anyway). None given: none. */
  expected?: (key: string) => ReadonlySet<string>;
  shown?: (key: string) => ReadonlySet<string>;
  wait: (ms: number) => Promise<void>;
  now: () => number;
}

export const coverDeps: CoverDeps = {
  read: readText,
  ask: (id) => askText(id),
  applied: (key) => textMemory(key).applied,
  expected: (key) => textMemory(key).expected,
  shown: (key) => textMemory(key).shown,
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
  now: () => Date.now(),
};

/** How long one Save all waits, in all, for reads still running. The text check takes 2 to 20 s a photo. */
export const COVER_WAIT_MS = 60_000;
const POLL_MS = 1000;

/**
 * The photo's edit with the covers the editor would add, read on the server (GET …/text), asking for a read
 * first when it was never read. Waits for a running read until `until`. Only covers the server marks to apply,
 * and not ones applied before (so a seller's "Show" holds); nothing is marked applied, so the editor still
 * covers it on opening.
 */
export async function withSerialCovers(
  photo: { key: string; imageId?: string; width?: number; height?: number },
  state: EditState,
  until: number,
  deps: CoverDeps = coverDeps,
): Promise<CoverCheck> {
  const { imageId, width, height } = photo;
  if (!imageId || !width || !height) return { kind: "unchecked", state };
  let text: TextRead;
  try {
    text = await deps.read(imageId);
    if (text.status === "none") text = await deps.ask(imageId);
    while (reading(text) && deps.now() < until) {
      await deps.wait(POLL_MS);
      text = await deps.read(imageId);
    }
  } catch (err) {
    // A server without the text check says 404, as the editor takes it: nothing to cover
    return err instanceof ApiError && err.status === 404 ? { kind: "clear", state } : { kind: "unchecked", state };
  }
  if (reading(text)) return { kind: "reading" };
  if (text.status !== "done") return { kind: "unchecked", state };
  const size = { width, height };
  const applied = deps.applied(photo.key);
  const found = autoCovers(text, size, applied);
  const withFound = withCovers(state, found.covers);
  const missing = missingCovers(text, size, state, { expected: deps.expected?.(photo.key) ?? new Set(), shown: deps.shown?.(photo.key) ?? new Set() });
  if (missing.length > 0) {
    const back = autoCovers({ status: "done", cover: missing }, size, new Set()).covers;
    return { kind: "missing", state: withFound, covered: withCovers(withFound, back), count: found.covers.length + missing.length };
  }
  if (found.covers.length === 0) return { kind: "clear", state };
  return { kind: "covered", state: withFound, count: found.covers.length };
}

/** Still being checked, so not saved (normal note style); a Save it / Save them button follows. */
export function checkingLine(count: number): string {
  return count === 1 ? "1 photo is still being checked for serial numbers, so it wasn't saved."
    : `${count} photos are still being checked for serial numbers, so they weren't saved.`;
}

/** Saved, but couldn't be checked (warning colour); a Show button follows. */
export function uncheckedLine(count: number): string {
  return count === 1 ? "1 photo couldn't be checked for serial numbers. Look for any before you post."
    : `${count} photos couldn't be checked for serial numbers. Look for any before you post.`;
}

/** In the saved line itself, neutral: the saved files differ from what the seller shot. */
export const coveredPart = (photos: number) => (photos ? `Serial numbers covered on ${photos}` : undefined);

/** The button after the still-checking line: dimmed until every one of them has been read. */
export const saveCheckingLabel = (count: number) => (count === 1 ? "Save it" : "Save them");

import type { EditState } from "../editor/editState";
import { ApiError } from "../lib/http";
import { askText, autoCovers, readText, reading, textMemory, withCovers, type TextRead } from "./textRead";

/**
 * What Save all found on a photo before writing it, as the editor's covers would on opening it:
 * - covered: the server's serials, IMEIs and names it's sure of are covered (count of them);
 * - clear: read, nothing to cover (or a server without the text check);
 * - reading: still being read when the wait ran out, so it isn't saved: it's never saved silently uncovered;
 * - unchecked: the read failed or can't run here, so it's saved with "check for serial numbers".
 */
export type CoverCheck =
  | { kind: "covered"; state: EditState; count: number }
  | { kind: "clear"; state: EditState }
  | { kind: "reading" }
  | { kind: "unchecked"; state: EditState };

export interface CoverDeps {
  read: (imageId: string) => Promise<TextRead>;
  ask: (imageId: string) => Promise<TextRead>;
  /** The covers already put on this photo once on this device: one the seller showed again stays shown. */
  applied: (key: string) => ReadonlySet<string>;
  wait: (ms: number) => Promise<void>;
  now: () => number;
}

export const coverDeps: CoverDeps = {
  read: readText,
  ask: (id) => askText(id),
  applied: (key) => textMemory(key).applied,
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
  const found = autoCovers(text, { width, height }, deps.applied(photo.key));
  if (found.covers.length === 0) return { kind: "clear", state };
  return { kind: "covered", state: withCovers(state, found.covers), count: found.covers.length };
}

/** The note after Save all: photos not saved because they're still being checked, and ones to check by hand. */
export function coversNote(checking: number, unchecked: number): string | undefined {
  const parts: string[] = [];
  if (checking) parts.push(checking === 1
    ? "1 photo is still being checked for serial numbers, so it isn't saved. Try Save all again in a minute."
    : `${checking} photos are still being checked for serial numbers, so they aren't saved. Try Save all again in a minute.`);
  if (unchecked) parts.push(unchecked === 1
    ? "1 photo couldn't be checked for serial numbers. Look at it before posting."
    : `${unchecked} photos couldn't be checked for serial numbers. Look at them before posting.`);
  return parts.length ? parts.join(" ") : undefined;
}

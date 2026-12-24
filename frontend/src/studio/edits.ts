import { edit, newEditState, readEditState, type EditState } from "../editor/editState";
import { lastSize, withSize } from "./saving";
import { ApiError } from "../lib/http";
import { setSave } from "./saves";
import { getEdit, putEdit } from "./server";
import { pause } from "./wake";
import { mergeCovers, sameCovers } from "./mergeCovers";

/** Said once when the photo was also changed on another device or in another window. */
export const COMBINED = "This photo was also changed on another device. What was hidden in either place stays hidden; the rest is as it is here.";
export const KEPT_HERE = "This photo was also changed on another device. It is kept as it is here.";
export const RETAKEN = "This photo was retaken on another device, so the new photo shows. Changes made here to the old one aren't kept.";

/**
 * An editor changed on screen while the server's edit came in: `opened` is what it opened with. What the seller
 * changed since then is kept; everything else is the server's. Neither side's hidden parts or erased strokes are lost,
 * and where both cropped, only what both crops show is shown. Undefined when the hidden parts don't fit in one edit.
 */
export function meetSince(opened: EditState, here: EditState, server: EditState): { state: EditState; note?: string } | undefined {
  if (here.source.originalRevision !== server.source.originalRevision) return { state: server, note: RETAKEN };
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const covers = mergeCovers(here.covers, server.covers);
  if (!covers) return undefined;
  const changed = (k: keyof EditState) => !same(here[k], opened[k]);
  const out = { ...server } as Record<string, unknown>;
  for (const k of Object.keys({ ...here, ...server }) as (keyof EditState)[]) {
    if (k === "covers" || k === "brush" || k === "crop" || k === "version") continue;
    if (changed(k)) out[k] = here[k];
  }
  // Strokes painted here since opening go on top of the server's
  const added = here.brush.length >= opened.brush.length && same(here.brush.slice(0, opened.brush.length), opened.brush)
    ? here.brush.slice(opened.brush.length) : here.brush;
  const brush = changed("brush") ? [...server.brush, ...added] : server.brush;
  // Both cropped: what both show, so nothing cropped away on either comes back
  let crop = changed("crop") ? here.crop : server.crop;
  if (changed("crop") && !same(server.crop, opened.crop)) {
    const x = Math.max(here.crop.x, server.crop.x), y = Math.max(here.crop.y, server.crop.y);
    const r = Math.min(here.crop.x + here.crop.width, server.crop.x + server.crop.width), b = Math.min(here.crop.y + here.crop.height, server.crop.y + server.crop.height);
    crop = r > x && b > y ? { x, y, width: r - x, height: b - y } : server.crop;
  }
  const state = readEditState({ ...out, brush, crop, covers, version: Math.max(here.version, server.version) });
  if (same(state, server)) return { state: server };
  return { state, note: same(state, here) ? KEPT_HERE : COMBINED };
}

/**
 * This device's edit and a newer one from the server, both changed since they last met: what the photo becomes.
 * What was hidden in either stays hidden (mergeCovers); everything else stays as it is here, and the seller is
 * told. Across a retake the hidden parts don't fit the new pixels, so the server's photo wins, as a retake does.
 * Undefined when the hidden parts don't fit in one edit: the caller must not save over either.
 */
export function meetEdits(here: EditState, server: EditState): { state: EditState; note?: string } | undefined {
  if (JSON.stringify(here) === JSON.stringify(server)) return { state: server };
  if (here.source.originalRevision !== server.source.originalRevision) return { state: server, note: RETAKEN };
  const covers = mergeCovers(here.covers, server.covers);
  if (!covers) return undefined;
  const added = !sameCovers(covers, here.covers);
  const state = added ? { ...here, covers } : here;
  return { state, note: added ? COMBINED : KEPT_HERE };
}

/**
 * Edits are kept in this browser at once, and on the server shortly after. The server's copy survives
 * a cleared browser and is what batches are drawn from.
 */
export interface LocalEdit {
  state: EditState;
  /** The server's revision these edits started from. */
  base: number;
  /** Not on the server yet. */
  unsent: boolean;
}

const storageKey = (key: string) => `studio.edit.${key}`;

/** Edits this browser couldn't keep, as text like the stored ones: they live as long as the page, and are sent from here. */
const unkept = new Map<string, string>();

function readLocal(key: string): LocalEdit | undefined {
  try {
    const saved = JSON.parse(unkept.get(key) ?? localStorage.getItem(storageKey(key)) ?? "null");
    return saved && { state: readEditState(saved.state), base: Number(saved.base) || 0, unsent: saved.unsent === true };
  } catch {
    return undefined;
  }
}

function writeLocal(key: string, edit: LocalEdit) {
  const text = JSON.stringify(edit);
  try {
    localStorage.setItem(storageKey(key), text);
    // Kept again: from now on the stored copy counts, which another tab may change
    unkept.delete(key);
  } catch {
    // Storage is full or switched off
    unkept.set(key, text);
  }
}

/** A new photo starts white, at the size chosen last (eBay the first time). */
export function startState(): EditState {
  const state: EditState = { ...newEditState(), background: { kind: "color", color: "#ffffff" } };
  return edit(state, withSize(state, lastSize()));
}

/** This browser's copy, the server's revision it started from, and whether it still has to be sent. */
export const localEdit = (key: string): LocalEdit | undefined => readLocal(key);
export const loadLocalEdit = (key: string): EditState | undefined => readLocal(key)?.state;

export function forgetEdit(key: string) {
  unkept.delete(key);
  try {
    localStorage.removeItem(storageKey(key));
  } catch {
    // Nothing was stored
  }
}

/** The server's edit after a retake or its undo, which replaces this browser's copy. */
export function setSavedEdit(key: string, state: EditState, revision: number, unsent = false) {
  writeLocal(key, { state, base: revision, unsent });
}

/** After a photo was uploaded again the server knows none of its edits. */
export function restartEdit(key: string) {
  const local = readLocal(key);
  if (local) writeLocal(key, { ...local, base: 0, unsent: true });
}

/** How soon an edit that couldn't be saved is sent again. */
export const RETRY_MS = 10_000;

/** Photos whose edits are on their way, whichever saver sends them: two at once would look like two windows. */
const sending = new Set<string>();

/** Edits kept in this browser that never reached the server, for example because the page was closed too soon. */
export function sendUnsent(photos: { key: string; imageId?: string }[]) {
  for (const { key, imageId } of photos) {
    // A problem is said when the photo is opened, where something can be done about it
    if (imageId && readLocal(key)?.unsent) void new EditSaver(key, imageId, () => {}).send();
  }
}

/** Saves one photo's edits. One request at a time; changes made meanwhile are sent afterwards. */
export class EditSaver {
  private blocked = false;
  private failed = false;
  private readonly key: string;
  private readonly imageId: string;
  private readonly onProblem: (message: string) => void;

  constructor(key: string, imageId: string, onProblem: (message: string) => void) {
    this.key = key;
    this.imageId = imageId;
    this.onProblem = onProblem;
  }

  /** Edits saved from another window or device since this browser last saved, if any. */
  async newer(): Promise<EditState | undefined> {
    return (await this.load()).state;
  }

  /**
   * As newer, and whether the server's edits couldn't be read with no copy here: then the editor shows a start
   * look that may lack the hidden parts saved on the server, so nothing is saved, shared or copied from it.
   */
  /**
   * `state`: the edit to show, when the server's is newer than this browser's. `server`: the server's own, for an
   * editor already changed on screen, to meet it there too. `note`: what to tell the seller.
   */
  /** `hadLocal`: whether this browser had its own copy when the editor opened; without one a failed load holds Save. */
  async load(hadLocal = true): Promise<{ state?: EditState; server?: EditState; note?: string; failed: boolean }> {
    try {
      const { revision, state } = await getEdit(this.imageId);
      const local = readLocal(this.key);
      if (revision === (local?.base ?? 0)) {
        void this.send();
        return { failed: false };
      }
      if (state === null) return { failed: false };
      const newer = readEditState(state);
      // Changed here too, and not sent yet: never one side dropped in silence
      if (local?.unsent && JSON.stringify(local.state) !== JSON.stringify(newer)) {
        const met = meetEdits(local.state, newer);
        // Too many hidden parts to keep both: nothing is saved over either until the seller has looked
        if (!met) return { failed: true };
        writeLocal(this.key, { state: met.state, base: revision, unsent: true });
        void this.send();
        return { state: met.state, server: newer, note: met.note, failed: false };
      }
      writeLocal(this.key, { state: newer, base: revision, unsent: false });
      return { state: newer, server: newer, failed: false };
    } catch (err) {
      // A server without saved edits (404) has none to miss; offline with this browser's copy: that copy is used
      if (err instanceof ApiError && err.status === 404) return { failed: false };
      return { failed: !hadLocal || !readLocal(this.key) };
    }
  }

  private retrying = false;
  private retryLater() {
    setSave(this.key, "unsaved");
    if (this.retrying) return;
    this.retrying = true;
    // Sooner when the network or the page is back
    void pause(RETRY_MS).then(() => {
      this.retrying = false;
      void this.send();
    });
  }

  /**
   * Sends what is waiting and answers the server's revision, for requests that must start from it (retake).
   * Throws what the save threw, such as an edit conflict.
   */
  async flush(): Promise<number> {
    for (let i = 0; i < 300 && sending.has(this.key); i++) await new Promise((r) => setTimeout(r, 100));
    // Never a second save beside a slow one, and never a retake from an older look: the caller says it's offline
    if (sending.has(this.key)) throw new ApiError("Can't reach the server.", 0);
    if (this.blocked) throw new ApiError("This photo was changed in another window. Reload the page, then retake.", 409, { code: "edit_conflict" });
    const local = readLocal(this.key);
    if (local?.unsent) {
      const base = await putEdit(this.imageId, local.state, local.base);
      const now = readLocal(this.key);
      if (now) writeLocal(this.key, { state: now.state, base, unsent: JSON.stringify(now.state) !== JSON.stringify(local.state) });
      return base;
    }
    return local?.base ?? 0;
  }

  /** The photo is being deleted: nothing more is sent, also not a save that was waiting or due again. */
  stop() {
    this.blocked = true;
    setSave(this.key, undefined);
  }

  save(state: EditState) {
    const local = readLocal(this.key);
    if (local && JSON.stringify(local.state) === JSON.stringify(state)) return;
    writeLocal(this.key, { state, base: local?.base ?? 0, unsent: true });
    void this.send();
  }

  /** Sends what is waiting, if anything. */
  async send() {
    // Whoever is sending goes on until nothing is left, so this change goes too
    if (sending.has(this.key) || this.blocked || !readLocal(this.key)?.unsent) return;
    sending.add(this.key);
    // A save that failed stays "not saved yet" until it is
    if (!this.failed) setSave(this.key, "saving");
    try {
      for (let local = readLocal(this.key); local?.unsent; local = readLocal(this.key)) {
        const sent = JSON.stringify(local.state);
        const base = await putEdit(this.imageId, local.state, local.base);
        const now = readLocal(this.key);
        if (!now) return; // Deleted meanwhile
        writeLocal(this.key, { state: now.state, base, unsent: JSON.stringify(now.state) !== sent });
      }
      this.failed = false;
      setSave(this.key, undefined);
    } catch (err) {
      this.failed = true;
      setSave(this.key, undefined);
      if (!(err instanceof ApiError) || err.status >= 500 || err.status === 0) {
        // Offline or the server restarting: tried again shortly, and with the next change
        this.retryLater();
        return;
      }
      if (err.status === 404) {
        // The photo is gone (deleted here or elsewhere): nothing to save it to, so it isn't tried again
        this.stop();
      } else if (err.code === "edit_conflict") {
        this.blocked = true;
        this.onProblem("This photo was changed in another window. Reload the page to continue from there.");
      } else if (err.status === 413 || err.status === 422) {
        this.blocked = true;
        this.onProblem(`These edits can't be saved on the server. ${err.message}`);
      }
      else this.retryLater();
    } finally {
      sending.delete(this.key);
    }
  }
}

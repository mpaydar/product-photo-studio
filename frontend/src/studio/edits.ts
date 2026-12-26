import { fingerprint } from "./tap";
import { edit, newEditState, readEditState, type EditState } from "../editor/editState";
import { lastSize, withSize } from "./saving";
import { ApiError } from "../lib/http";
import { setSave } from "./saves";
import { getEdit, putEdit, type Saved } from "./server";
import { pause } from "./wake";
import { mergeCovers } from "./mergeCovers";

/** Said once when the photo was also changed on another device or in another window. */
export const COMBINED = "This photo was also changed on another device. What was hidden in either place stays hidden; the rest is as it is here.";
export const KEPT_HERE = "This photo was also changed on another device. It is kept as it is here.";
export const RETAKEN = "This photo was retaken on another device, so the new photo shows. Changes made here to the old one aren't kept.";

/** The same look, whatever order its fields were written in (a met look is built field by field). */
const canonical = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(canonical) : v && typeof v === "object"
    ? Object.fromEntries(Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])]))
    : v;
const same = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const FULL = { x: 0, y: 0, width: 1, height: 1 };

/**
 * Never a lower version than one already saved: the server refuses a save that goes down (it would let an older app
 * drop hidden parts). Undo of the first cover, mosaic or Straight edge stroke goes back to a lower one, so it is
 * raised again, with an empty covers list. The base revision still proves this device saw the latest edit.
 */
export function atLeast(state: EditState, version: number): EditState {
  if (state.version >= version) return state;
  return readEditState({ ...state, version, covers: state.covers ?? [] });
}
/** Two looks met: the result keeps the higher version of the two. The server's own look, taken whole, stays as it is. */
const kept = (met: { state: EditState; note?: string } | undefined, here: EditState, server: EditState) =>
  met && (same(met.state, server) ? met : { ...met, state: atLeast(met.state, Math.max(here.version, server.version)) });

/** Said when the password gate signs the seller out (a long idle): kept here and sent after they sign in again. */
export const SIGNED_OUT = "You were signed out. Reload the page to sign in again; your changes are kept on this device.";
/** Said when the server refuses a save that would lose hidden parts: never tried again by itself. */
export const COVERS_LOST = "Couldn't save this change. Reload the photo to continue.";

/**
 * An edit with nothing in it that hides or shows part of the photo, or changes its light: the start look, as the
 * editor's old autosave left it in some browsers before the server's edit came in. Such a copy is never a change.
 */
export function isPlainLook(s: EditState): boolean {
  return same(s.crop, FULL) && s.orient.rotate === 0 && !s.orient.flip && s.brush.length === 0 && !(s.covers?.length) && s.texts.length === 0
    && s.adjust.brightness === 0 && s.adjust.contrast === 0;
}

/**
 * Two crops of the same photo: what both show. Undefined when that's empty, or when the photo is turned differently
 * (crops are of the turned photo, so they don't compare): only the seller can choose then.
 */
function bothShow(a: EditState, b: EditState): EditState["crop"] | undefined {
  if (same(a.crop, b.crop)) return a.crop;
  if (!same(a.orient, b.orient)) return undefined;
  const x = Math.max(a.crop.x, b.crop.x), y = Math.max(a.crop.y, b.crop.y);
  const r = Math.min(a.crop.x + a.crop.width, b.crop.x + b.crop.width), bottom = Math.min(a.crop.y + a.crop.height, b.crop.y + b.crop.height);
  return r - x > 0.01 && bottom - y > 0.01 ? { x, y, width: r - x, height: bottom - y } : undefined;
}

/**
 * An editor changed on screen while the server's edit came in: `opened` is what it opened with. What the seller
 * changed since then is kept; everything else is the server's. Neither side's hidden parts, erased strokes or Tap
 * erases (they live in the cutout version) are lost, and where both cropped, only what both crops show is shown.
 * Undefined when it can't be done without showing something: too many hidden parts, crops with nothing in common or
 * on a differently turned photo, or two new cutout versions. The caller holds Save and asks.
 */
export function meetSince(opened: EditState, here: EditState, server: EditState): { state: EditState; note?: string } | undefined {
  return kept(meetSinceAny(opened, here, server), here, server);
}
function meetSinceAny(opened: EditState, here: EditState, server: EditState): { state: EditState; note?: string } | undefined {
  if (here.source.originalRevision !== server.source.originalRevision) return { state: server, note: RETAKEN };
  if (same(here, opened)) return { state: server };
  const covers = mergeCovers(here.covers, server.covers);
  if (!covers) return undefined;
  const changed = (k: keyof EditState) => !same(here[k], opened[k]);
  const out = { ...server } as Record<string, unknown>;
  for (const k of Object.keys({ ...here, ...server }) as (keyof EditState)[]) {
    if (k === "covers" || k === "brush" || k === "crop" || k === "orient" || k === "source" || k === "version") continue;
    if (changed(k)) out[k] = here[k];
  }
  // Strokes painted here since opening go on top of the server's
  const added = here.brush.length >= opened.brush.length && same(here.brush.slice(0, opened.brush.length), opened.brush)
    ? here.brush.slice(opened.brush.length) : here.brush;
  const brush = changed("brush") ? [...server.brush, ...added] : server.brush;
  // The cutout version holds Tap erases: the server's, unless a new one was made here (and not there too)
  // Gone from the server's since opening: retaken elsewhere, so one made here is of the photo before
  const cutGone = opened.source.cutoutRevision !== null && server.source.cutoutRevision === null;
  const cutHere = !cutGone && here.source.cutoutRevision !== opened.source.cutoutRevision;
  const cutThere = server.source.cutoutRevision !== opened.source.cutoutRevision;
  if (cutHere && cutThere && here.source.cutoutRevision !== server.source.cutoutRevision) return undefined;
  const source = {
    ...(cutHere ? here.source : server.source),
    removeBackground: here.source.removeBackground !== opened.source.removeBackground ? here.source.removeBackground : server.source.removeBackground,
  };
  // Turned or cropped on either: the crop must mean the same on both, or it's asked
  const orient = changed("orient") ? here.orient : server.orient;
  let crop = server.crop;
  if (changed("crop") || changed("orient")) {
    const theirsMoved = !same(server.crop, opened.crop) || !same(server.orient, opened.orient);
    if (!theirsMoved) crop = here.crop;
    else {
      const both = bothShow({ ...here, orient }, server);
      if (!both) return undefined;
      crop = both;
    }
  }
  const state = readEditState({ ...out, source, orient, brush, crop, covers, version: Math.max(here.version, server.version) });
  if (same(state, server)) return { state: server };
  return { state, note: same(state, here) ? KEPT_HERE : COMBINED };
}

/**
 * This device's unsent edit and a newer one from the server, with no record of what they both started from. What was
 * hidden in either stays hidden (mergeCovers), strokes from both are kept, the newer cutout version (with its Tap
 * erases) is used, and only what both crops show; everything else stays as it is here, and the seller is told. Across
 * a retake the hidden parts don't fit the new pixels, so the server's photo wins, as a retake does. Undefined when
 * that can't be done without showing something: the caller must not save over either.
 */
export function meetEdits(here: EditState, server: EditState, cut?: number | null): { state: EditState; note?: string } | undefined {
  return kept(meetAny(here, server, cut), here, server);
}
/** Another cutout than the server's edit had: a tap, an edge or its Undo, so a change even on a plain look. */
const cutChanged = (here: EditState, cut?: number | null) => cut !== undefined && here.source.cutoutRevision !== cut;
function meetAny(here: EditState, server: EditState, cut?: number | null): { state: EditState; note?: string } | undefined {
  if (same(here, server)) return { state: server };
  if (here.source.originalRevision !== server.source.originalRevision) return { state: server, note: RETAKEN };
  // Today's start look, left unsent by the old autosave: never a change
  if (isPlainLook(here) && !cutChanged(here, cut)) return { state: server };
  const covers = mergeCovers(here.covers, server.covers);
  if (!covers) return undefined;
  const crop = bothShow(here, server);
  if (!crop) return undefined;
  const brush = [...server.brush.filter((s) => !here.brush.some((h) => same(h, s))), ...here.brush];
  // The server's edit has none after a retake elsewhere: the one here may be of the photo before, so the photo's own comes in
  // Changed on one side only since `cut`, such as undone: that side's. On both, or not known: the newer one
  const newer = server.source.cutoutRevision === null || here.source.cutoutRevision === cut ? server.source.cutoutRevision
    : server.source.cutoutRevision === cut ? here.source.cutoutRevision : (here.source.cutoutRevision ?? 0) >= (server.source.cutoutRevision ?? 0) ? here.source.cutoutRevision : server.source.cutoutRevision;
  const state = readEditState({ ...here, covers, crop, brush, source: { ...here.source, cutoutRevision: newer } });
  if (same(state, here)) return { state: here, note: KEPT_HERE };
  return { state, note: COMBINED };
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
  /** Fingerprints of the last edits sent without an answer yet: found on the server, they aren't another device's. */
  sent?: string[];
  /** While unsent: the cutout of the server's edit at `base`, so it's known which side changed it since. */
  cut?: number | null;
}
/** The cutout the server's edit had at this copy's `base`. Undefined when there was none, or it isn't known. */
const cutAt = (local?: LocalEdit) => (!local || local.base === 0 ? undefined : local.unsent ? local.cut : local.state.source.cutoutRevision);

const printOf = (state: EditState) => fingerprint(JSON.stringify(state));
/** The server has the edit this browser sent, but its answer never came, for example because the page was closed. */
const isOwn = (local: LocalEdit, server: EditState) => local.unsent && Boolean(local.sent?.includes(printOf(server)));
const SENT_KEPT = 5;
const withSent = (local: LocalEdit): LocalEdit => {
  const print = printOf(local.state);
  return { ...local, sent: [...(local.sent ?? []).filter((p) => p !== print), print].slice(-SENT_KEPT) };
};

const storageKey = (key: string) => `studio.edit.${key}`;

/** Edits this browser couldn't keep, as text like the stored ones: they live as long as the page, and are sent from here. */
const unkept = new Map<string, string>();

function readLocal(key: string): LocalEdit | undefined {
  try {
    const saved = JSON.parse(unkept.get(key) ?? localStorage.getItem(storageKey(key)) ?? "null");
    return saved ? {
      state: readEditState(saved.state), base: Number(saved.base) || 0, unsent: saved.unsent === true,
      ...(Array.isArray(saved.sent) && { sent: saved.sent }), ...(saved.cut !== undefined && { cut: saved.cut }),
    } : undefined;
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
  if (local) writeLocal(key, { state: local.state, base: 0, unsent: true });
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

type TellOther = (key: string, cutouts?: { from: number; to: number }) => void;
let otherOriginal: TellOther = () => {};
/**
 * Who is told when a save shows that the photo here is another original than the server's. With `cutouts`, the
 * server's edit only had another cutout: whether it's of another original is still to be found out.
 */
export const onOtherOriginal = (tell: TellOther) => void (otherOriginal = tell);
const otherCutout = (key: string, from?: number | null, to?: number | null) => from && to && from !== to && otherOriginal(key, { from, to });

/** Saves one photo's edits. One request at a time; changes made meanwhile are sent afterwards. */
export class EditSaver {
  private blocked = false;
  private failed = false;
  private readonly key: string;
  private readonly imageId: string;
  private readonly onProblem: (message: string) => void;
  /**
   * The stored edit this editor's look came from. Another tab of this browser saving since is never written over:
   * with no change here its edit is taken whole; with one, they meet (meetSince).
   */
  private seen?: EditState;
  /** Another tab's edit came in: `whole` when nothing had changed here. */
  onMet?: (state: EditState, whole: boolean, note?: string) => void;

  constructor(key: string, imageId: string, onProblem: (message: string) => void) {
    this.key = key;
    this.imageId = imageId;
    this.onProblem = onProblem;
    this.seen = readLocal(key)?.state;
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
      this.seen = local?.state;
      if (revision === (local?.base ?? 0)) {
        void this.send();
        return { failed: false };
      }
      if (state === null) return { failed: false };
      const newer = readEditState(state);
      if (local && isOwn(local, newer)) {
        // Only what was changed here after it is left to send, such as an Undo
        const unsent = !same(local.state, newer);
        writeLocal(this.key, { state: local.state, base: revision, unsent, ...(unsent && { cut: newer.source.cutoutRevision }) });
        void this.send();
        return { failed: false };
      }
      // Changed here too, and not sent yet: never one side dropped in silence
      if (local?.unsent && (!isPlainLook(local.state) || cutChanged(local.state, cutAt(local))) && JSON.stringify(local.state) !== JSON.stringify(newer)) {
        const met = meetEdits(local.state, newer, cutAt(local));
        // Too many hidden parts to keep both: nothing is saved over either until the seller has looked
        if (!met) return { failed: true };
        writeLocal(this.key, { state: met.state, base: revision, unsent: true, cut: newer.source.cutoutRevision });
        this.seen = met.state;
        otherCutout(this.key, local.state.source.cutoutRevision, met.state.source.cutoutRevision);
        void this.send();
        return { state: met.state, server: newer, note: met.note, failed: false };
      }
      writeLocal(this.key, { state: newer, base: revision, unsent: false });
      this.seen = newer;
      otherCutout(this.key, local?.state.source.cutoutRevision, newer.source.cutoutRevision);
      return { state: newer, server: newer, failed: false };
    } catch (err) {
      // A server without saved edits (404) has none to miss; offline with this browser's copy: that copy is used
      this.seen = readLocal(this.key)?.state;
      if (err instanceof ApiError && err.status === 404) return { failed: false };
      return { failed: !hadLocal || !readLocal(this.key) };
    }
  }

  private conflicts = 0;
  /** A save refused as out of date: the server's copy and this one meet. False when they can't, or after 3 in a row. */
  private async meetConflict(): Promise<boolean> {
    if (++this.conflicts > 3 || this.retired) return false;
    try {
      const { revision, state } = await getEdit(this.imageId);
      const local = readLocal(this.key);
      if (!local || !state || this.retired) return false;
      const server = readEditState(state);
      const met = isOwn(local, server) ? { state: local.state } : meetEdits(local.state, server, cutAt(local));
      if (!met) return false;
      const unsent = !same(met.state, server);
      writeLocal(this.key, { state: met.state, base: revision, unsent, ...(unsent && { cut: server.source.cutoutRevision }) });
      this.seen = met.state;
      this.onMet?.(met.state, same(met.state, server), met.note);
      otherCutout(this.key, local.state.source.cutoutRevision, met.state.source.cutoutRevision);
      return true;
    } catch {
      return false;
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
      writeLocal(this.key, withSent(local));
      return this.saved(local.state, await putEdit(this.imageId, local.state, local.base));
    }
    return local?.base ?? 0;
  }

  /** Cutouts of another original, with what the server put in their place: the editor may still show them. */
  private readonly corrected = new Map<number | null, Exclude<Saved, number>["source"]>();
  private right(state: EditState): EditState {
    const own = this.corrected.get(state.source.cutoutRevision);
    return own ? { ...state, source: { ...state.source, ...own } } : state;
  }
  /** Notes what the server answered for `sent`. Gives the new revision. */
  private saved(sent: EditState, answer: Saved): number {
    const other = typeof answer !== "number", base = other ? answer.revision : answer;
    if (other) this.corrected.set(sent.source.cutoutRevision, answer.source);
    const now = readLocal(this.key);
    if (now) {
      const state = this.right(now.state);
      if (this.seen && same(this.seen, now.state)) this.seen = state;
      const there = this.right(sent), unsent = !same(state, there);
      writeLocal(this.key, { state, base, unsent, ...(unsent && { cut: there.source.cutoutRevision }) });
    }
    if (other) otherOriginal(this.key);
    return base;
  }

  private retired = false;
  /**
   * The photo was retaken, or that was undone: this editor still shows the other picture and saves once more as it
   * closes, which would put that picture's hidden parts and strokes on this one.
   */
  retire() {
    this.retired = true;
  }

  /** The photo is being deleted: nothing more is sent, also not a save that was waiting or due again. */
  stop() {
    this.blocked = true;
    setSave(this.key, undefined);
  }

  save(shown: EditState) {
    // Retired first (a retake or its Undo wrote the new copy here): nothing of the old picture is saved over it
    if (this.retired || this.blocked) return;
    const local = readLocal(this.key);
    // What was already here (and so on the server, or about to be) sets the lowest version this save may have
    const state = this.right(local ? atLeast(shown, local.state.version) : shown);
    if (local && same(local.state, state)) {
      this.seen = local.state;
      return;
    }
    // Another tab saved this photo since this editor's look came from storage: never written over in silence
    if (local && !same(local.state, this.seen ?? startState())) {
      const from = this.seen ?? startState();
      if (same(shown, from)) {
        this.seen = local.state;
        this.onMet?.(local.state, true);
        return;
      }
      const met = meetSince(from, shown, local.state);
      if (!met) {
        this.blocked = true;
        this.onProblem("This photo was changed in another tab. Reload the page to continue from there.");
        return;
      }
      writeLocal(this.key, { state: met.state, base: local.base, unsent: true, sent: local.sent, cut: cutAt(local) });
      this.seen = met.state;
      this.onMet?.(met.state, false, met.note);
      void this.send();
      return;
    }
    writeLocal(this.key, { state, base: local?.base ?? 0, unsent: true, sent: local?.sent, cut: cutAt(local) });
    this.seen = state;
    void this.send();
  }


  /** Sends what is waiting, if anything. */
  async send() {
    // Whoever is sending goes on until nothing is left, so this change goes too
    if (sending.has(this.key) || this.blocked || this.retired || !readLocal(this.key)?.unsent) return;
    sending.add(this.key);
    let again = false;
    // A save that failed stays "not saved yet" until it is
    if (!this.failed) setSave(this.key, "saving");
    try {
      for (let local = readLocal(this.key); local?.unsent; local = readLocal(this.key)) {
        writeLocal(this.key, withSent(local));
        const answer = await putEdit(this.imageId, local.state, local.base);
        // Retaken meanwhile: the new photo's copy is the retake's, never touched from here
        if (this.retired) return;
        if (!readLocal(this.key)) return; // Deleted meanwhile
        this.saved(local.state, answer);
      }
      this.failed = false;
      this.conflicts = 0;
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
        // Saved elsewhere since: met with the server's copy and sent again (a few times at most, never a loop)
        if (await this.meetConflict()) {
          again = true;
          return;
        }
        this.blocked = true;
        this.onProblem("This photo was changed in another window. Reload the page to continue from there.");
      } else if (err.status === 401 || err.status === 403) {
        // The copy here stays unsent, so it goes once the page is reloaded and signed in
        this.blocked = true;
        this.onProblem(SIGNED_OUT);
      } else if (err.status === 413 || err.status === 422) {
        this.blocked = true;
        this.onProblem(`These edits can't be saved on the server. ${err.message}`);
      } else if (err.status === 409 || err.code === "covers_would_be_lost") {
        // Sending it again would be refused again: said once, never in a loop
        this.blocked = true;
        this.onProblem(COVERS_LOST);
      } else if (err.status === 408 || err.status === 429) this.retryLater();
      else {
        // Any other refusal would be refused again too
        this.blocked = true;
        this.onProblem(`These edits can't be saved on the server. ${err.message}`);
      }
    } finally {
      sending.delete(this.key);
      // After the meet: sent again from the top, as its own save
      if (again) void this.send();
    }
  }
}

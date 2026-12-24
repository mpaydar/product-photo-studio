import { edit, newEditState, readEditState, type EditState } from "../editor/editState";
import { lastSize, withSize } from "./saving";
import { ApiError } from "../lib/http";
import { setSave } from "./saves";
import { getEdit, putEdit } from "./server";
import { pause } from "./wake";
import { mergeCovers } from "./mergeCovers";
import { fits, isRetaken } from "./picture";
import { sortOut } from "./samePicture";
import { showsMore } from "./shownPart";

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
/** Saved with a raised version it's still the same look. */
const sameLook = (a: EditState, b: EditState) => same(atLeast(a, b.version), atLeast(b, a.version));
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

/** A plain look that also has no cutout version the server's edit doesn't: one made by Tap is a change. */
const isStartLook = (here: EditState, server: EditState) =>
  isPlainLook(here) && (here.source.cutoutRevision === null || here.source.cutoutRevision === server.source.cutoutRevision);

/**
 * Two crops of the same photo: what both show. Undefined when that's empty, or when the photo is turned differently
 * (crops are of the turned photo, so they don't compare): only the seller can choose then.
 */
function bothShow(a: EditState, b: EditState): EditState["crop"] | undefined {
  if (!same(a.orient, b.orient)) return same(a.crop, FULL) && same(b.crop, FULL) ? a.crop : undefined;
  if (same(a.crop, b.crop)) return a.crop;
  const x = Math.max(a.crop.x, b.crop.x), y = Math.max(a.crop.y, b.crop.y);
  const r = Math.min(a.crop.x + a.crop.width, b.crop.x + b.crop.width), bottom = Math.min(a.crop.y + a.crop.height, b.crop.y + b.crop.height);
  return r - x > 0.01 && bottom - y > 0.01 ? { x, y, width: r - x, height: bottom - y } : undefined;
}

const restores = (strokes: EditState["brush"]) => strokes.some((s) => s.mode === "restore");

/**
 * The strokes of both: what they share first, then what each erased. Undefined when either brought a part back that
 * the other didn't: painted over the other's it could show what was erased there, or it was undone there.
 */
function bothStrokes(here: EditState["brush"], server: EditState["brush"]): EditState["brush"] | undefined {
  let n = 0;
  while (n < here.length && n < server.length && same(here[n], server[n])) n++;
  const [mine, theirs] = [here.slice(n), server.slice(n)];
  if (restores(mine) || restores(theirs)) return undefined;
  return [...server, ...mine.filter((s) => !theirs.some((t) => same(t, s)))];
}

/**
 * An editor changed on screen while the server's edit came in: `opened` is what it opened with. What the seller
 * changed since then is kept; everything else is the server's. Neither side's hidden parts, erased strokes or Tap
 * erases (they live in the cutout version) are lost, and where both cropped, only what both crops show is shown.
 * Undefined when it can't be done without showing something: too many hidden parts, crops with nothing in common or
 * on a differently turned photo, two new cutout versions, or a part brought back on one that could show what was
 * erased on the other. The caller holds Save and asks.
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
  const brushThere = !same(server.brush, opened.brush);
  const brush = !changed("brush") ? server.brush : brushThere ? [...server.brush, ...added] : here.brush;
  // The cutout version holds Tap erases: the server's, unless a new one was made here (and not there too)
  const cutHere = here.source.cutoutRevision !== opened.source.cutoutRevision;
  const cutThere = server.source.cutoutRevision !== opened.source.cutoutRevision;
  if (cutHere && cutThere && here.source.cutoutRevision !== server.source.cutoutRevision) return undefined;
  // A part brought back on one is never painted over what was erased on the other since
  const theirs = same(server.brush.slice(0, opened.brush.length), opened.brush) ? server.brush.slice(opened.brush.length) : server.brush;
  if (changed("brush") && restores(added) && (cutThere || brushThere)) return undefined;
  if (cutHere && brushThere && restores(theirs)) return undefined;
  // One brought back before, and undone here: the server's strokes still have it
  if (brushThere && opened.brush.some((s) => s.mode === "restore" && !here.brush.some((h) => same(h, s)))) return undefined;
  // The original photo shown on one, and more erased on the other since
  const original = (s: EditState) => !s.source.removeBackground && opened.source.removeBackground;
  if ((original(here) && (cutThere || brushThere)) || (original(server) && (cutHere || changed("brush")))) return undefined;
  // One has another cutout version or a part brought back, and the other hid something in another way (background taken
  // away, a stroke undone): it could show in this one's version. The same new cutout on both is no difference
  const newCut = !same(here.source, server.source);
  const undid = (s: EditState) => !same(s.brush.slice(0, opened.brush.length), opened.brush);
  const switched = (s: EditState) => s.source.removeBackground !== opened.source.removeBackground;
  const clash = (cut: boolean, strokes: EditState["brush"], other: EditState) =>
    ((cut && newCut) || restores(strokes)) && (switched(other) || undid(other));
  if (clash(cutHere, added, server) || clash(cutThere, theirs, here)) return undefined;
  // Cropped away AND erased when it opened: if one shows more of the photo and the other erased less, it would show
  const erasedLess = (cut: boolean, strokes: EditState["brush"], s: EditState) => (cut && newCut) || restores(strokes) || undid(s) || original(s);
  if ((showsMore(here, opened) && erasedLess(cutThere, theirs, server)) || (showsMore(server, opened) && erasedLess(cutHere, added, here))) return undefined;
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
      const both = bothShow(here, server);
      if (!both) return undefined;
      crop = both;
    }
  }
  const state = readEditState({ ...out, source, orient, brush, crop, covers, version: Math.max(here.version, server.version) });
  // More strokes than an edit can hold: the last ones would be left out, and what they erased would show
  if (state.brush.length < brush.length) return undefined;
  if (same(state, server)) return { state: server };
  return { state, note: same(state, here) ? KEPT_HERE : COMBINED };
}

/**
 * This device's unsent edit and a newer one from the server, with no record of what they both started from. What was
 * hidden in either stays hidden (mergeCovers), what either erased stays erased, and only what both crops show is
 * shown; everything else stays as it is here, and the seller is told. Across a retake the hidden parts don't fit the
 * new pixels, so the server's photo wins, as a retake does. Undefined when that can't be done without showing
 * something: the caller must not save over either. That includes two different cutout versions: Tap erases live in
 * them, and the numbers don't tell whether one was made from the other.
 */
export function meetEdits(here: EditState, server: EditState): { state: EditState; note?: string } | undefined {
  return kept(meetAny(here, server), here, server);
}
function meetAny(here: EditState, server: EditState): { state: EditState; note?: string } | undefined {
  if (same(here, server)) return { state: server };
  if (here.source.originalRevision !== server.source.originalRevision) return { state: server, note: RETAKEN };
  const cuts = [here.source.cutoutRevision, server.source.cutoutRevision];
  // Today's start look, left unsent by the old autosave: never a change
  if (isStartLook(here, server)) return { state: server };
  if (cuts[0] !== cuts[1] && (cuts.every((c) => c !== null) || restores([...here.brush, ...server.brush]))) return undefined;
  const covers = mergeCovers(here.covers, server.covers);
  if (!covers) return undefined;
  const crop = bothShow(here, server);
  if (!crop) return undefined;
  const brush = bothStrokes(here.brush, server.brush);
  if (!brush) return undefined;
  // The background was removed on either: it stays away
  const source = { ...here.source, cutoutRevision: cuts[0] ?? cuts[1], removeBackground: here.source.removeBackground || server.source.removeBackground };
  const state = readEditState({ ...here, covers, crop, brush, source });
  if (state.brush.length < brush.length) return undefined;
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
  /** The server's number for the picture this look fits (picture.ts). Unknown in copies from before it was kept. */
  picture?: number;
  /**
   * The question the seller hasn't answered: this device's version, and the other one where it was shown. As long as
   * it's here, no file is made of the photo, also when the server can't be asked, and opening it asks again.
   */
  open?: { here: EditState; there?: EditState; /** The number of the picture it was asked on: void once the photo shows another. */ picture?: number } & AboutRetake & {
    /** The question is about `here` alone (HiddenParts). */
    alone?: true;
  };
}

/** What a question says besides its versions, also when it's asked again. */
interface AboutRetake {
  /** Nobody can tell whether `here` was made on the photo before a retake: the seller is told to check that it fits. */
  maybeRetaken?: true;
  /** One of them was made for an earlier picture, or may have been: read for serials again after the answer. */
  readAgain?: true;
}

/** One photo's two versions that can't be combined: this editor's, and the one from another device, window or tab. */
export interface Versions extends AboutRetake {
  kind: "versions";
  here: EditState;
  there: EditState;
  /** The server's revision `there` was read at, also when it's shown changed. Not set for another tab's version. */
  revision?: number;
  /** The number of the picture both are shown on. Another one when the seller answers: the photo was retaken again. */
  picture?: number;
}

/**
 * One look with hidden parts, on the photo's present picture, that may have been made for an earlier one (samePicture.ts):
 * are they in the right place?
 */
export interface HiddenParts {
  kind: "hiddenParts";
  state: EditState;
  revision?: number;
  picture?: number;
}

/** What only the seller can decide. Until then nothing is saved, and Save, Share and Copy wait. */
export type Question = Versions | HiddenParts;
export type Which = "here" | "there";
/** After an answer: the look to show, the versions to ask about again, or `reload` when it has to be looked at afresh. */
export type Kept = { again: Versions } | { again?: undefined; reload: true } | { again?: undefined; reload?: undefined; state: EditState; note?: string };

const storageKey = (key: string) => `studio.edit.${key}`;

/** Edits this browser couldn't keep, as text like the stored ones: they live as long as the page, and are sent from here. */
const unkept = new Map<string, string>();

function readLocal(key: string): LocalEdit | undefined {
  try {
    const saved = JSON.parse(unkept.get(key) ?? localStorage.getItem(storageKey(key)) ?? "null");
    if (!saved) return undefined;
    const numbered = (from: { picture?: unknown }) => typeof from.picture === "number" && { picture: from.picture };
    const open = saved.open && { here: readEditState(saved.open.here), ...(saved.open.there && { there: readEditState(saved.open.there) }), ...numbered(saved.open),
      ...(saved.open.maybeRetaken && { maybeRetaken: true as const }), ...(saved.open.readAgain && { readAgain: true as const }), ...(saved.open.alone && { alone: true as const }) };
    return { state: readEditState(saved.state), base: Number(saved.base) || 0, unsent: saved.unsent === true, ...numbered(saved), ...(open && { open }) };
  } catch {
    return undefined;
  }
}

/** An entry that doesn't name a `picture` or `open` keeps what's stored with the copy it replaces: its number, and a question still open. */
function writeLocal(key: string, edit: LocalEdit) {
  const now = "picture" in edit && "open" in edit ? undefined : readLocal(key);
  const text = JSON.stringify({ picture: now?.picture, open: now?.open, ...edit });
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
export function setSavedEdit(key: string, state: EditState, revision: number, unsent = false, picture?: number) {
  writeLocal(key, { state, base: revision, unsent, picture, open: undefined });
}

/** After a photo was uploaded again the server knows none of its edits. */
export function restartEdit(key: string) {
  const local = readLocal(key);
  if (local) writeLocal(key, { ...local, base: 0, unsent: true, picture: undefined, ...(local.open && { open: { ...local.open, picture: undefined } }) });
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

/** The copy here is a version the seller hasn't chosen yet: it never goes to the server before the answer. */
const asking = (local: LocalEdit | undefined) => !!local?.open?.readAgain && sameLook(local.open.here, local.state);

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
  /** Two versions that can't be combined: nothing more is saved until the seller chose one (keep). */
  onChoice?: (question: Question) => void;
  /** The photo shows another picture than this editor: nothing more is saved from it, and it has to start afresh. */
  onRetaken?: () => void;
  /** The number of the picture this editor shows; unknown on an older server. */
  private picture?: number;

  constructor(key: string, imageId: string, onProblem: (message: string) => void, picture?: number) {
    this.key = key;
    this.imageId = imageId;
    this.onProblem = onProblem;
    this.picture = picture;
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
   * editor already changed on screen, to meet it there too. `note`: what to tell the seller. `question`, with
   * `failed`: the edits could be read, but only the seller can decide.
   */
  /** `hadLocal`: whether this browser had its own copy when the editor opened; without one a failed load holds Save. */
  /**
   * `whole`: this browser's copy was of another picture, so `state` takes its place and nothing on screen is met with
   * it. `retaken`: the editor itself shows another picture and starts afresh (onRetaken). `waiting`: for the new
   * picture's cutout, then load again.
   */
  async load(hadLocal = true): Promise<{ state?: EditState; server?: EditState; note?: string; question?: Question; whole?: true; retaken?: true; waiting?: true; failed: boolean }> {
    try {
      const answer = await getEdit(this.imageId);
      const { revision, state, picture } = answer;
      if (this.picture !== undefined && picture !== undefined && this.picture !== picture) {
        this.gone();
        return { failed: true, retaken: true };
      }
      const dropped = this.dropOldQuestion(picture);
      // Before any revision or change is compared: a photo without a saved edit keeps revision 0 through a retake
      const sorted = await sortOut(this.imageId, answer, readLocal(this.key)).catch(() => undefined);
      if (!sorted) return { failed: true };
      this.picture ??= picture;
      this.older = picture === undefined;
      if (sorted.kind === "wait") return { failed: true, waiting: true };
      if (sorted.kind === "ask") return { failed: true, question: this.remember(sorted.question) };
      if (sorted.kind !== "fits") {
        // No edit, but a number (a retake undone on a photo first edited after it): the next save has to name it
        const taken = sorted.state ?? (revision > 0 ? startState() : undefined);
        // Another tab's copy goes, but not this screen's version, asked about on this very picture
        const before = readLocal(this.key), left = before?.open && !sameLook(before.open.here, before.state) ? before.open.here : undefined;
        if (left) {
          const there = taken ?? startState();
          writeLocal(this.key, { state: there, base: revision, unsent: sorted.kind === "save", picture });
          this.seen = there;
          return { failed: true, question: { kind: "versions", here: left, there, revision, picture } };
        }
        if (taken) writeLocal(this.key, { state: taken, base: revision, unsent: sorted.kind === "save", picture, open: undefined });
        else forgetEdit(this.key);
        this.seen = taken;
        void this.send();
        return { state: taken ?? startState(), whole: true, note: sorted.told ? RETAKEN : undefined, failed: false };
      }
      const asked = this.askedBefore(state === null ? undefined : readEditState(state), revision, picture);
      if (asked) return { failed: true, question: asked };
      const local = readLocal(this.key);
      // From before the number was kept, and it fits: it keeps it from now on
      if (local && local.picture === undefined && picture !== undefined) writeLocal(this.key, { ...local, picture });
      this.seen = local?.state;
      if (revision === (local?.base ?? 0)) {
        void this.send();
        // The copy here is the new picture's already (another tab); only the question was about the old one
        return dropped && local ? { state: local.state, whole: true, note: RETAKEN, failed: false } : { failed: false };
      }
      if (state === null) return { failed: false };
      const newer = readEditState(state);
      // Changed here too, and not sent yet: never one side dropped in silence
      if (local?.unsent && !isStartLook(local.state, newer) && JSON.stringify(local.state) !== JSON.stringify(newer)) {
        const met = meetEdits(local.state, newer);
        // Can't be combined: nothing is saved over either until the seller has chosen
        if (!met) {
          this.hold(local.state);
          return { failed: true, question: { kind: "versions", here: local.state, there: newer, revision, picture } };
        }
        writeLocal(this.key, { state: met.state, base: revision, unsent: true, picture });
        this.seen = met.state;
        void this.send();
        return { state: met.state, server: newer, note: met.note, failed: false };
      }
      writeLocal(this.key, { state: newer, base: revision, unsent: false, picture });
      this.seen = newer;
      return { state: newer, server: newer, failed: false };
    } catch (err) {
      // A server without saved edits (404) has none to miss; offline with this browser's copy: that copy is used
      const local = readLocal(this.key);
      this.seen = local?.state;
      if (err instanceof ApiError && err.status === 404) return { failed: false };
      // The photo list knows of a retake already: the old picture's copy never goes over the new one
      // Nor one nobody can place once the photo was retaken. Before any retake it opens; `put` asks before it's sent
      const fit = local && fits({ picture: local.picture, ...local.state.source }, this.picture);
      if (fit === "no" || (fit === "unsure" && this.picture)) return { failed: true };
      // With a question open, the other version is on the server
      return { failed: !hadLocal || !readLocal(this.key) || !!readLocal(this.key)?.open };
    }
  }

  /** A question asked on another picture than the photo shows now is void: neither version fits it. */
  private dropOldQuestion(picture: number | undefined): boolean {
    const local = readLocal(this.key);
    if (!local?.open || picture === undefined) return false;
    if (fits({ picture: local.open.picture, ...local.open.here.source }, picture) !== "no") return false;
    writeLocal(this.key, { ...local, open: undefined });
    return true;
  }

  /** Keeps the question for as long as the seller hasn't chosen (LocalEdit.open). */
  hold(shown: EditState, there?: EditState) {
    const local = readLocal(this.key);
    if (!local || this.retired) return;
    // The copy here is this version, not another tab's: it goes along with what changes on screen
    const own = local.open !== undefined && sameLook(local.open.here, local.state);
    const here = own ? atLeast(shown, local.state.version) : shown;
    writeLocal(this.key, { ...local, ...(own && { state: here }), open: { ...local.open, ...(there && { alone: undefined }), here, there: there ?? local.open?.there, picture: this.picture ?? local.open?.picture } });
  }

  /**
   * A question from sortOut, stored whole. Its looks are already on the present picture, and the copy here goes along:
   * left on the old one, it would pass for a third version and be offered as an answer. It isn't sent until answered.
   */
  private remember(asked: Question): Question {
    const before = readLocal(this.key), open = before?.open;
    const other = open && before && !sameLook(open.here, before.state);
    const { revision = 0, picture } = asked;
    const mine = asked.kind === "versions" ? asked.here : asked.state;
    // Another tab's copy can't be placed, but this screen's version was asked about on this very picture: that one counts
    const here = other ? open.here : mine;
    const there = asked.kind === "versions" ? asked.there : other ? mine : undefined;
    const about: AboutRetake = { ...((asked.kind === "versions" && asked.maybeRetaken) || open?.maybeRetaken ? { maybeRetaken: true } : {}), readAgain: true };
    writeLocal(this.key, { state: here, base: revision, unsent: true, picture, open: { here, picture, ...about, ...(there ? { there } : { alone: true }) } });
    this.seen = here;
    return there ? { kind: "versions", here, there, revision, picture, ...about } : { kind: "hiddenParts", state: here, revision, picture };
  }

  /**
   * The question left open before, if it still is one. Nothing for a photo retaken since, whose new picture wins; nor
   * when the copy here is this version itself and the server has a newer one, which load() meets with it anyway.
   */
  private askedBefore(server: EditState | undefined, revision: number, picture: number | undefined): Question | undefined {
    const local = readLocal(this.key);
    if (!local?.open) return undefined;
    const { here, there: shown, alone, maybeRetaken, readAgain } = local.open, own = sameLook(here, local.state);
    // Asked while the server didn't number pictures yet: nobody can tell for sure
    const on = { picture, ...(maybeRetaken && { maybeRetaken }), ...(readAgain && { readAgain }), ...(picture !== undefined && local.open.picture === undefined && { maybeRetaken: true as const, readAgain: true as const }) };
    // About an earlier picture's look: never combined in silence, also when the other device saved once more
    if (own && readAgain) {
      this.seen = local.state;
      if (revision === local.base && alone) return { kind: "hiddenParts", state: here, revision, picture };
      const there = revision === local.base ? shown : server;
      if (there && !sameLook(there, here)) return { kind: "versions", here, there, revision, ...on };
    }
    // An older server; else the numbers told already (dropOldQuestion)
    const retaken = picture === undefined && !!server && server.source.originalRevision !== here.source.originalRevision;
    // Kept, then Undo: the server got this version, and the other one is only here. Saved there once more since: that one
    // isn't named by a revision, so keep() asks about the newest too
    const other = shown ?? (!local.unsent && revision !== local.base ? server : undefined);
    if (!retaken && own && other && !sameLook(other, here) && (revision === local.base || !local.unsent)) {
      this.seen = local.state;
      return { kind: "versions", here, there: other, ...((revision === local.base || !shown) && { revision }), ...on };
    }
    if (own || retaken) {
      writeLocal(this.key, { ...local, open: undefined });
      return undefined;
    }
    // Another tab's version, or what became of it on the server since
    const newer = server && !local.unsent && revision !== local.base;
    if (newer) writeLocal(this.key, { state: server, base: revision, unsent: false, picture });
    const there = newer ? server : local.state;
    this.seen = there;
    return { kind: "versions", here, there, ...(newer && { revision }), ...on };
  }

  /**
   * The seller chose: `chosen` is saved as the newest, whatever the other one has. Answers the look to show (after a
   * retake elsewhere the new photo's), or the versions to ask about again when the photo was changed once more
   * meanwhile. Throws when the server can't be asked.
   */
  async keep(asked: Question, chosen: EditState): Promise<Kept> {
    const { revision, state, picture } = await getEdit(this.imageId);
    const server = state === null ? undefined : readEditState(state);
    const local = readLocal(this.key);
    if (this.retired) throw new Error("This photo was retaken. Reload the page to continue with the new photo.");
    // Retaken again since it was asked: what was chosen was looked at on another picture
    const looked = asked.picture ?? this.picture;
    if (looked !== undefined && picture !== undefined && looked !== picture) {
      this.gone();
      return { reload: true };
    }
    if (asked.kind === "hiddenParts") {
      // Changed since, here in another tab or on the server: looked at afresh
      if (revision !== asked.revision || (local && !local.unsent && local.base === revision && local.picture === picture)) return { reload: true };
      const saved = atLeast(chosen, Math.max(asked.state.version, server?.version ?? 0));
      writeLocal(this.key, { state: saved, base: revision, unsent: true, picture, open: undefined });
      this.seen = saved;
      this.blocked = false;
      this.conflicts = 0;
      void this.send();
      return { state: saved };
    }
    // An older server doesn't number pictures
    if (picture === undefined && server && server.source.originalRevision !== chosen.source.originalRevision) {
      writeLocal(this.key, { state: server, base: revision, unsent: false, open: undefined });
      this.seen = server;
      this.blocked = false;
      return { state: server, note: RETAKEN };
    }
    const { here, there } = asked;
    const known = (s: EditState) => [here, there, chosen].some((v) => sameLook(v, s));
    // This version itself, with the steps made while it was asked (hold), is no other change
    const own = local?.open !== undefined && sameLook(local.open.here, local.state);
    if (local && !own && !known(local.state)) return { again: { ...asked, here: chosen, there: local.state } };
    if (server && revision !== local?.base && revision !== asked.revision && !known(server)) return { again: { ...asked, here: chosen, there: server, revision } };
    const kept = atLeast(chosen, Math.max(here.version, there.version, server?.version ?? 0));
    writeLocal(this.key, { state: kept, base: revision, unsent: !server || !same(kept, server), picture, open: undefined });
    this.seen = kept;
    this.blocked = false;
    this.conflicts = 0;
    void this.send();
    return { state: chosen };
  }

  private conflicts = 0;
  /** A save refused as out of date: the server's copy and this one meet. False when they can't, or after 3 in a row. */
  private async meetConflict(): Promise<boolean | "asked"> {
    if (++this.conflicts > 3 || this.retired) return false;
    try {
      const answer = await getEdit(this.imageId);
      const { revision, state, picture } = answer;
      const sorted = await sortOut(this.imageId, answer, readLocal(this.key));
      const local = readLocal(this.key);
      if (!local || this.retired) return false;
      if ((this.picture !== undefined && picture !== undefined && this.picture !== picture) || sorted.kind === "theirs" || sorted.kind === "wait" || (sorted.kind === "save" && sorted.told)) {
        this.gone();
        return "asked";
      }
      if (sorted.kind === "ask") {
        const question = this.remember(sorted.question);
        if (!this.onChoice) return false;
        this.blocked = true;
        this.onChoice(question);
        return "asked";
      }
      if (sorted.kind === "save") {
        writeLocal(this.key, { ...local, base: revision, unsent: true, picture });
        return true;
      }
      if (!state) {
        // Nothing there to meet. An older server doesn't say whether it's still the same picture
        if (picture === undefined) return false;
        writeLocal(this.key, { ...local, base: revision, unsent: true, picture });
        return true;
      }
      const server = readEditState(state);
      const met = meetEdits(local.state, server);
      if (!met) {
        this.picture ??= picture;
        // Also from Home, where nobody can be asked: known there, and asked when the photo is opened. A question open
        // already has a version that is nowhere else
        if (!local.open) this.hold(local.state);
        if (!this.onChoice) return false;
        this.blocked = true;
        this.onChoice({ kind: "versions", here: local.state, there: server, revision, picture });
        return "asked";
      }
      writeLocal(this.key, { state: met.state, base: revision, unsent: !same(met.state, server), picture });
      this.seen = met.state;
      this.onMet?.(met.state, same(met.state, server), met.note);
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
    const local = readLocal(this.key);
    if (this.blocked || asking(local)) throw new ApiError("This photo was changed in another window. Reload the page, then retake.", 409, { code: "edit_conflict" });
    if (local?.unsent) {
      const base = await this.put(local).catch((err) => {
        if (isRetaken(err)) this.gone();
        throw err;
      });
      const now = readLocal(this.key);
      if (now) writeLocal(this.key, { state: now.state, base, unsent: JSON.stringify(now.state) !== JSON.stringify(local.state) });
      return base;
    }
    return local?.base ?? 0;
  }

  /**
   * With the number of the picture it was made for: the server refuses it for another one. A copy from before numbers
   * were kept is placed first, as the server would take it: a photo without a saved edit keeps revision 0 through a retake.
   */
  private async put({ state, base, picture }: LocalEdit): Promise<number> {
    if (picture !== undefined) return putEdit(this.imageId, state, base, picture);
    if (this.older) return putEdit(this.imageId, state, base);
    const answer = await getEdit(this.imageId);
    if (answer.picture === undefined) {
      this.older = true;
      return putEdit(this.imageId, state, base);
    }
    const sorted = await sortOut(this.imageId, answer, { state, base, unsent: true });
    // Refused here as the server refuses a numbered one: sorted out in one place (meetConflict)
    if (sorted.kind !== "fits") throw new ApiError("This photo was retaken.", 409, { code: "picture_changed" });
    const now = readLocal(this.key);
    if (now && now.picture === undefined) writeLocal(this.key, { ...now, picture: answer.picture });
    return putEdit(this.imageId, state, base, answer.picture);
  }
  /** The server doesn't number pictures. */
  private older = false;

  private retired = false;
  /**
   * The photo was retaken, or that was undone: this editor still shows the other picture and saves once more as it
   * closes, which would put that picture's hidden parts and strokes on this one.
   */
  retire() {
    this.retired = true;
  }

  /**
   * Retaken on another device, or in another tab. The copy here stays as it is, with its own number: opening the photo
   * tells the seller. Without an editor (sendUnsent) nothing more happens until then.
   */
  private gone() {
    if (this.retired) return;
    this.retired = true;
    setSave(this.key, undefined);
    this.onRetaken?.();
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
    // Another tab, or this page's list, has gone on to another picture
    if (local?.picture !== undefined && this.picture !== undefined && local.picture !== this.picture) return this.gone();
    // What was already here (and so on the server, or about to be) sets the lowest version this save may have
    const state = local ? atLeast(shown, local.state.version) : shown;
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
        this.hold(shown);
        if (this.onChoice) return this.onChoice({ kind: "versions", here: shown, there: local.state, picture: this.picture });
        this.onProblem("This photo was changed in another tab. Reload the page to continue from there.");
        return;
      }
      writeLocal(this.key, { state: met.state, base: local.base, unsent: true });
      this.seen = met.state;
      this.onMet?.(met.state, false, met.note);
      void this.send();
      return;
    }
    writeLocal(this.key, { state, base: local?.base ?? 0, unsent: true, ...(!local && { picture: this.picture }) });
    this.seen = state;
    void this.send();
  }


  /** Sends what is waiting, if anything. */
  async send() {
    // Whoever is sending goes on until nothing is left, so this change goes too
    if (sending.has(this.key) || this.blocked || this.retired || !readLocal(this.key)?.unsent || asking(readLocal(this.key))) return;
    sending.add(this.key);
    let again = false;
    // A save that failed stays "not saved yet" until it is
    if (!this.failed) setSave(this.key, "saving");
    try {
      for (let local = readLocal(this.key); local?.unsent && !asking(local); local = readLocal(this.key)) {
        const sent = JSON.stringify(local.state);
        const base = await this.put(local);
        // Retaken meanwhile: the new photo's copy is the retake's, never touched from here
        if (this.retired) return;
        const now = readLocal(this.key);
        if (!now) return; // Deleted meanwhile
        writeLocal(this.key, { state: now.state, base, unsent: JSON.stringify(now.state) !== sent });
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
      } else if (err.code === "edit_conflict" || isRetaken(err)) {
        // Retaken, or saved elsewhere since: met with the server's copy and sent again (a few times at most, never a loop)
        const met = await this.meetConflict();
        if (met) {
          again = met !== "asked";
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

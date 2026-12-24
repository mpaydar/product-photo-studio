import { useCallback, useEffect, useRef, useState } from "react";
import type { EditState } from "../editor/editState";
import { ApiError } from "../lib/http";
import {
  applyArea, checkAround, prepare, select, selectStatus,
  type Area, type Box, type Check, type Preparation, type Selection, type TapAction, type TapPoint,
} from "./select";
import { applyTapResult, isThin, removeRisk, riskier, SAME_STEP_MS, type RemoveRisk } from "./tap";

/** What is drawn over the photo. Masks are over the whole unturned photo. */
export interface Mark {
  mask: string;
  style: "remove" | "keep";
}

/** A thing found around the item, with a ring and a name tag. */
export interface Ring {
  box: Box;
  label: string;
}

/** What the tap message says, with the buttons it offers. */
export type TapNote =
  | { kind: "preparing"; slow: boolean; early: boolean }
  | { kind: "ready" }
  | { kind: "failed" }
  | { kind: "finding"; slow: boolean }
  | { kind: "removed"; more: boolean; less: boolean }
  | { kind: "added"; less: boolean }
  | { kind: "ask-add"; parts: number; more: boolean; less: boolean }
  | { kind: "ask-remove"; parts: number; more: boolean; less: boolean; risk: RemoveRisk }
  | { kind: "ask-erase"; things: number }
  | { kind: "erasing"; done: number; total: number }
  | { kind: "erased"; removed: string[]; skipped: string[] }
  | { kind: "only"; parts: number; more?: boolean; less?: boolean }
  | { kind: "tap-closer" }
  | { kind: "thin" }
  | { kind: "nothing" }
  | { kind: "busy" }
  | { kind: "offline" }
  | { kind: "problem"; message: string };

/** One answered selection and how it is shown or was applied. */
interface Chosen {
  action: TapAction;
  points: TapPoint[];
  selection: Selection;
  index: number;
  /** The edit before this tap: its strokes go with every size, and Less and More start from it. */
  before: EditState;
  /** Set once applied. */
  revision?: number;
  group?: string;
  at?: number;
}

type Flow =
  | { kind: "idle" }
  | { kind: "working" }
  | { kind: "applied"; chosen: Chosen }
  | { kind: "ask-add"; chosen: Chosen }
  /** Highlighted, waiting for Remove. Earlier taps of this question come first; More and Less change the last. */
  | {
      kind: "ask-remove"; chosen: Chosen; earlier: Chosen[];
      /** Asked in the middle of a removal: what is removed already, which stays on Cancel. */
      applied?: Chosen;
      /** The parts still to come once this one is answered. */
      rest?: Chosen[];
    }
  | { kind: "ask-erase"; found: Check[]; before: EditState }
  | { kind: "only"; points: TapPoint[]; chosen?: Chosen; before: EditState };

export interface Tap {
  /** Fractions of the unturned photo. */
  at: TapPoint;
  /** Visible in the cutout now: a tap there removes, a tap on a faint part brings back. */
  visible: boolean;
}

const POLL_MS = 1500;
const SLOW_PREP_MS = 20_000;
const SLOW_TAP_MS = 4000;
const CARD_DELAY_MS = 1500;

let groups = 0;
const nextGroup = () => `tap-${++groups}`;
const near = (a: TapPoint, b: TapPoint) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.04;
const boxDistance = (a: Box, b: Box) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.width - b.width) + Math.abs(a.height - b.height);

const storageKey = (key: string) => `studio.check.${key}`;
/** "asked" once the line or card was shown, so neither comes back by itself. */
function checkDone(key: string): boolean {
  try {
    return localStorage.getItem(storageKey(key)) === "done";
  } catch {
    return false;
  }
}
/** A retaken photo is a new photo to check: "Is this your item?" comes back. */
export function forgetCheck(key: string) {
  try {
    localStorage.removeItem(storageKey(key));
    localStorage.removeItem(confirmedKey(key));
  } catch {
    // Nothing stored
  }
}
/**
 * "Is this your item?" answered (Yes, Tap your item or ×), or the photo edited: the question stays away for this
 * photo, also after reopening it or a retake. The check itself still runs when the seller taps the item.
 */
const askedKey = (key: string) => `studio.asked.${key}`;
function asked(key: string): boolean {
  try {
    return localStorage.getItem(askedKey(key)) === "1";
  } catch {
    return false;
  }
}
export function markAsked(key: string) {
  try {
    localStorage.setItem(askedKey(key), "1");
  } catch {
    // Storage switched off: it may ask again next time
  }
}
/** "Is this your item? Yes" on this photo. */
const confirmedKey = (key: string) => `studio.item.${key}`;
function itemConfirmed(key: string): boolean {
  try {
    return localStorage.getItem(confirmedKey(key)) === "1";
  } catch {
    return false;
  }
}
function markItemConfirmed(key: string) {
  try {
    localStorage.setItem(confirmedKey(key), "1");
  } catch {
    // Storage switched off: protected for this visit only through keep taps
  }
}
const olderServer = { refusesConfirmed: false };

function markCheckDone(key: string) {
  try {
    localStorage.setItem(storageKey(key), "done");
  } catch {
    // Storage switched off: it may ask again next time
  }
}

/** Says which note fits an error from the server. */
function noteFor(err: unknown): TapNote {
  if (err instanceof ApiError) {
    if (err.status === 0) return { kind: "offline" };
    if (err.code === "nothing_found") return { kind: "nothing" };
    if (err.code === "busy_with_photo") return { kind: "busy" };
    if (err.status === 503) return { kind: "busy" };
    return { kind: "problem", message: err.message };
  }
  return { kind: "problem", message: "Something went wrong. Please tap again." };
}

/**
 * Tap to choose on one photo, and the check around the item (smart camera, stage 1). The UX design is
 * "Fix cutout: tap to choose" and "Smart camera", 21 December 2026.
 */
export function useTaps({ photoKey, imageId, state, onEdit, onEnd, onUndo, active }: {
  photoKey: string;
  imageId?: string;
  state: EditState;
  onEdit: (state: EditState, group?: string) => void;
  onEnd: () => void;
  /** The editor's own Undo: a tap is one step there. */
  onUndo: () => void;
  /** Fix cutout is open in Tap mode. */
  active: boolean;
}) {
  const revision = state.source.cutoutRevision;
  const usable = Boolean(imageId && revision && state.source.removeBackground);
  const [prep, setPrep] = useState<Preparation | null>(null);
  const [prepSince, setPrepSince] = useState(0);
  /** The server answered and can tap for this photo. Until it answers, painting works as before. */
  const canTap = prep !== null && prep !== "failed";
  const [flow, setFlowState] = useState<Flow>({ kind: "idle" });
  const [note, setNote] = useState<TapNote | null>(null);
  const [slow, setSlow] = useState(false);
  const [queued, setQueued] = useState<Tap[]>([]);
  const [covered, setCovered] = useState<Box | null>(null);
  const keepPoints = useRef<TapPoint[]>([]);
  const coveredShown = useRef(false);
  const flowRef = useRef(flow);
  const setFlow = (next: Flow) => {
    flowRef.current = next;
    setFlowState(next);
  };
  const latest = useRef({ state, onEdit, onEnd, onUndo });
  latest.current = { state, onEdit, onEnd, onUndo };

  // The check around the item
  const [confirming, setConfirming] = useState(false);
  /** After "Yes", until the card or silence. */
  const [checking, setChecking] = useState(false);
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [cardShown, setCardShown] = useState(false);
  const checked = useRef(false);

  // Prepares ahead as soon as there is a cutout, then follows the preparation until it ends
  useEffect(() => {
    if (!usable || !imageId) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const follow = async (first: boolean) => {
      try {
        const status = first ? await prepare(imageId, true) : await selectStatus(imageId);
        if (!current) return;
        setPrep(status.status);
        if (status.status !== "ready" && status.status !== "failed") timer = setTimeout(() => void follow(false), POLL_MS);
      } catch {
        // An older server without taps, or offline: Erase and Bring back still work
        if (current) setPrep((p) => p ?? "failed");
      }
    };
    void follow(true);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [usable, imageId]);

  // Opening Fix cutout starts the preparation now rather than when nothing else waits
  useEffect(() => {
    if (!active || !imageId || !usable || prep === "ready") return;
    setPrepSince((s) => s || Date.now());
    prepare(imageId).then((s) => setPrep(s.status), () => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, imageId, usable]);

  useEffect(() => {
    if (!active || prep === "ready" || prep === "failed" || !prepSince) return;
    const timer = setTimeout(() => setSlow(true), Math.max(0, prepSince + SLOW_PREP_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [active, prep, prepSince]);

  useEffect(() => {
    if (prep !== "ready") return;
    setNote((n) => (n?.kind === "preparing" ? (n.early ? null : { kind: "ready" }) : n));
  }, [prep]);

  // Undo, Redo or another tool's change leaves a tap's message behind: it goes, nothing else changes
  useEffect(() => {
    const f = flowRef.current;
    const applied = f.kind === "applied" ? f.chosen : f.kind === "ask-remove" ? f.applied : undefined;
    if (applied?.revision !== undefined && applied.revision !== revision) {
      setFlow({ kind: "idle" });
      setNote(null);
      setCovered(null);
    }
  }, [revision]);

  const highlightOf = (chosen: Chosen): Mark | undefined => {
    const area = chosen.selection.areas[chosen.index];
    return area && { mask: area.mask, style: chosen.action === "remove" ? "remove" : "keep" };
  };

  const removeNotes = (chosen: Chosen): TapNote => ({
    kind: "removed",
    more: chosen.index < chosen.selection.areas.length - 1,
    less: chosen.index > 0,
  });

  const afterKeep = (points: TapPoint[], rev: number) => {
    keepPoints.current = [...keepPoints.current, ...points];
    // The seller has said which is the item: the check runs once, about it
    if (!checked.current && imageId && !checkDone(photoKey)) runCheck(rev, keepPoints.current);
  };

  const runCheck = (rev: number, points?: TapPoint[], said = false) => {
    if (!imageId) return;
    checked.current = true;
    setConfirming(false);
    setChecking(said);
    const started = Date.now();
    checkAround(imageId, rev, points).finally(() => setChecking(false)).then((found) => {
      if (found.length === 0) {
        markCheckDone(photoKey); // Nothing to say, and nothing is said
        return;
      }
      setTimeout(() => {
        setChecks(found);
        setCardShown(true);
        markCheckDone(photoKey);
      }, Math.max(0, started + CARD_DELAY_MS - Date.now()));
    }, () => {
      checked.current = false; // Tried again with the next keep tap
    });
  };

  /** Applies one area. Removes and their Less and More join one undo step. */
  const applyChosen = async (chosen: Chosen, index: number, group: string): Promise<Chosen | undefined> => {
    if (!imageId) return undefined;
    const area = await applyArea(imageId, {
      selection_id: chosen.selection.selection_id,
      area: index,
      brush: chosen.before.brush,
      instead_of: chosen.revision ?? null,
    });
    const applied: Chosen = { ...chosen, index, revision: area, group, at: Date.now() };
    latest.current.onEdit(applyTapResult(latest.current.state, area, chosen.before.brush), group);
    return applied;
  };

  const ask = async (action: TapAction, points: TapPoint[], before: EditState): Promise<Selection> => {
    setNote({ kind: "finding", slow: false });
    const timer = setTimeout(() => setNote((n) => (n?.kind === "finding" ? { kind: "finding", slow: true } : n)), SLOW_TAP_MS);
    const body = {
      revision: before.source.cutoutRevision!, points, action,
      ...(action === "remove" && keepPoints.current.length > 0 && { keep_points: keepPoints.current }),
    };
    // "Yes, this is my item": the server measures each remove area against it (inside_item), so the item is protected
    const confirmed = action === "remove" && keepPoints.current.length === 0 && itemConfirmed(photoKey) && !olderServer.refusesConfirmed;
    try {
      if (!confirmed) return await select(imageId!, body);
      try {
        return await select(imageId!, { ...body, item_confirmed: true });
      } catch (err) {
        // A server from before inside_item refuses the field: asked again without it, and not sent again
        if (!(err instanceof ApiError) || err.status !== 422) throw err;
        olderServer.refusesConfirmed = true;
        return await select(imageId!, body);
      }
    } finally {
      clearTimeout(timer);
    }
  };

  const remove = async (at: TapPoint) => {
    // A question in the middle of a removal is dropped by a tap elsewhere: what is removed stays
    const open = flowRef.current;
    const previous: Flow = open.kind === "ask-remove" && open.applied ? { kind: "applied", chosen: open.applied } : open;
    // More remove taps while it asks add to the question; a tap on one already asked about takes it out
    const asking = previous.kind === "ask-remove" ? [...previous.earlier, previous.chosen] : [];
    const hit = asking.findIndex((c) => near(c.points[0], at));
    if (hit >= 0) {
      const rest = asking.filter((_, i) => i !== hit);
      if (rest.length === 0) return cancel();
      const last = rest[rest.length - 1];
      setFlow({ kind: "ask-remove", chosen: last, earlier: rest.slice(0, -1) });
      setNote(askRemoveNote(rest));
      return;
    }
    const before = asking[0]?.before ?? latest.current.state;
    setFlow({ kind: "working" });
    const selection = await ask("remove", [at], before);
    const index = selection.suggested;
    if (index === null) {
      const thin = selection.areas.length > 0 && selection.areas.every(isThin);
      setFlow({ kind: "idle" });
      setNote(thin ? { kind: "thin" } : { kind: "tap-closer" });
      return;
    }
    const area = selection.areas[index];
    if (isThin(area)) {
      setFlow({ kind: "idle" });
      setNote({ kind: "thin" });
      return;
    }
    const chosen: Chosen = { action: "remove", points: [at], selection, index, before };
    // A tap on the rest of what was just removed, soon after: already said yes to it, so no question
    if (removeRisk([area]) === "plain" && previous.kind === "applied" && previous.chosen.action === "remove"
      && Date.now() - (previous.chosen.at ?? 0) < SAME_STEP_MS && sameThing(previous.chosen, at)) {
      await removeNow(chosen, previous.chosen.group!);
      return;
    }
    // Every other tap is highlighted and asked about; nothing changes until Remove
    setFlow({ kind: "ask-remove", chosen, earlier: asking });
    setNote(askRemoveNote([...asking, chosen]));
  };

  const riskOf = (parts: Chosen[]) => removeRisk(parts.map((p) => p.selection.areas[p.index]));
  /** The question about these parts; More and Less change the last one. */
  const askRemoveNote = (parts: Chosen[]): TapNote => {
    const last = parts[parts.length - 1];
    return { kind: "ask-remove", parts: parts.length, more: last.index < last.selection.areas.length - 1, less: last.index > 0, risk: riskOf(parts) };
  };

  /** The tap lies within the largest area the first tap found: the rest of the same thing, as More would take it. */
  const sameThing = (chosen: Chosen, at: TapPoint) => {
    const box = chosen.selection.areas[chosen.selection.areas.length - 1]?.box;
    if (!box) return false;
    const pad = 0.01;
    return at[0] >= box.x - pad && at[0] <= box.x + box.width + pad && at[1] >= box.y - pad && at[1] <= box.y + box.height + pad;
  };

  /**
   * Removes what the question showed, one after another, as one undo step. Each later part is found again on
   * the revision the last one made (a selection is drawn on its own revision), picking its area nearest the one shown.
   * If that area would take more of the item than the seller agreed to, it asks again before going on.
   */
  const removeAsked = async (parts: Chosen[], group = nextGroup(), agreed = riskOf(parts)) => {
    let last: Chosen | undefined;
    setFlow({ kind: "working" });
    for (const [i, part] of parts.entries()) {
      setNote({ kind: "finding", slow: false });
      let chosen = part;
      if (i > 0) {
        const selection = await ask("remove", part.points, latest.current.state);
        const shown = part.selection.areas[part.index].box;
        const index = selection.areas.reduce((best, a, j) => (boxDistance(a.box, shown) < boxDistance(selection.areas[best].box, shown) ? j : best), 0);
        chosen = { ...part, selection, index, before: latest.current.state };
        if (riskier(riskOf([chosen]), agreed)) {
          setFlow({ kind: "ask-remove", chosen: { ...chosen, group }, earlier: [], applied: last, rest: parts.slice(i + 1) });
          setNote(askRemoveNote([chosen]));
          return;
        }
      }
      last = await applyChosen(chosen, chosen.index, group);
    }
    if (!last) return setFlow({ kind: "idle" });
    finishRemove(last);
  };

  const removeNow = async (chosen: Chosen, group: string) => {
    setFlow({ kind: "working" });
    const applied = await applyChosen(chosen, chosen.index, group);
    if (applied) finishRemove(applied);
  };

  // The undo step stays open for More, Less and the rest of the same thing: its name is this removal's own, so any
  // other change starts a new one
  const finishRemove = (applied: Chosen) => {
    setFlow({ kind: "applied", chosen: applied });
    setNote(removeNotes(applied));
    if (applied.selection.note === "covered" && !coveredShown.current) {
      coveredShown.current = true;
      setCovered(applied.selection.areas[applied.index].box);
    }
  };

  const bringBack = async (at: TapPoint) => {
    const previous = flowRef.current;
    // More taps on faint parts while it asks add more parts, as Start over does
    const adding = previous.kind === "ask-add" ? previous.chosen : undefined;
    const before = adding?.before ?? latest.current.state;
    let points = adding ? [...adding.points, at] : [at];
    if (adding) {
      const hit = adding.points.findIndex((p) => near(p, at));
      if (hit >= 0) points = adding.points.filter((_, i) => i !== hit);
      if (points.length === 0) return cancel();
    }
    setFlow({ kind: "working" });
    const selection = await ask("keep", points, before);
    // Adding starts with the largest area, the best first pick in 7 of 8 tests
    const chosen: Chosen = { action: "keep", points, selection, index: selection.areas.length - 1, before };
    setFlow({ kind: "ask-add", chosen });
    setNote(addNote(chosen));
  };

  const onlyNote = (chosen: Chosen): TapNote => ({
    kind: "only", parts: chosen.points.length,
    more: chosen.index < chosen.selection.areas.length - 1, less: chosen.index > 0,
  });

  const addNote = (chosen: Chosen): TapNote => ({
    kind: "ask-add", parts: chosen.points.length,
    more: chosen.index < chosen.selection.areas.length - 1, less: chosen.index > 0,
  });

  const only = async (at: TapPoint) => {
    const f = flowRef.current;
    if (f.kind !== "only") return;
    const hit = f.points.findIndex((p) => near(p, at));
    const points = hit >= 0 ? f.points.filter((_, i) => i !== hit) : [...f.points, at];
    if (points.length === 0) {
      setFlow({ kind: "only", points, before: f.before });
      setNote({ kind: "only", parts: 0 });
      return;
    }
    setFlow({ ...f, points });
    const selection = await ask("only", points, f.before);
    const chosen: Chosen = { action: "only", points, selection, index: selection.suggested ?? selection.areas.length - 1, before: f.before };
    setFlow({ kind: "only", points, chosen, before: f.before });
    setNote(onlyNote(chosen));
  };

  const handle = async (tap: Tap) => {
    try {
      const f = flowRef.current;
      if (f.kind === "only") await only(tap.at);
      else if (tap.visible && f.kind !== "ask-add") await remove(tap.at);
      else if (tap.visible) {
        // Tapping something visible instead drops the question; nothing had changed yet
        setFlow({ kind: "idle" });
        await remove(tap.at);
      } else await bringBack(tap.at);
    } catch (err) {
      const f = flowRef.current;
      if (f.kind === "working") setFlow({ kind: "idle" });
      setNote(noteFor(err));
    }
  };

  // Taps are handled one at a time, in order; taps made while preparing wait for it
  const running = useRef(false);
  useEffect(() => {
    if (running.current || queued.length === 0 || prep !== "ready") return;
    running.current = true;
    const [next, ...rest] = queued;
    void handle(next).finally(() => {
      running.current = false;
      setQueued(rest);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queued, prep]);

  const tap = useCallback((t: Tap) => {
    if (!usable) return;
    setCovered(null);
    if (prep === "failed") {
      setNote({ kind: "failed" });
      return;
    }
    setQueued((q) => [...q, t]);
    if (prep !== "ready") setNote({ kind: "preparing", slow, early: true });
  }, [usable, prep, slow]);

  const step = async (by: 1 | -1) => {
    const f = flowRef.current;
    if (f.kind === "ask-remove") {
      const index = f.chosen.index + by;
      if (index < 0 || index >= f.chosen.selection.areas.length) return;
      // Less, back to what is removed already: nothing left to ask
      if (f.applied && f.chosen.selection === f.applied.selection && index === f.applied.index) return cancel();
      const next = { ...f.chosen, index };
      setFlow({ ...f, chosen: next });
      setNote(askRemoveNote([...f.earlier, next]));
      return;
    }
    if (f.kind === "ask-add" || (f.kind === "only" && f.chosen)) {
      const chosen = f.chosen!;
      const index = chosen.index + by;
      if (index < 0 || index >= chosen.selection.areas.length) return;
      const next = { ...chosen, index };
      setFlow(f.kind === "only" ? { ...f, chosen: next } : { kind: "ask-add", chosen: next });
      setNote(f.kind === "ask-add" ? addNote(next) : onlyNote(next));
      return;
    }
    if (f.kind !== "applied") return;
    const index = f.chosen.index + by;
    if (index < 0 || index >= f.chosen.selection.areas.length) return;
    // More would take the item, or most of it: asked first, nothing changes until Remove
    if (f.chosen.action === "remove" && by > 0 && removeRisk([f.chosen.selection.areas[index]]) !== "plain") {
      const next = { ...f.chosen, index };
      setFlow({ kind: "ask-remove", chosen: next, earlier: [], applied: f.chosen });
      setNote(askRemoveNote([next]));
      return;
    }
    try {
      setNote({ kind: "finding", slow: false });
      const applied = await applyChosen(f.chosen, index, f.chosen.group!);
      if (!applied) return;
      setFlow({ kind: "applied", chosen: applied });
      setNote(applied.action === "remove" ? removeNotes(applied) : { kind: "added", less: applied.index > 0 });
    } catch (err) {
      setNote(noteFor(err));
    }
  };

  /** Add, Remove after asking, or Keep after Start over. */
  const confirm = async () => {
    const f = flowRef.current;
    try {
      if (f.kind === "ask-erase") {
        await removeChecks(f.found, f.before);
      } else if (f.kind === "ask-remove" && f.applied) {
        // The rest of a removal already begun: the same undo step
        if (f.rest) await removeAsked([f.chosen, ...f.rest], f.chosen.group);
        else await removeNow(f.chosen, f.chosen.group!);
      } else if (f.kind === "ask-remove") {
        await removeAsked([...f.earlier, f.chosen]);
      } else if (f.kind === "ask-add" || (f.kind === "only" && f.chosen)) {
        const chosen = f.chosen!;
        setNote({ kind: "finding", slow: false });
        const applied = await applyChosen(chosen, chosen.index, nextGroup());
        if (!applied) return;
        if (f.kind === "only") keepPoints.current = [];
        setFlow({ kind: "applied", chosen: applied });
        setNote({ kind: "added", less: applied.index > 0 });
        afterKeep(chosen.points, applied.revision!);
      }
    } catch (err) {
      setNote(noteFor(err));
    }
  };

  const [cancels, setCancels] = useState(0);
  const cancel = () => {
    const f = flowRef.current;
    if (f.kind === "ask-remove" && f.applied) finishRemove(f.applied);
    else {
      setFlow({ kind: "idle" });
      setNote(null);
    }
    setCancels((n) => n + 1);
  };

  const undoLast = () => {
    const f = flowRef.current;
    if (f.kind !== "applied") return;
    latest.current.onEnd();
    latest.current.onUndo();
    setFlow({ kind: "idle" });
    setNote(null);
    setCovered(null);
  };

  const startOver = () => {
    latest.current.onEnd();
    setFlow({ kind: "only", points: [], before: latest.current.state });
    setNote({ kind: "only", parts: 0 });
  };

  /** Tap to erase on the check card: the things are highlighted for removing, one tap on Remove. */
  const eraseChecks = async () => {
    const found = checks ?? [];
    setCardShown(false);
    if (!imageId || found.length === 0) return;
    // Each check's mask is already its area: shown at once, nothing is asked of the server yet
    setFlow({ kind: "ask-erase", found, before: latest.current.state });
    setNote({ kind: "ask-erase", things: found.length });
  };

  /**
   * One selection per thing, one after another, each on the revision the last one made: points far apart
   * in one selection would be taken as one object. All of it is one undo step.
   */
  const removeChecks = async (found: Check[], before: EditState) => {
    const group = nextGroup();
    const removed: string[] = [];
    const skipped: string[] = [];
    let last: Chosen | undefined;
    setFlow({ kind: "working" });
    for (const [i, check] of found.entries()) {
      setNote({ kind: "erasing", done: i, total: found.length });
      const label = check.name === "hand" ? "your hand" : check.name ? `the ${check.name}` : "something";
      let selection: Selection;
      try {
        selection = await select(imageId!, {
          revision: latest.current.state.source.cutoutRevision!, points: [check.point], action: "remove",
          ...(keepPoints.current.length > 0 && { keep_points: keepPoints.current }),
        });
      } catch (err) {
        if (err instanceof ApiError && err.code === "nothing_found") {
          skipped.push(label);
          continue;
        }
        throw err;
      }
      if (selection.suggested === null) {
        skipped.push(label);
        continue;
      }
      const sent = latest.current.state.brush;
      const revision = await applyArea(imageId!, { selection_id: selection.selection_id, area: selection.suggested, brush: sent });
      latest.current.onEdit(applyTapResult(latest.current.state, revision, sent), group);
      removed.push(label);
      last = { action: "remove", points: [check.point], selection, index: selection.suggested, before, revision, group, at: Date.now() };
      if (selection.note === "covered" && !coveredShown.current) {
        coveredShown.current = true;
        setCovered(selection.areas[selection.suggested].box);
      }
    }
    latest.current.onEnd();
    setFlow(last ? { kind: "applied", chosen: last } : { kind: "idle" });
    setNote({ kind: "erased", removed, skipped });
  };

  // "Is this your item?" once per photo, when the cutout is there and the seller hasn't tapped to keep
  useEffect(() => {
    if (usable && !checked.current && !checkDone(photoKey) && !asked(photoKey)) setConfirming(true);
  }, [usable, photoKey]);

  const f = flow;
  const chosen = f.kind === "ask-remove" || f.kind === "ask-add" ? f.chosen
    : f.kind === "only" ? f.chosen : undefined;
  const marks: Mark[] = [];
  const highlight = chosen && highlightOf(chosen);
  if (highlight) marks.push(highlight);
  if (f.kind === "ask-remove") for (const c of f.earlier) {
    const m = highlightOf(c);
    if (m) marks.push(m);
  }
  if (f.kind === "ask-erase") for (const c of f.found) marks.push({ mask: c.mask, style: "remove" });
  const waiting = queued.map((t) => t.at);

  return {
    prep,
    note,
    marks,
    waiting,
    /** Start over shows the whole photo slightly dimmed, in its own colours. */
    startingOver: f.kind === "only",
    covered,
    rings: cardShown && checks ? checks.map((c) => ({ box: c.box, label: c.name === "hand" ? "your hand" : c.name ?? "something" })) : [],
    checks: cardShown ? checks : null,
    // Only a server that can tap gets asked (Frontend), and only once the photo is prepared, so the card
    // follows "Yes" in about 1.5 s rather than after preparing. "ready" implies canTap
    confirming: confirming && !cardShown && usable && canTap && prep === "ready",
    checking,
    canTap,
    tap,
    step,
    confirm,
    cancel,
    /** Each Cancel counts, so the stage can go back to the view from before the question. */
    cancels,
    /** A question is waiting for Add, Remove or Cancel. */
    asking: f.kind === "ask-add" || f.kind === "ask-remove" || f.kind === "ask-erase" || f.kind === "only",
    /** Leaving Tap, or Undo: a waiting question goes, so only one set of controls is ever shown. */
    dropQuestion: () => {
      const k = flowRef.current.kind;
      if (k === "ask-add" || k === "ask-remove" || k === "ask-erase" || k === "only") cancel();
    },
    undoLast,
    startOver,
    eraseChecks,
    dismissNote: () => setNote(null),
    dismissCovered: () => setCovered(null),
    /** "Yes" on "Is this your item?": the cutout is the item. */
    confirmItem: () => {
      markAsked(photoKey);
      markItemConfirmed(photoKey);
      if (revision) runCheck(revision, undefined, true);
    },
    /** "Tap your item": answered; the check follows the seller's taps. */
    tapItem: () => {
      markAsked(photoKey);
      setConfirming(false);
    },
    skipConfirm: () => {
      setConfirming(false);
      markAsked(photoKey);
      markCheckDone(photoKey);
    },
    /** Any edit answers it too. */
    edited: () => {
      if (!confirming || asked(photoKey)) return;
      markAsked(photoKey);
      setConfirming(false);
    },
    closeCard: () => setCardShown(false),
  };
}

export type Taps = ReturnType<typeof useTaps>;
export type { Area };

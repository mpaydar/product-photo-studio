import { requestFocus } from "./zoom";
import { useEffect, useRef, useState } from "react";
import type { EditState } from "../editor/editState";
import { EditSaver, loadLocalEdit } from "./edits";
import { alphaOf, bandInPhoto, cutoutChange, EDGE_PAUSE_MS, edgeBody, edgeOutcome, edgeEstimate, edgeMessage, edgeProblem, farFromOutline, refineEdge, SMALL_CHANGE, type AlphaMap, type EdgeJob, type EdgeSize, type EdgeStroke } from "./edge";
import { isLowMemory, NoLongerWanted, untilThereIsRoom } from "./lowMemory";
import { loadPicture, PREVIEW_SIDE } from "./pictures";
import type { TapPoint } from "./select";
import { photoUrl } from "./server";

/** An open editor of a photo, for results that end after the editor that started them closed. */
interface OpenEditor {
  state: () => EditState;
  apply: (next: EditState) => void;
  say: (phase: EdgePhase) => void;
  take: (strokes: EdgeStroke[]) => void;
}
const editors = new Map<string, OpenEditor>();

/** The result is said without comparing the cutouts if the new one takes longer than this to load. */
const COMPARE_MS = 3000;
/** Strokes kept after the editor closed are tried again this much later, never at once: offline fails at once too. */
const AWAY_RETRY_MS = 15_000;

/** Light: a light checker, for dark rims. Dark: for light rims. Photo: the original, faint, behind. */
export type EdgeBackdrop = "light" | "dark" | "photo";

export type EdgePhase =
  | { kind: "idle" }
  /** "Check the edges": the stretches are painted, waiting for Refine these edges. */
  | { kind: "prefilled"; count: number; at: number }
  /** Painted; runs after a short pause, or on Refine now or Done. */
  | { kind: "waiting" }
  | { kind: "running"; ahead: number; since: number }
  | { kind: "result"; text: string; undo: boolean; grey: boolean }
  | { kind: "problem"; text: string };

/**
 * Edge mode in Fix cutout. Strokes are batched: they run together about 1.5 s after the last one, one job at a time;
 * strokes painted while one runs go in the next. The result is one undo step: the cutout revision it made.
 */
export function useEdge({ photoKey, imageId, state, photo, onEdit, onEnd, undone, autoBackdrop }: {
  photoKey: string;
  /** Light or dark, from the flagged stretch's brightness or the rim's. */
  autoBackdrop: EdgeBackdrop;
  imageId?: string;
  state: EditState;
  photo?: { width: number; height: number };
  onEdit: (state: EditState) => void;
  onEnd: () => void;
  /** Counts each Undo and Redo: strokes that wait for a busy server are dropped then. */
  undone?: { readonly current: number };
}) {
  const [size, setSize] = useState<EdgeSize>("M");
  /** What's behind the cutout while judging an edge (UX edge brush §7): the seller's pick in this editor, else the automatic one. */
  const [picked, setBackdrop] = useState<EdgeBackdrop | null>(null);
  const backdrop: EdgeBackdrop = picked ?? autoBackdrop;

  /** Painted, not sent yet. */
  const [bands, setBands] = useState<EdgeStroke[]>([]);
  /** Sent, while the server works on them. */
  const [sent, setSent] = useState<EdgeStroke[]>([]);
  const [phase, setPhase] = useState<EdgePhase>({ kind: "idle" });
  const recent = useRef<number[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef({ state, onEdit, onEnd, imageId, photo });
  latest.current = { state, onEdit, onEnd, imageId, photo };
  /** The bands not sent yet, also after the editor closed (it no longer renders then). */
  const pending = useRef<EdgeStroke[]>([]);
  const running = useRef(false);
  /** The editor is open on this photo. */
  const open = useRef(true);
  const putBands = (next: EdgeStroke[]) => {
    pending.current = next;
    if (open.current) setBands(next);
  };

  /** How this editor takes a result, also one that another (closed) editor of the same photo started. */
  const self = useRef<OpenEditor>(null!);
  self.current ??= {
    state: () => latest.current.state,
    apply: (next) => {
      latest.current.onEdit(next);
      latest.current.onEnd();
    },
    say: (next) => setPhase(next),
    take: (strokes) => {
      putBands([...strokes, ...pending.current]);
      setPhase({ kind: "waiting" });
      schedule();
    },
  };
  useEffect(() => {
    open.current = true;
    const me = self.current;
    editors.set(photoKey, me);
    return () => {
      open.current = false;
      if (editors.get(photoKey) === me) editors.delete(photoKey);
      clearTimeout(timer.current);
      // Painted and not sent yet: sent now (or after the running one), so leaving never drops them
      if (pending.current.length > 0) void run();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photoKey]);

  /** This editor while open; after it closed, a newer editor of the same photo if one is open. */
  const target = (): OpenEditor | undefined => (open.current ? self.current : editors.get(photoKey));

  const run = async () => {
    clearTimeout(timer.current);
    const { imageId: id, photo: size } = latest.current;
    const strokes = pending.current;
    const base = target()?.state() ?? loadLocalEdit(photoKey);
    const revision = base?.source.cutoutRevision;
    if (running.current || strokes.length === 0 || !id || !size || !revision) return;
    running.current = true;
    let failed = false;
    let busy = false;
    const undos = undone?.current;
    putBands([]);
    if (open.current) setSent(strokes);
    setPhase({ kind: "running", ahead: 0, since: Date.now() });
    // The cutout the bands were painted on, the same picture the editor shows. Never waited for: no hint without it
    const cutoutAlpha = (rev: number) => loadPicture(photoUrl(id, { revision: rev, preview: true }), PREVIEW_SIDE).then(alphaOf, () => undefined);
    let before: AlphaMap | undefined;
    let far = false;
    void cutoutAlpha(revision).then((map) => {
      before = map;
      far = map !== undefined && farFromOutline(strokes, map);
    });
    try {
      const job: EdgeJob = await untilThereIsRoom(() => refineEdge(id, edgeBody(revision, strokes, size), (j) => {
        if (open.current && (j.state === "queued" || j.state === "running")) setPhase((p) => ({ kind: "running", ahead: j.ahead ?? 0, since: p.kind === "running" ? p.since : Date.now() }));
      }), () => open.current && undone?.current === undos && latest.current.state.source.cutoutRevision === revision);
      if (job.seconds) recent.current = [...recent.current, job.seconds];
      // A result that ends after leaving goes to the photo's editor if it was opened again, else into its saved edit
      const to = target();
      const outcome = edgeOutcome(job, revision, to ? { open: to.state() } : { saved: loadLocalEdit(photoKey) });
      if (outcome.kind === "save") new EditSaver(photoKey, id, () => {}).save(outcome.state);
      if (outcome.kind === "again") return to!.take(strokes);
      if (outcome.kind === "apply") to!.apply(outcome.state);
      // "Refined" is only said of the item's own edge. The editor loads the new cutout anyway, so this rarely waits
      const after = to && !far && before && job.state === "done" && job.revision && (job.changed ?? 0) >= SMALL_CHANGE
        ? await Promise.race([cutoutAlpha(job.revision), new Promise<undefined>((r) => setTimeout(() => r(undefined), COMPARE_MS))]) : undefined;
      to?.say({ kind: "result", ...edgeMessage(job, far, before && after && cutoutChange(before, after)) });
    } catch (err) {
      if (err instanceof NoLongerWanted) {
        // Undone: gone. Another cutout meanwhile: again on that one. Left: kept, as any stroke then
        const again = undone?.current === undos;
        failed = again;
        if (again) putBands([...strokes, ...pending.current]);
        if (open.current) setPhase({ kind: pending.current.length > 0 ? "waiting" : "idle" });
        return;
      }
      // Offline or the server restarting or busy: kept for Try again. A refused band (4xx) would only be refused again
      const { text, kept } = edgeProblem(err);
      failed = kept;
      busy = isLowMemory(err);
      if (kept) putBands([...strokes, ...pending.current]);
      target()?.say({ kind: "problem", text });
    } finally {
      if (open.current) setSent([]);
      running.current = false;
      // Painted meanwhile: next, after the same pause; right away once the editor has closed
      if (pending.current.length > 0) {
        // A busy server isn't asked again by itself: the seller has Try again
        if (open.current) {
          if (!busy) schedule();
        } else if (failed) timer.current = setTimeout(() => void run(), AWAY_RETRY_MS);
        else void run();
      }
    }
  };

  const schedule = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void run(), EDGE_PAUSE_MS);
  };

  return {
    size,
    setSize,
    backdrop,
    setBackdrop,
    bands,
    sent,
    phase,
    /** "about 7 s": from recent refines on this page, the measured guess before any. */
    estimate: edgeEstimate(recent.current),
    addBand: (points: TapPoint[]) => {
      const { photo } = latest.current;
      if (points.length === 0 || !photo) return;
      const parts = bandInPhoto({ points, size }, photo);
      if (parts.length === 0) {
        // Bands waiting or running keep their own line
        if (!running.current && pending.current.length === 0) setPhase({ kind: "result", text: "That's outside the photo.", undo: false, grey: false });
        return;
      }
      putBands([...pending.current, ...parts]);
      if (!running.current) setPhase({ kind: "waiting" });
      schedule();
    },
    /** "Check the edges": the flagged stretches, painted, run on the seller's word. */
    prefill: (strokes: EdgeStroke[]) => {
      clearTimeout(timer.current);
      putBands(strokes);
      setPhase({ kind: "prefilled", count: strokes.length, at: 0 });
      // After the tool opens (opening resets the zoom): the first stretch, close up
      if (strokes[0]) requestAnimationFrame(() => requestAnimationFrame(() => requestFocus(strokes[0].points)));
    },
    /** Check the edges: the next flagged stretch, close up. */
    nextStretch: () => {
      if (phase.kind !== "prefilled") return;
      const at = (phase.at + 1) % phase.count;
      const stroke = pending.current[at];
      if (stroke) requestFocus(stroke.points);
      setPhase({ ...phase, at });
    },
    /** Refine now, and Done: no waiting for the pause. */
    refineNow: () => void run(),
    /** Unsent bands go; a running refine still finishes. */
    clear: () => {
      clearTimeout(timer.current);
      putBands([]);
      setPhase({ kind: "idle" });
    },
    dismiss: () => setPhase({ kind: "idle" }),
  };
}

export type Edge = ReturnType<typeof useEdge>;

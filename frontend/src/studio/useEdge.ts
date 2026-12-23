import { useEffect, useRef, useState } from "react";
import type { EditState } from "../editor/editState";
import { ApiError } from "../lib/http";
import { EditSaver, loadLocalEdit } from "./edits";
import { EDGE_PAUSE_MS, edgeBody, edgeOutcome, edgeEstimate, edgeMessage, refineEdge, type EdgeJob, type EdgeSize, type EdgeStroke } from "./edge";
import type { TapPoint } from "./select";

export type EdgePhase =
  | { kind: "idle" }
  /** Painted; runs after a short pause, or on Refine now or Done. */
  | { kind: "waiting" }
  | { kind: "running"; ahead: number; since: number }
  | { kind: "result"; text: string; undo: boolean; grey: boolean }
  | { kind: "problem"; text: string };

/**
 * Edge mode in Fix cutout. Strokes are batched: they run together about 1.5 s after the last one, one job at a time;
 * strokes painted while one runs go in the next. The result is one undo step: the cutout revision it made.
 */
export function useEdge({ photoKey, imageId, state, photo, onEdit, onEnd }: {
  photoKey: string;
  imageId?: string;
  state: EditState;
  photo?: { width: number; height: number };
  onEdit: (state: EditState) => void;
  onEnd: () => void;
}) {
  const [size, setSize] = useState<EdgeSize>("M");
  /** Painted, not sent yet. */
  const [bands, setBands] = useState<EdgeStroke[]>([]);
  /** Sent, while the server works on them. */
  const [sent, setSent] = useState<EdgeStroke[]>([]);
  const [phase, setPhase] = useState<EdgePhase>({ kind: "idle" });
  const recent = useRef<number[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef({ state, onEdit, onEnd, bands, imageId, photo });
  latest.current = { state, onEdit, onEnd, bands, imageId, photo };
  const running = useRef(false);
  /** The editor is open on this photo. A refine that ends after leaving is applied to the photo's saved edit. */
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
      clearTimeout(timer.current);
      // Painted and not sent yet: sent now, so leaving never drops them silently
      if (latest.current.bands.length > 0) void run();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = async () => {
    clearTimeout(timer.current);
    const { imageId: id, photo: size, state: now } = latest.current;
    const strokes = latest.current.bands;
    const revision = now.source.cutoutRevision;
    if (running.current || strokes.length === 0 || !id || !size || !revision) return;
    running.current = true;
    setBands([]);
    setSent(strokes);
    setPhase({ kind: "running", ahead: 0, since: Date.now() });
    try {
      const job: EdgeJob = await refineEdge(id, edgeBody(revision, strokes, size), (j) => {
        if (j.state === "queued" || j.state === "running") setPhase((p) => ({ kind: "running", ahead: j.ahead ?? 0, since: p.kind === "running" ? p.since : Date.now() }));
      });
      if (job.seconds) recent.current = [...recent.current, job.seconds];
      const message = edgeMessage(job);
      const outcome = edgeOutcome(job, revision, open.current ? { open: latest.current.state } : { saved: loadLocalEdit(photoKey) });
      if (outcome.kind === "save") new EditSaver(photoKey, id, () => {}).save(outcome.state);
      if (outcome.kind === "again") {
        setBands((b) => [...strokes, ...b]);
        setPhase({ kind: "waiting" });
        return;
      }
      if (outcome.kind === "apply") {
        latest.current.onEdit(outcome.state);
        latest.current.onEnd();
      }
      if (open.current) setPhase({ kind: "result", ...message });
    } catch (err) {
      const offline = err instanceof ApiError && err.status === 0;
      // Kept to send again with the next stroke, Try again or Refine now
      setBands((b) => [...strokes, ...b]);
      setPhase({ kind: "problem", text: offline ? "Connection lost. Your strokes are kept." : err instanceof Error ? err.message : "The edge couldn't be refined." });
    } finally {
      setSent([]);
      running.current = false;
      // Painted meanwhile, or sent again on a newer cutout: next, after the same pause
      if (open.current && latest.current.bands.length > 0) schedule();
    }
  };

  const schedule = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void run(), EDGE_PAUSE_MS);
  };

  return {
    size,
    setSize,
    bands,
    sent,
    phase,
    /** "about 7 s": from recent refines on this page, the measured guess before any. */
    estimate: edgeEstimate(recent.current),
    addBand: (points: TapPoint[]) => {
      if (points.length === 0) return;
      setBands((b) => [...b, { points, size }]);
      if (!running.current) setPhase({ kind: "waiting" });
      schedule();
    },
    /** Refine now, and Done: no waiting for the pause. */
    refineNow: () => void run(),
    /** Unsent bands go; a running refine still finishes. */
    clear: () => {
      clearTimeout(timer.current);
      setBands([]);
      setPhase({ kind: "idle" });
    },
    dismiss: () => setPhase({ kind: "idle" }),
  };
}

export type Edge = ReturnType<typeof useEdge>;

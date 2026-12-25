import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getImageUrl } from "../lib/api";
import { usePhotos } from "../studio/photos";
import { Button } from "../studio/ui";
import { DEMO_SIZE, demoImageUrl, findBoxes, mockApi, realApi, type SplitApi } from "./api";
import { boxFromDrag, clampBox, confirmPayload, dragBox, isLow, moveBox, nudgeStep, numberFound, type Box, type Corner, type Size } from "./geometry";
import { addBox, canMerge, mergeLabel, mergeSelected, nudge, pick, redo, start, undo, commit, type Review } from "./history";
import { fullView, gestureOwner, pinchView, type Pt, type View } from "./view";

const TARGET = 44; // px, the smallest touch target
type Drag =
  | { kind: "move"; id: string; from: { x: number; y: number }; orig: Box }
  | { kind: "resize"; id: string; corner: Corner; orig: Box }
  | { kind: "draw"; from: { x: number; y: number }; to: { x: number; y: number } };

let counter = 0;
const newId = () => `n${++counter}`;
const CORNERS: Corner[] = ["nw", "ne", "sw", "se"];

/** Route "#/split/demo" (mock) or "#/split/<photo key>" (real API). The caller checks the flag. */
export function SplitRoute({ target }: { target: string }) {
  const photo = usePhotos((s) => s.photos.find((p) => p.key === target));
  const demo = target === "demo";
  const api = useMemo<SplitApi>(() => (demo ? mockApi({ pendingPolls: 1 }) : realApi), [demo]);
  if (demo) return <SplitScreen api={api} imageId="demo" url={demoImageUrl()} size={DEMO_SIZE} demo />;
  if (!photo?.imageId || !photo.width || !photo.height) return <p className="page-words text-muted">Opening your photo…</p>;
  return <SplitScreen api={api} imageId={photo.imageId} url={getImageUrl({ image_id: photo.imageId, version_revisions: undefined })} size={{ width: photo.width, height: photo.height }} />;
}

export function SplitScreen({ api, imageId, url, size, demo }: { api: SplitApi; imageId: string; url: string; size: Size; demo?: boolean }) {
  const [phase, setPhase] = useState<"finding" | "review" | "saving" | "done" | "error">("finding");
  const [error, setError] = useState("");
  const [review, setReview] = useState<Review>(() => start([]));
  const [draft, setDraft] = useState<Box[] | null>(null);
  const [drawing, setDrawing] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const [adding, setAdding] = useState(false);
  const [made, setMade] = useState(0);
  const [several, setSeveral] = useState(false);
  const [view, setView] = useState<View>(() => fullView(size));
  const pointers = useRef(new Map<number, Pt>()); // screen fractions of the svg, for the pinch
  const pinch = useRef<[Pt, Pt] | null>(null);
  const [scale, setScale] = useState(1); // screen px per image px
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);

  useEffect(() => {
    let live = true;
    findBoxes(api, imageId, { everyMs: demo ? 400 : 1000 }).then(
      (boxes) => live && (setReview(((f) => start(f.boxes, f.next))(numberFound(boxes.map((b) => clampBox(b, size))))), setView(fullView(size)), setPhase("review")),
      (e: Error) => live && (setError(e.message), setPhase("error")),
    );
    return () => void (live = false);
  }, [api, imageId, size, demo]);

  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const measure = () => setScale(el.getBoundingClientRect().width / view.width || 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [phase, view.width]);

  const boxes = draft ?? review.boxes;
  // Chips keep the numbers the boxes were given. They never renumber while the seller reviews.
  const order = useMemo(() => [...boxes].sort((a, b) => (a.num ?? 0) - (b.num ?? 0)), [boxes]);
  const number = (b: Box) => b.num ?? 0;
  const n = review.boxes.length;
  const sel = review.selected;
  const px = (v: number) => v / scale; // screen px to image px

  const point = (e: { clientX: number; clientY: number }) => {
    const r = svg.current!.getBoundingClientRect();
    return { x: view.x + ((e.clientX - r.left) / r.width) * view.width, y: view.y + ((e.clientY - r.top) / r.height) * view.height };
  };
  const apply = (next: Box[], selected?: string[]) => setReview((r) => commit(r, next, selected));

  const onDown = (e: React.PointerEvent, d: Drag, select?: string) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag.current = d;
    if (select) setReview((r) => pick(r, select, several || e.shiftKey));
  };
  const frac = (e: { clientX: number; clientY: number }): Pt => {
    const r = svg.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  // Two or more fingers are a zoom or pan of the view, wherever they start. Any box drag is cancelled.
  const onDownCapture = (e: React.PointerEvent) => {
    pointers.current.set(e.pointerId, frac(e));
    if (gestureOwner(pointers.current.size) === "view") {
      e.stopPropagation();
      drag.current = null;
      setDraft(null);
      setDrawing(null);
      pinch.current = [...pointers.current.values()].slice(0, 2) as [Pt, Pt];
    }
  };
  const endPointer = (e: React.PointerEvent) => {
    const was = pointers.current.size;
    pointers.current.delete(e.pointerId);
    if (was >= 2) {
      pinch.current = pointers.current.size >= 2 ? ([...pointers.current.values()].slice(0, 2) as [Pt, Pt]) : null;
      drag.current = null;
      return;
    }
    onUp();
  };
  const onMove = (e: React.PointerEvent) => {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, frac(e));
    if (gestureOwner(pointers.current.size) === "view") {
      const now = [...pointers.current.values()].slice(0, 2) as [Pt, Pt];
      const before = pinch.current;
      if (before) setView((v) => pinchView(v, size, before, now));
      pinch.current = now;
      return;
    }
    const d = drag.current;
    if (!d) return;
    const p = point(e);
    if (d.kind === "draw") {
      d.to = p;
      setDrawing({ x: Math.min(d.from.x, p.x), y: Math.min(d.from.y, p.y), width: Math.abs(p.x - d.from.x), height: Math.abs(p.y - d.from.y) });
    } else {
      const next = dragBox(d, p, pointers.current.size, size);
      setDraft(review.boxes.map((b) => (b.id === d.id ? next : b)));
    }
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.kind === "draw") {
      setDrawing(null);
      const b = boxFromDrag(newId(), d.from, d.to, size);
      if (b) setReview((r) => addBox(r, b));
      setAdding(false);
    } else if (draft) {
      setDraft(null);
      apply(draft);
    }
  };

  const remove = useCallback(() => apply(review.boxes.filter((b) => !sel.includes(b.id)), []), [review, sel]); // eslint-disable-line react-hooks/exhaustive-deps
  const merge = () => {
    setReview((r) => mergeSelected(r, newId(), size));
  };
  const keep = (id: string) => apply(review.boxes.map((b) => (b.id === id ? { ...b, score: 1 } : b)));

  const onKey = (e: KeyboardEvent) => {
    if (phase !== "review") return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "z") {
      e.preventDefault();
      setReview((r) => (e.shiftKey ? redo(r) : undo(r)));
    } else if (mod && e.key.toLowerCase() === "y") {
      e.preventDefault();
      setReview(redo);
    } else if (e.key === "Delete" || e.key === "Backspace") {
      if (sel.length) {
        e.preventDefault();
        remove();
      }
    } else if (e.key === "Escape") {
      setAdding(false);
      setReview((r) => ({ ...r, selected: [] }));
    } else if (e.key.startsWith("Arrow") && sel.length) {
      e.preventDefault();
      const step = nudgeStep(e.shiftKey, scale);
      const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
      const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
      const now = Date.now();
      setReview((r) => nudge(r, r.boxes.map((b) => (r.selected.includes(b.id) ? moveBox(b, dx, dy, size) : b)), now));
    }
  };

  // On the window: a removed box takes the focus with it, and the shortcuts must keep working
  const keyRef = useRef(onKey);
  useEffect(() => void (keyRef.current = onKey));
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const confirm = async () => {
    setPhase("saving");
    try {
      const r = await api.confirm(imageId, confirmPayload(review.boxes, size));
      setMade(r.photo_ids.length);
      setPhase("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
      setPhase("error");
    }
  };

  if (phase === "finding") return <p role="status" className="page-words text-muted">Looking for the items in your photo…</p>;
  if (phase === "error")
    return (
      <div className="page-words space-y-3" role="alert">
        <p>{error}</p>
        <Button onClick={() => (window.location.hash = "")}>Back</Button>
      </div>
    );
  if (phase === "done")
    return (
      <div className="page-words space-y-3" role="status">
        <p className="font-semibold">{made === 1 ? "Made 1 photo." : `Made ${made} photos.`}{demo && " (Demo: nothing was saved.)"}</p>
        <Button kind="primary" onClick={() => (window.location.hash = "")}>Done</Button>
      </div>
    );

  const handle = px(TARGET);
  const lowSel = review.boxes.find((b) => sel.length === 1 && b.id === sel[0] && isLow(b));
  return (
    <div className="min-h-dvh bg-paper safe-top flex flex-col lg:flex-row outline-none" >
      <div className="flex-1 min-h-0 p-3 grid place-items-center">
        <svg
          ref={svg}
          role="group"
          aria-label="Your photo with a numbered box around each item"
          viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}
          className="w-full max-h-[70dvh] lg:max-h-[92dvh] bg-panel select-none"
          // One finger belongs to the boxes; two fingers zoom and pan the view (handled here, not by the browser).
          style={{ touchAction: "none", aspectRatio: `${size.width} / ${size.height}`, cursor: adding ? "crosshair" : "default" }}
          onPointerDownCapture={onDownCapture}
          onPointerDown={(e) => {
            if (adding) onDown(e, { kind: "draw", from: point(e), to: point(e) });
            else setReview((r) => ({ ...r, selected: [] }));
          }}
          onPointerMove={onMove}
          onPointerUp={endPointer}
          onPointerCancel={endPointer}
        >
          <image href={url} width={size.width} height={size.height} />
          {boxes.map((b) => {
            const picked = sel.includes(b.id);
            const low = isLow(b);
            const stroke = low ? "var(--color-warn)" : "var(--color-accent)";
            const badge = Math.min(handle * 0.8, Math.min(b.width, b.height) / 2);
            return (
              <g key={b.id}>
                <rect
                  x={b.x}
                  y={b.y}
                  width={b.width}
                  height={b.height}
                  role="button"
                  tabIndex={0}
                  aria-pressed={picked}
                  aria-label={`Box ${number(b)}${low ? ", not sure" : ""}`}
                  fill={picked ? "var(--color-accent-soft)" : "transparent"}
                  fillOpacity={picked ? 0.35 : 1}
                  stroke={stroke}
                  strokeWidth={px(picked ? 4 : 2.5)}
                  strokeDasharray={low ? `${px(10)} ${px(6)}` : undefined}
                  style={{ touchAction: "none", cursor: "move" }}
                  onPointerDown={(e) => onDown(e, { kind: "move", id: b.id, from: point(e), orig: b }, b.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setReview((r) => pick(r, b.id, several || e.shiftKey));
                    }
                  }}
                />
                <g pointerEvents="none">
                  <circle cx={b.x + badge * 0.6} cy={b.y + badge * 0.6} r={badge * 0.55} fill={stroke} />
                  <text x={b.x + badge * 0.6} y={b.y + badge * 0.6} textAnchor="middle" dominantBaseline="central" fontSize={badge * 0.7} fontWeight={700} fill="#fff">
                    {number(b)}
                  </text>
                </g>
                {picked &&
                  sel.length === 1 &&
                  CORNERS.map((c) => {
                    const cx = c.endsWith("w") ? b.x : b.x + b.width;
                    const cy = c.startsWith("n") ? b.y : b.y + b.height;
                    return (
                      <g key={c} style={{ touchAction: "none", cursor: `${c}-resize` }} onPointerDown={(e) => onDown(e, { kind: "resize", id: b.id, corner: c, orig: b })}>
                        {/* The 44 px target, with a smaller visible knob */}
                        <rect x={cx - handle / 2} y={cy - handle / 2} width={handle} height={handle} fill="transparent" data-handle={c} />
                        <circle cx={cx} cy={cy} r={px(9)} fill="#fff" stroke={stroke} strokeWidth={px(3)} pointerEvents="none" />
                      </g>
                    );
                  })}
              </g>
            );
          })}
          {drawing && <rect x={drawing.x} y={drawing.y} width={drawing.width} height={drawing.height} fill="none" stroke="var(--color-accent)" strokeWidth={px(3)} strokeDasharray={`${px(6)} ${px(4)}`} pointerEvents="none" />}
        </svg>
      </div>

      <div className="bg-panel border-t lg:border-t-0 lg:border-l border-line p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:w-80 space-y-3 sticky bottom-0 lg:static lg:overflow-y-auto">
        <p className="text-lg font-semibold" aria-live="polite">{n === 1 ? "1 item found" : `${n} items found`}</p>
        {n === 0 && <p className="text-sm text-muted">No boxes yet. Tap Add box, then drag around an item.</p>}
        <div role="group" aria-label="Pick boxes" className="flex flex-wrap gap-2">
          {order.map((b) => (
            <button
              key={b.id}
              type="button"
              aria-pressed={sel.includes(b.id)}
              aria-label={`Box ${number(b)}${isLow(b) ? ", not sure" : ""}`}
              onClick={() => setReview((r) => pick(r, b.id, several))}
              className={`size-11 rounded-control border text-sm font-semibold ${sel.includes(b.id) ? "bg-accent-soft border-accent text-accent" : isLow(b) ? "border-dashed border-warn text-warn bg-panel" : "bg-panel border-control"}`}
            >
              {number(b)}
            </button>
          ))}
        </div>
        <Button aria-pressed={several} className={several ? "bg-accent-soft! border-accent w-full" : "w-full"} onClick={() => setSeveral((v) => !v)}>Select several</Button>
        {lowSel && (
          <div className="rounded-control bg-warn-soft text-warn p-2 space-y-2">
            <p className="text-sm font-semibold">Not sure — keep?</p>
            <div className="flex gap-2">
              <Button onClick={() => keep(lowSel.id)}>Keep</Button>
              <Button onClick={remove}>Remove</Button>
            </div>
          </div>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Button aria-pressed={adding} className={adding ? "bg-accent-soft! border-accent" : ""} onClick={() => setAdding((a) => !a)}>{adding ? "Drag on the photo" : "Add box"}</Button>
          <Button disabled={!canMerge(review)} onClick={merge}>{mergeLabel(sel.length)}</Button>
          <Button disabled={!sel.length} onClick={remove}>Remove</Button>
          <div className="grid grid-cols-2 gap-2">
            <Button disabled={!review.past.length} onClick={() => setReview(undo)} aria-label="Undo">Undo</Button>
            <Button disabled={!review.future.length} onClick={() => setReview(redo)} aria-label="Redo">Redo</Button>
          </div>
        </div>
        <p className="text-sm text-muted hidden lg:block">Arrow keys nudge (Shift for more). Shift+click adds to the selection. Delete removes. Ctrl+Z undoes.</p>
        <Button kind="primary" className="w-full" disabled={n === 0 || phase === "saving"} onClick={confirm}>
          {phase === "saving" ? "Making photos…" : n === 1 ? "Make 1 photo" : `Make ${n} photos`}
        </Button>
      </div>
    </div>
  );
}

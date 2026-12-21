import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { brushPoints, edit, editText, isBrushFull, MAX_BRUSH_POINTS, MAX_STROKE_POINTS, type EditState, type Rect, type Stroke } from "../editor/editState";
import {
  asManual, croppedSize, moveCrop, outputSize, outputToPhoto, resizeCrop, snapToMiddle, type Handle, type Point,
} from "../editor/geometry";
import { Renderer, textBounds, type Pictures } from "../editor/render";
import { PREVIEW_SIDE } from "./pictures";
import type { ToolName } from "./tools";
import { IconButton } from "./ui";

export interface BrushSettings {
  mode: Stroke["mode"];
  /** Width on screen in CSS pixels, so zooming in gives a finer brush. */
  size: number;
}

interface StageProps {
  state: EditState;
  pictures: Pictures;
  tool: ToolName | null;
  brush: BrushSettings;
  /** Width divided by height that the crop keeps, in fractions of the turned photo. */
  cropRatio?: number;
  selectedText?: string;
  fontsReady: boolean;
  /** Changes with the same group are undone together. */
  onEdit: (state: EditState, group?: string) => void;
  onSelectText: (id: string | undefined) => void;
  /** True while a finger or the mouse is changing something. */
  onTouching: (touching: boolean) => void;
  /** Background removal is running. */
  sweeping: boolean;
  children?: ReactNode;
}

type Gesture =
  | { kind: "subject"; start: Point; from: EditState; manual: { x: number; y: number }; group: string }
  | { kind: "text"; id: string; start: Point; from: EditState; group: string }
  | { kind: "crop"; handle: Handle | null; start: Point; from: EditState; group: string }
  | { kind: "paint"; stroke: Stroke; from: EditState; touch: boolean; last: Point }
  | { kind: "scale"; distance: number; from: EditState; textId?: string; group: string }
  | { kind: "view"; distance: number; middle: Point; from: View };

interface View {
  zoom: number;
  x: number;
  y: number;
}

const WHOLE: View = { zoom: 1, x: 0, y: 0 };
const MAX_ZOOM = 8;
const MARGIN = 16;
const HANDLE_REACH = 28;
const LOUPE = 120;
const HANDLES: Handle[] = ([-1, 0, 1] as const).flatMap((y) => ([-1, 0, 1] as const).map((x) => ({ x, y }))).filter((h) => h.x || h.y);

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const middle = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const inside = (p: Point, r: Rect, slack = 0) =>
  p.x >= r.x - slack && p.x <= r.x + r.width + slack && p.y >= r.y - slack && p.y <= r.y + r.height + slack;

/** The whole turned photo, so the crop box can be drawn over it. */
const uncropped = (state: EditState): EditState => ({
  ...state,
  crop: { x: 0, y: 0, width: 1, height: 1 },
  subject: { mode: "manual", x: 0.5, y: 0.5, scale: 1 },
  shadow: null,
  texts: [],
  output: null,
});

let gestureCount = 0;

/** Shows the photo and turns touches on it into edits. */
export function Stage(props: StageProps) {
  const { state, pictures, tool, brush, cropRatio, selectedText, fontsReady, onEdit, onSelectText, onTouching, sweeping, children } = props;
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const loupe = useRef<HTMLCanvasElement>(null);
  const fading = useRef<HTMLCanvasElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const [renderer] = useState(() => new Renderer());
  const [area, setArea] = useState({ width: 0, height: 0 });
  const [view, setView] = useState(WHOLE);
  const [guides, setGuides] = useState({ x: false, y: false });
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<Gesture | null>(null);
  const frame = useRef(0);

  const cropping = tool === "crop";
  const painting = tool === "touchup" && state.source.removeBackground;
  const shown = cropping ? uncropped(state) : state;
  const out = outputSize(shown, pictures.photo);
  const fit = Math.max(0, Math.min((area.width - 2 * MARGIN) / out.width, (area.height - 2 * MARGIN) / out.height));
  const zoom = cropping ? 1 : view.zoom;
  const width = out.width * fit * zoom;
  const height = out.height * fit * zoom;
  const rect: Rect = {
    x: (area.width - width) / 2 + (cropping ? 0 : view.x),
    y: (area.height - height) / 2 + (cropping ? 0 : view.y),
    width,
    height,
  };

  useLayoutEffect(() => {
    const element = box.current!;
    const measure = () => setArea({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The old picture fades out over the new one when the background goes or comes back
  const lastPhoto = useRef(pictures.photo.image);
  useLayoutEffect(() => {
    if (lastPhoto.current === pictures.photo.image) return;
    lastPhoto.current = pictures.photo.image;
    const from = canvas.current!;
    const over = fading.current!;
    if (from.width === 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    over.width = from.width;
    over.height = from.height;
    over.getContext("2d")!.drawImage(from, 0, 0);
    over.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: "both" });
  }, [pictures.photo.image]);

  const draw = () => {
    if (!canvas.current || rect.width < 1) return;
    const active = gesture.current;
    const paint = active?.kind === "paint" ? active : undefined;
    const current = paint ? { ...paint.from, brush: [...paint.from.brush, paint.stroke] } : shown;
    const maxSide = Math.min(PREVIEW_SIDE, Math.max(rect.width, rect.height) * Math.min(window.devicePixelRatio, 3));
    renderer.render(canvas.current, fontsReady ? current : { ...current, texts: [] }, pictures, {
      maxSide,
      ghost: painting && brush.mode === "restore",
    });
    drawLoupe(paint);
  };
  const latestDraw = useRef(draw);
  /** However many changes arrive, the photo is drawn once per screen refresh. */
  const schedule = () => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => latestDraw.current());
  };
  useLayoutEffect(() => {
    latestDraw.current = draw;
    schedule();
  });
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  // Zoom belongs to painting. In other tools a pinch resizes the item instead
  useEffect(() => setView(WHOLE), [tool]);

  /** A finger hides what it paints, so the spot is shown larger in a corner. */
  const drawLoupe = (paint: Extract<Gesture, { kind: "paint" }> | undefined) => {
    const target = loupe.current;
    if (!target || !canvas.current) return;
    target.hidden = !paint?.touch;
    if (!paint?.touch) return;
    const { last } = paint;
    target.style.left = last.x < LOUPE * 1.5 && last.y < LOUPE * 1.5 ? `${area.width - LOUPE - 8}px` : "8px";
    const ratio = canvas.current.width / rect.width;
    const seen = LOUPE / 2; // Twice the size on screen
    const ctx = target.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, target.width, target.height);
    ctx.drawImage(
      canvas.current, (last.x - rect.x - seen / 2) * ratio, (last.y - rect.y - seen / 2) * ratio, seen * ratio, seen * ratio,
      0, 0, target.width, target.height,
    );
    ctx.beginPath();
    ctx.arc(target.width / 2, target.height / 2, brush.size * (target.width / LOUPE), 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#000000";
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();
  };

  const local = (e: { clientX: number; clientY: number }): Point => {
    const bounds = box.current!.getBoundingClientRect();
    return { x: e.clientX - bounds.left, y: e.clientY - bounds.top };
  };
  const toOutput = (p: Point): Point => ({
    x: ((p.x - rect.x) / rect.width) * out.width,
    y: ((p.y - rect.y) / rect.height) * out.height,
  });
  /** Moving starts from where the product is, also when it was centered automatically. */
  const withManualPlace = (from: EditState): EditState =>
    from.subject.mode === "manual"
      ? from
      : edit(from, { subject: asManual(renderer.place(from, pictures, out), croppedSize(from, pictures.photo), out) });

  const zoomAt = (point: Point, factor: number) =>
    setView((v) => {
      const next = Math.max(1, Math.min(MAX_ZOOM, v.zoom * factor));
      if (next === 1) return WHOLE;
      const change = next / v.zoom;
      const cx = point.x - area.width / 2;
      const cy = point.y - area.height / 2;
      return { zoom: next, x: cx - (cx - v.x) * change, y: cy - (cy - v.y) * change };
    });

  const latestWheel = useRef((_: WheelEvent) => {});
  useEffect(() => {
    latestWheel.current = (e) => {
      e.preventDefault();
      if (cropping) return;
      if (e.ctrlKey || e.metaKey) zoomAt(local(e), Math.exp(-e.deltaY * 0.01));
      else if (view.zoom > 1) setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
  });
  useEffect(() => {
    // React's own wheel listener can't stop the page from zooming
    const element = box.current!;
    const wheel = (e: WheelEvent) => latestWheel.current(e);
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, []);

  const addPoint = (paint: Extract<Gesture, { kind: "paint" }>, p: Point) => {
    const place = renderer.place(paint.from, pictures, out);
    const at = outputToPhoto(toOutput(p), place, paint.from);
    paint.stroke.points.push(at.x, at.y);
    paint.last = p;
  };
  const commitPaint = (paint: Extract<Gesture, { kind: "paint" }>) =>
    onEdit(edit(paint.from, { brush: [...paint.from.brush, paint.stroke] }));

  const startPinch = () => {
    const [a, b] = [...pointers.current.values()];
    const active = gesture.current;
    // A second finger that comes a moment later means zooming, not painting
    if (active?.kind === "paint" && active.stroke.points.length > 16) commitPaint(active);
    gesture.current = null;
    if (cropping) return;
    if (tool === "touchup") {
      gesture.current = { kind: "view", distance: distance(a, b), middle: middle(a, b), from: view };
    } else if (selectedText || state.source.removeBackground || state.output) {
      const from = selectedText ? state : withManualPlace(state);
      gesture.current = { kind: "scale", distance: distance(a, b), from, textId: selectedText, group: `pinch-${++gestureCount}` };
    }
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || pointers.current.size >= 2) return;
    if ((e.target as Element).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    onTouching(true);
    if (pointers.current.size === 2) return startPinch();
    const group = `drag-${++gestureCount}`;

    if (cropping) {
      const at = (h: Handle) => ({
        x: rect.x + rect.width * (state.crop.x + (state.crop.width * (h.x + 1)) / 2),
        y: rect.y + rect.height * (state.crop.y + (state.crop.height * (h.y + 1)) / 2),
      });
      const usable = HANDLES.filter((h) => !cropRatio || (h.x && h.y));
      const nearest = usable.toSorted((a, b) => distance(at(a), p) - distance(at(b), p))[0];
      const handle = distance(at(nearest), p) < HANDLE_REACH ? nearest : null;
      gesture.current = { kind: "crop", handle, start: p, from: state, group };
      return;
    }
    if (painting) {
      if (isBrushFull(state.brush)) return; // The panel says so
      const from = withManualPlace(state);
      const place = renderer.place(from, pictures, out);
      const outputPixels = (brush.size / rect.width) * out.width;
      const photoPixels = (outputPixels * croppedSize(from, pictures.photo).width) / place.width;
      const size = photoPixels / Math.min(pictures.photo.width, pictures.photo.height);
      const paint = { kind: "paint" as const, stroke: { mode: brush.mode, size, points: [] }, from, touch: e.pointerType !== "mouse", last: p };
      addPoint(paint, p);
      gesture.current = paint;
      schedule();
      return;
    }
    const at = toOutput(p);
    const slack = (12 / rect.width) * out.width;
    const text = fontsReady ? state.texts.findLast((t) => inside(at, textBounds(t, out), slack)) : undefined;
    onSelectText(text?.id);
    if (text) {
      gesture.current = { kind: "text", id: text.id, start: p, from: state, group };
    } else if (state.source.removeBackground || state.output) {
      const from = withManualPlace(state);
      if (from.subject.mode === "manual") gesture.current = { kind: "subject", start: p, from, manual: from.subject, group };
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    const p = local(e);
    if (ring.current) {
      ring.current.hidden = !painting || e.pointerType !== "mouse";
      ring.current.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -50%)`;
    }
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, p);
    const active = gesture.current;
    if (!active) return;

    if (active.kind === "view" || active.kind === "scale") {
      if (pointers.current.size < 2) return;
      const [a, b] = [...pointers.current.values()];
      const factor = distance(a, b) / Math.max(1, active.distance);
      if (active.kind === "view") {
        const next = Math.max(1, Math.min(MAX_ZOOM, active.from.zoom * factor));
        const now = middle(a, b);
        const change = next / active.from.zoom;
        const cx = active.middle.x - area.width / 2;
        const cy = active.middle.y - area.height / 2;
        setView(next === 1 ? WHOLE : {
          zoom: next,
          x: cx - (cx - active.from.x) * change + now.x - active.middle.x,
          y: cy - (cy - active.from.y) * change + now.y - active.middle.y,
        });
      } else if (active.textId) {
        const text = active.from.texts.find((t) => t.id === active.textId);
        if (text) onEdit(editText(active.from, text.id, { size: text.size * factor }), active.group);
      } else if (active.from.subject.mode === "manual") {
        const { subject } = active.from;
        onEdit(edit(active.from, { subject: { ...subject, scale: subject.scale * factor } }), active.group);
      }
      return;
    }
    if (active.kind === "paint") {
      if (distance(p, active.last) < 2) return;
      addPoint(active, p);
      const left = Math.min(MAX_STROKE_POINTS, MAX_BRUSH_POINTS - brushPoints(active.from.brush));
      if (active.stroke.points.length >= left * 2) {
        commitPaint(active);
        gesture.current = null;
      }
      schedule();
      return;
    }
    const dx = (p.x - active.start.x) / rect.width;
    const dy = (p.y - active.start.y) / rect.height;
    if (active.kind === "crop") {
      const { crop } = active.from;
      const next = active.handle ? resizeCrop(crop, active.handle, dx, dy, cropRatio) : moveCrop(crop, dx, dy);
      onEdit(edit(active.from, { crop: next }), active.group);
      return;
    }
    // A tap wobbles a little and shouldn't move anything
    if (distance(p, active.start) < 4 && !guides.x && !guides.y) return;
    const start = active.kind === "subject" ? active.manual : active.from.texts.find((t) => t.id === active.id);
    if (!start) return;
    const x = snapToMiddle(start.x + dx);
    const y = snapToMiddle(start.y + dy);
    setGuides({ x: x === 0.5, y: y === 0.5 });
    if (active.kind === "text") onEdit(editText(active.from, active.id, { x, y }), active.group);
    else if (active.from.subject.mode === "manual") {
      onEdit(edit(active.from, { subject: { ...active.from.subject, x, y } }), active.group);
    }
  };

  const onPointerEnd = (e: PointerEvent) => {
    if (!pointers.current.delete(e.pointerId)) return;
    if (pointers.current.size === 0) onTouching(false);
    const active = gesture.current;
    gesture.current = null;
    setGuides({ x: false, y: false });
    if (active?.kind === "paint" && e.type !== "pointercancel") commitPaint(active);
    schedule();
  };

  const selected = !cropping && !painting && fontsReady ? state.texts.find((t) => t.id === selectedText) : undefined;
  const outline = selected && textBounds(selected, out);
  const place = (r: Rect, whole: { width: number; height: number }) => ({
    left: rect.x + (r.x / whole.width) * rect.width,
    top: rect.y + (r.y / whole.height) * rect.height,
    width: (r.width / whole.width) * rect.width,
    height: (r.height / whole.height) * rect.height,
  });

  return (
    <div
      ref={box}
      data-stage
      className={`relative flex-1 min-w-0 min-h-0 overflow-hidden bg-paper touch-none select-none ${painting ? "cursor-none" : cropping ? "" : "cursor-move"}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onPointerLeave={() => ring.current && (ring.current.hidden = true)}
    >
      <canvas ref={canvas} role="img" aria-label="Your photo with the edits so far" className="absolute max-w-none checkerboard shadow-photo" style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }} />
      <canvas ref={fading} aria-hidden className="absolute max-w-none pointer-events-none" style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height, opacity: 0 }} />
      {sweeping && !cropping && (
        <div className="absolute overflow-hidden pointer-events-none motion-reduce:hidden" style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}>
          <div className="size-full animate-sweep bg-linear-to-r from-transparent via-white/40 to-transparent" />
        </div>
      )}
      {guides.x && <div className="absolute w-px bg-accent pointer-events-none" style={{ left: rect.x + rect.width / 2, top: rect.y, height: rect.height }} />}
      {guides.y && <div className="absolute h-px bg-accent pointer-events-none" style={{ top: rect.y + rect.height / 2, left: rect.x, width: rect.width }} />}
      {outline && <div className="absolute border-2 border-dashed border-accent rounded pointer-events-none" style={place({ x: outline.x - outline.height * 0.05, y: outline.y, width: outline.width + outline.height * 0.1, height: outline.height }, out)} />}
      {cropping && (
        <div className="absolute border-2 border-white pointer-events-none" style={{ ...place(state.crop, { width: 1, height: 1 }), boxShadow: "0 0 0 9999px rgb(0 0 0 / 0.55)" }}>
          {HANDLES.filter((h) => !cropRatio || (h.x && h.y)).map((h) => (
            <span key={`${h.x}${h.y}`} className="absolute size-5 -translate-1/2 rounded-full bg-white border-2 border-accent" style={{ left: `${(h.x + 1) * 50}%`, top: `${(h.y + 1) * 50}%` }} />
          ))}
        </div>
      )}
      <div ref={ring} hidden className="absolute left-0 top-0 rounded-full border-2 border-white outline outline-black pointer-events-none" style={{ width: brush.size, height: brush.size }} />
      <canvas ref={loupe} hidden width={LOUPE * 2} height={LOUPE * 2} className="absolute top-2 rounded-full border-2 border-white shadow-lg pointer-events-none" style={{ width: LOUPE, height: LOUPE }} />
      {(painting || view.zoom > 1) && !cropping && (
        <div className="absolute bottom-2 right-2 flex rounded-control bg-panel shadow-float cursor-default">
          <IconButton icon="minus" label="Zoom out" disabled={view.zoom === 1} onClick={() => zoomAt({ x: area.width / 2, y: area.height / 2 }, 1 / 1.5)} />
          <IconButton icon="plus" label="Zoom in" disabled={view.zoom >= MAX_ZOOM} onClick={() => zoomAt({ x: area.width / 2, y: area.height / 2 }, 1.5)} />
        </div>
      )}
      {children}
    </div>
  );
}

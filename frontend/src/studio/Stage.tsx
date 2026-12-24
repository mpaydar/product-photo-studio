import type { Edge as StraightLine } from "../editor/straightEdge";
import { alongOutline, cutoutMap, type AlphaMap } from "./edge";
import { focusView, onFocusRequest, onZoomRequest } from "./zoom";
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { brushPoints, edit, editText, isBrushFull, MAX_BRUSH_POINTS, MAX_STROKE_POINTS, type EditState, type Rect, type Stroke } from "../editor/editState";
import {
  asManual, croppedSize, moveCrop, outputSize, outputToPhoto, resizeCrop, snapToMiddle, type Handle, type Point,
} from "../editor/geometry";
import { Renderer, TEXT_PLACEHOLDER, textBounds, type Pictures } from "../editor/render";
import { PREVIEW_SIDE } from "./pictures";
import type { Box, TapPoint } from "./select";
import { boxToOutput, fingerprint, photoToOutput, TAP_MOVE_PX, TAP_MS } from "./tap";
import { drawMarks } from "./tapMarks";
import type { ToolName } from "./tools";
import type { Mark, Ring, Tap } from "./useTaps";

export interface BrushSettings {
  mode: Stroke["mode"];
  /** Width on screen in CSS pixels, so zooming in gives a finer brush. */
  size: number;
  /**
   * The Straight edge, while it's on: its ends in fractions of the photo before turning, or "place" until the stage
   * has put it across the middle. Never an edit: only the strokes painted with it keep it.
   */
  edge?: StraightLine | "place";
}

interface StageProps {
  /** The Straight edge was placed or its ends moved. */
  onEdge?: (edge: StraightLine) => void;
  state: EditState;
  /** eBay's rule on added text applies: each text gets a small "eBay" marker, which shows the note again. Never drawn into files. */
  ruleMarker?: () => void;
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
  /** Fix cutout's Tap mode: a tap chooses an object instead of painting. */
  tapping?: boolean;
  /** A tap's question is open; cancels counts its Cancels. */
  asking?: boolean;
  cancels?: number;
  onTap?: (tap: Tap) => void;
  /** Start over: the whole photo, slightly dimmed, in its own colours. */
  wholePhoto?: boolean;
  marks?: Mark[];
  /** Taps still being worked on, with a spinning ring each. */
  waiting?: TapPoint[];
  rings?: Ring[];
  /** A note beside a place on the photo, with a dashed ring around the place. */
  /** Without content only the ring is drawn; the note is then shown elsewhere. */
  callout?: { box: Box; content?: ReactNode };
  /** Next/previous photo: a one-finger touch that isn't on a text swipes instead of moving the item. */
  swipe?: StageSwipe;
  /** The CSS background behind the photo: the product's colour wash (Spotlight §2). UI only, never in the file. */
  wash?: string;
  /** Room kept free at the top for the phone's stage row (Compare, Undo), so the photo never sits under it. */
  top?: number;
  /** Room round the photo: 16 px, or more on a computer, so the wash shows round the product (Spotlight §5.4). */
  margin?: number;
  /** Room kept free at the bottom for the bars over the stage (a computer's status and notes). */
  bottom?: number;
  /** Fix cutout's Edge mode: a stroke paints a band instead of changing pixels. */
  edge?: StageEdge;
  /** After each Erase or Bring back stroke: whether it ran along the cutout's outline (for Edge's nudge). */
  onStroke?: (alongOutline: boolean) => void;
}

/** Edge's bands on the stage. Widths are in pixels of the 1600 px output, scaled to the photo's long side. */
export interface StageEdge {
  bands: { points: TapPoint[]; width: number }[];
  /** Sent and being refined: they shimmer. */
  sent: { points: TapPoint[]; width: number }[];
  /** The band's width for the next stroke. */
  width: number;
  onBand: (points: TapPoint[]) => void;
  /** Shown behind the cutout instead of the chosen background, while in Edge. Never saved. */
  backdrop: "light" | "dark" | "photo";
}

export interface StageSwipe {
  /** Sideways distance so far, in CSS pixels. `blocked`: the item leaves no room to swipe, so it only gives a little. */
  onMove: (dx: number, blocked: boolean) => void;
  /** The finger lifted; nothing when the gesture turned into something else. A blocked swipe bounces back. */
  onEnd: (track?: { dx: number; dy: number; time: number }, blocked?: boolean) => void;
  /** Where the photo frame sits across the stage, in CSS pixels, so the chevrons can sit beside it. */
  onFrame?: (frame: { left: number; right: number }) => void;
}

/** The share of the item that a drag always leaves inside the frame. */
const KEEP_IN_FRAME = 0.2;

/** Wider than this share of the stage, the item leaves no room to swipe. */
const SWIPE_MAX_ITEM = 0.85;

type Gesture =
  | { kind: "subject"; start: Point; from: EditState; manual: { x: number; y: number }; item: Rect; group: string }
  | { kind: "text"; id: string; start: Point; from: EditState; group: string }
  | { kind: "crop"; handle: Handle | null; start: Point; from: EditState; group: string }
  | { kind: "paint"; stroke: Stroke; from: EditState; touch: boolean; last: Point }
  | { kind: "scale"; distance: number; from: EditState; textId?: string; group: string }
  | { kind: "view"; distance: number; middle: Point; from: View }
  | { kind: "tap"; start: Point; time: number }
  | { kind: "swipe"; start: Point; time: number; dx: number; dy: number; decided: boolean; vertical: boolean; blocked: boolean }
  | { kind: "band"; points: TapPoint[]; last: Point; touch: boolean; ring: number; straight: boolean };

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
  const { state: given, pictures, tool, brush, cropRatio, selectedText, fontsReady, onEdit, onSelectText, onTouching, sweeping, children } = props;
  const { tapping = false, onTap, wholePhoto = false, marks = [], waiting = [], rings = [], callout, swipe, edge, onStroke } = props;
  const [liveBand, setLiveBand] = useState<TapPoint[]>([]);
  // Fix cutout shows the item on white, with what was removed faintly behind it
  const state: EditState = tapping
    ? { ...given, background: { kind: "color", color: "#ffffff" }, shadow: null, ...(wholePhoto && { source: { ...given.source, removeBackground: false } }) }
    : given;
  const marksCanvas = useRef<HTMLCanvasElement>(null);
  const calloutSize = useRef({ height: 0 });
  const [marksDrawn, setMarksDrawn] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const loupe = useRef<HTMLCanvasElement>(null);
  const fading = useRef<HTMLCanvasElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const [renderer] = useState(() => new Renderer());
  const [probeRenderer] = useState(() => new Renderer());
  const [area, setArea] = useState({ width: 0, height: 0 });
  const [view, setView] = useState(WHOLE);
  // Cancel on a tap's question goes back to the view from when it was asked. Runs before the effect below,
  // which forgets that view once the question is answered
  const asked = useRef<View | null>(null);
  useEffect(() => {
    if (props.cancels && asked.current) setView(asked.current);
    asked.current = null;
  }, [props.cancels]);
  useEffect(() => {
    if (props.asking) asked.current ??= view;
    else asked.current = null;
  }, [props.asking, view]);
  const [guides, setGuides] = useState({ x: false, y: false });
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<Gesture | null>(null);
  const frame = useRef(0);

  const cropping = tool === "crop";
  const edging = tool === "touchup" && state.source.removeBackground && !tapping && Boolean(edge);
  const painting = tool === "touchup" && state.source.removeBackground && !tapping && !edge;
  /** The Straight edge strokes stop at, while it's on and placed. */
  const straight = painting && Array.isArray(brush.edge) ? brush.edge : undefined;
  const shiftStart = useRef<{ x: number; y: number }>(undefined);
  const shown = cropping ? uncropped(state) : state;
  const out = outputSize(shown, pictures.photo);
  const top = props.top ?? 0;
  const margin = props.margin ?? MARGIN;
  const bottom = props.bottom ?? 0;
  const fit = Math.max(0, Math.min((area.width - 2 * margin) / out.width, (area.height - top - bottom - 2 * margin) / out.height));
  const zoom = cropping ? 1 : view.zoom;
  const width = out.width * fit * zoom;
  const height = out.height * fit * zoom;
  const rect: Rect = {
    x: (area.width - width) / 2 + (cropping ? 0 : view.x),
    y: top + (area.height - top - bottom - height) / 2 + (cropping ? 0 : view.y),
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
    const band = active?.kind === "band" ? active : undefined;
    const current = paint ? { ...paint.from, brush: [...paint.from.brush, paint.stroke] } : shown;
    const maxSide = Math.min(PREVIEW_SIDE, Math.max(rect.width, rect.height) * Math.min(window.devicePixelRatio, 3));
    // In Edge the chosen background would hide the very rim being fixed: a backdrop for judging it instead
    const judged = edging ? { ...current, background: { kind: "transparent" as const }, shadow: null } : current;
    renderer.render(canvas.current, fontsReady ? judged : { ...judged, texts: [] }, pictures, {
      maxSide,
      // Tapping keeps the cutout in front, the original only just visible behind it
      // Edge too: what was removed shows faintly, which is how a missing rim is seen at all
      ghost: painting && brush.mode === "restore" ? true : edging && edge?.backdrop === "photo" ? 0.4 : (tapping && !wholePhoto) || edging ? 0.15 : false,
    });
    drawLoupe(paint ? { touch: paint.touch, last: paint.last, ring: brush.size } : band);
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

  // Pointer moves show the brush's circle; leaving by keyboard makes none, so it goes here
  useLayoutEffect(() => {
    if (!painting && ring.current) ring.current.hidden = true;
  }, [painting]);
  const reportFrame = swipe?.onFrame;
  useEffect(() => {
    if (area.width >= 1) reportFrame?.({ left: rect.x, right: area.width - rect.x - rect.width });
  }, [reportFrame, rect.x, rect.width, area.width]);

  // Highlights are drawn on their own canvas, so the photo isn't drawn again for them
  const marksKey = marks.map((m) => m.style + fingerprint(m.mask)).join();
  useLayoutEffect(() => {
    const target = marksCanvas.current;
    if (!target || rect.width < 1) return;
    const ratio = Math.min(window.devicePixelRatio, 2);
    target.width = Math.round(rect.width * ratio);
    target.height = Math.round(rect.height * ratio);
    const place = renderer.place(state, pictures, out);
    const scale = target.width / out.width;
    const ready = drawMarks(target, marks, place, state, scale);
    if (ready !== true) void ready.then(() => setMarksDrawn((n) => n + 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marksKey, rect.width, rect.height, rect.x, rect.y, marksDrawn, given.crop, given.orient, given.subject, pictures.photo, wholePhoto]);
  // Zoom belongs to painting. In other tools a pinch resizes the item instead
  useEffect(() => setView(WHOLE), [tool]);

  /** A finger hides what it paints, so the spot is shown larger in a corner. */
  const drawLoupe = (at: { touch: boolean; last: Point; ring: number } | undefined) => {
    const target = loupe.current;
    if (!target || !canvas.current) return;
    target.hidden = !at?.touch;
    if (!at?.touch) return;
    const { last } = at;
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
    ctx.arc(target.width / 2, target.height / 2, at.ring * (target.width / LOUPE), 0, Math.PI * 2);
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
      const cy = point.y - (top + (area.height - top - bottom) / 2);
      return { zoom: next, x: cx - (cx - v.x) * change, y: cy - (cy - v.y) * change };
    });

  // The Erase panel's zoom buttons zoom around the middle
  const latestZoom = useRef(zoomAt);
  latestZoom.current = zoomAt;
  const centre = useRef({ x: 0, y: 0 });
  centre.current = { x: area.width / 2, y: top + (area.height - top - bottom) / 2 };
  useEffect(() => onZoomRequest((factor) => latestZoom.current(centre.current, factor)), []);
  const latestFocus = useRef((points: [number, number][]) => {
    void points;
  });
  latestFocus.current = (points) => {
    if (points.length === 0 || area.width < 1) return;
    const place = renderer.place(state, pictures, out);
    const at = points.map(([x, y]) => photoToOutput({ x, y }, place, state));
    const xs = at.map((p) => p.x);
    const ys = at.map((p) => p.y);
    const box = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
    setView(focusView(box, out, area, fit));
  };
  useEffect(() => onFocusRequest((points) => latestFocus.current(points)), []);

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
  /** A band's points are fractions of the unturned photo, as for brush strokes and taps. Below 0 or above 1 beside the photo. */
  const addBandPoint = (band: Extract<Gesture, { kind: "band" }>, p: Point) => {
    const place = renderer.place(state, pictures, out);
    const at = outputToPhoto(toOutput(p), place, state);
    const point: TapPoint = [at.x, at.y];
    // Shift-drag: a straight band from where it started, for the straight edges of laptops, consoles and monitors
    if (band.straight && band.points.length > 0) band.points.splice(1, band.points.length - 1, point);
    else band.points.push(point);
    band.last = p;
    setLiveBand([...band.points]);
  };
  const commitPaint = (paint: Extract<Gesture, { kind: "paint" }>) => {
    onEdit(edit(paint.from, { brush: [...paint.from.brush, paint.stroke] }));
    if (onStroke) {
      const map = alphaMap();
      if (map) onStroke(alongOutline(paint.stroke.points, map));
    }
  };
  const alphaMap = (): AlphaMap | undefined => (state.source.removeBackground ? cutoutMap(pictures.photo) : undefined);

  const startPinch = () => {
    const [a, b] = [...pointers.current.values()];
    const active = gesture.current;
    if (active?.kind === "swipe") swipe?.onEnd();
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

  /** When the item is nearly as wide as the stage there is no room to swipe: a swipe bounces, the chevrons and menu remain. */
  const noRoomToSwipe = (item: Rect) => (item.width / out.width) * rect.width > SWIPE_MAX_ITEM * area.width;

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
    if (tapping) {
      gesture.current = { kind: "tap", start: p, time: performance.now() };
      return;
    }
    if (edging) {
      const place = renderer.place(state, pictures, out);
      const ring = edge!.width * ((Math.max(place.width, place.height) / out.width) * rect.width / 1600);
      const band = { kind: "band" as const, points: [] as TapPoint[], last: p, touch: e.pointerType !== "mouse", ring: Math.max(4, ring), straight: e.shiftKey };
      addBandPoint(band, p);
      gesture.current = band;
      schedule();
      return;
    }
    // Computer: Shift-click two points places the Straight edge's ends in one go
    if (painting && brush.edge && e.shiftKey && e.pointerType === "mouse" && props.onEdge) {
      const place = renderer.place(state, pictures, out);
      const at = outputToPhoto(toOutput(p), place, state);
      if (!shiftStart.current) shiftStart.current = at;
      else {
        if (Math.hypot(at.x - shiftStart.current.x, at.y - shiftStart.current.y) > 1e-3) props.onEdge([shiftStart.current.x, shiftStart.current.y, at.x, at.y]);
        shiftStart.current = undefined;
      }
      gesture.current = null;
      return;
    }
    if (painting) {
      if (isBrushFull(state.brush)) return; // The panel says so
      const from = withManualPlace(state);
      const place = renderer.place(from, pictures, out);
      const outputPixels = (brush.size / rect.width) * out.width;
      const photoPixels = (outputPixels * croppedSize(from, pictures.photo).width) / place.width;
      const size = photoPixels / Math.min(pictures.photo.width, pictures.photo.height);
      // With the Straight edge on, the stroke keeps the line: it paints only on the side where it starts
      const paint = { kind: "paint" as const, stroke: { mode: brush.mode, size, points: [] as number[], ...(straight && { edge: straight }) }, from, touch: e.pointerType !== "mouse", last: p };
      addPoint(paint, p);
      gesture.current = paint;
      schedule();
      return;
    }
    const at = toOutput(p);
    const slack = (12 / rect.width) * out.width;
    const text = fontsReady ? state.texts.findLast((t) => inside(at, textBounds(t, out), slack)) : undefined;
    onSelectText(text?.id);
    // The item moves only from a drag that starts on it (its box plus 12 px), in every tool
    const item = renderer.itemRect(state, pictures, out);
    if (text) {
      gesture.current = { kind: "text", id: text.id, start: p, from: state, group };
    } else if (inside(at, item, slack) && inside(at, { x: 0, y: 0, ...out }) && (state.source.removeBackground || state.output)) {
      // Outside the photo frame is never on the item, even when the item reaches its edge
      const from = withManualPlace(state);
      if (from.subject.mode === "manual") gesture.current = { kind: "subject", start: p, from, manual: from.subject, item: renderer.itemCore(from, pictures, out), group };
    } else if (swipe && e.pointerType !== "mouse") {
      gesture.current = { kind: "swipe", start: p, time: performance.now(), dx: 0, dy: 0, decided: false, vertical: false, blocked: noRoomToSwipe(item) };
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
        const cy = active.middle.y - (top + (area.height - top - bottom) / 2);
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
    if (active.kind === "tap") return;
    if (active.kind === "swipe") {
      active.dx = p.x - active.start.x;
      active.dy = p.y - active.start.y;
      // Its first 10 px decide: a gesture that starts more up-and-down than sideways is never a swipe
      if (!active.decided) {
        if (Math.hypot(active.dx, active.dy) < 10) return;
        active.decided = true;
        active.vertical = Math.abs(active.dy) > Math.abs(active.dx);
      }
      if (!active.vertical) swipe?.onMove(active.dx, active.blocked);
      return;
    }
    if (active.kind === "band") {
      if (distance(p, active.last) < 3) return;
      addBandPoint(active, p);
      schedule();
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
      // At least a fifth of the item always stays inside the frame, so it can't be lost off the edge
      const keep = (to: number, from: number, at: number, size: number, whole: number) => {
        const shift = Math.min(whole - KEEP_IN_FRAME * size - at, Math.max(-(1 - KEEP_IN_FRAME) * size - at, (to - from) * whole));
        return from + shift / whole;
      };
      const { item } = active;
      const kept = { x: keep(x, start.x, item.x, item.width, out.width), y: keep(y, start.y, item.y, item.height, out.height) };
      onEdit(edit(active.from, { subject: { ...active.from.subject, ...kept } }), active.group);
    }
  };

  const onPointerEnd = (e: PointerEvent) => {
    if (!pointers.current.delete(e.pointerId)) return;
    if (pointers.current.size === 0) onTouching(false);
    const active = gesture.current;
    gesture.current = null;
    setGuides({ x: false, y: false });
    if (active?.kind === "paint" && e.type !== "pointercancel") commitPaint(active);
    if (active?.kind === "swipe") {
      swipe?.onEnd(active.vertical || e.type === "pointercancel" ? undefined : { dx: active.dx, dy: active.dy, time: performance.now() - active.time }, active.blocked);
    }
    if (active?.kind === "band") {
      setLiveBand([]);
      if (e.type !== "pointercancel") edge?.onBand(active.points);
    }
    if (active?.kind === "tap" && e.type !== "pointercancel") {
      const p = local(e);
      if (distance(p, active.start) < TAP_MOVE_PX && performance.now() - active.time < TAP_MS) tapAt(active.start);
    }
    schedule();
  };

  /** Where the tap is on the unturned photo, and whether the cutout shows something there. */
  const tapAt = (p: Point) => {
    if (!onTap) return;
    const place = renderer.place(state, pictures, out);
    const at = outputToPhoto(toOutput(p), place, state);
    if (at.x < 0 || at.x > 1 || at.y < 0 || at.y > 1) return;
    onTap({ at: [at.x, at.y], visible: visibleAt(p) });
  };

  /** Draws the cutout alone, strokes included, and reads its alpha under the finger. */
  const visibleAt = (p: Point): boolean => {
    const probe = document.createElement("canvas");
    const plain: EditState = { ...given, background: { kind: "transparent" }, shadow: null, texts: [] };
    const side = Math.min(1024, Math.max(out.width, out.height));
    probeRenderer.render(probe, plain, { photo: pictures.photo }, { maxSide: side });
    const o = toOutput(p);
    const x = Math.floor((o.x / out.width) * probe.width);
    const y = Math.floor((o.y / out.height) * probe.height);
    const ctx = probe.getContext("2d", { willReadFrequently: true });
    if (!ctx || x < 0 || y < 0 || x >= probe.width || y >= probe.height) return false;
    return ctx.getImageData(x, y, 1, 1).data[3] >= 128;
  };

  const selected = !cropping && !painting && fontsReady ? state.texts.find((t) => t.id === selectedText) : undefined;
  const outline = selected && textBounds(selected, out);
  const place = (r: Rect, whole: { width: number; height: number }) => ({
    left: rect.x + (r.x / whole.width) * rect.width,
    top: rect.y + (r.y / whole.height) * rect.height,
    width: (r.width / whole.width) * rect.width,
    height: (r.height / whole.height) * rect.height,
  });

  const placeNow = (tapping || edging || rings.length > 0 || callout || (painting && brush?.edge)) && rect.width >= 1 ? renderer.place(state, pictures, out) : undefined;
  const toScreen = (o: Point) => ({ x: rect.x + (o.x / out.width) * rect.width, y: rect.y + (o.y / out.height) * rect.height });

  // ---- Straight edge: placed across the middle when turned on; its two ends are dragged onto the straight part
  const placing = painting && brush.edge === "place" && placeNow !== undefined;
  const { onEdge } = props;
  useEffect(() => {
    if (!placing || !placeNow || !onEdge) return;
    // Across the middle of the photo as shown, about 60% of its width
    const y = placeNow.y + placeNow.height / 2;
    const a = outputToPhoto({ x: placeNow.x + placeNow.width * 0.2, y }, placeNow, state);
    const b = outputToPhoto({ x: placeNow.x + placeNow.width * 0.8, y }, placeNow, state);
    onEdge([a.x, a.y, b.x, b.y]);
  });
  const straightEnds = straight && placeNow
    ? [0, 1].map((i) => toScreen(photoToOutput({ x: straight[i * 2], y: straight[i * 2 + 1] }, placeNow, state)))
    : undefined;
  const dragging = useRef<number>(undefined);
  const moveEnd = (i: number, e: PointerEvent) => {
    if (!straight || !placeNow || !onEdge) return;
    const at = outputToPhoto(toOutput(local(e)), placeNow, state);
    const next = [...straight] as StraightLine;
    next[i * 2] = at.x;
    next[i * 2 + 1] = at.y;
    // Two ends on one point make no line: the other end stays where it was
    if (Math.hypot(next[0] - next[2], next[1] - next[3]) > 1e-3) onEdge(next);
  };
  const boxOnScreen = (b: Box) => {
    const o = boxToOutput(b, placeNow!, state);
    const a = toScreen(o);
    // A thing outside the edited picture is still ringed where it can be seen, at the stage's edge
    const width = Math.min((o.width / out.width) * rect.width, area.width - 16);
    const height = Math.min((o.height / out.height) * rect.height, area.height - 16);
    const left = Math.max(8, Math.min(area.width - width - 8, a.x));
    const top = Math.max(8, Math.min(area.height - height - 8, a.y));
    return { left, top, width, height };
  };
  const calloutAt = callout && placeNow && (() => {
    const b = boxOnScreen(callout.box);
    // Beside the gap where there is room, else above or below it, never on it
    const w = Math.min(256, area.width * 0.8);
    const h = calloutSize.current.height || 170;
    const gap = 14;
    const clampX = (x: number) => Math.max(8, Math.min(area.width - w - 8, x));
    const clampY = (y: number) => Math.max(8, Math.min(area.height - h - 8, y));
    const middleY = clampY(b.top + b.height / 2 - h / 2);
    const middleX = clampX(b.left + b.width / 2 - w / 2);
    const options = [
      { room: area.width - (b.left + b.width + gap) - 8 - w, x: b.left + b.width + gap, y: middleY },
      { room: b.left - gap - 8 - w, x: b.left - gap - w, y: middleY },
      { room: area.height - (b.top + b.height + gap) - 8 - h, x: middleX, y: b.top + b.height + gap },
      { room: b.top - gap - 8 - h, x: middleX, y: b.top - gap - h },
    ];
    const fits = options.find((o) => o.room >= 0);
    // Nowhere free: the side with the most room, overlapping the least
    const best = fits ?? options.toSorted((p, q) => q.room - p.room)[0];
    return { ring: b, x: clampX(best.x), top: clampY(best.y) };
  })();

  return (
    <div
      ref={box}
      data-stage
      className={`relative flex-1 min-w-0 min-h-0 overflow-hidden bg-paper touch-none select-none ${painting ? "cursor-none" : tapping ? "cursor-pointer" : cropping ? "" : "cursor-move"}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onPointerLeave={() => ring.current && (ring.current.hidden = true)}
      style={props.wash ? { background: props.wash } : undefined}
    >
      <canvas ref={canvas} role="img" aria-label="Your photo with the edits so far" className={`absolute max-w-none ${edging && edge?.backdrop === "dark" ? "checkerboard-dark" : "checkerboard"} shadow-photo`} style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }} />
      <canvas ref={fading} aria-hidden className="absolute max-w-none pointer-events-none" style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height, opacity: 0 }} />
      {wholePhoto && tapping && <div aria-hidden className="absolute bg-black/15 pointer-events-none" style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }} />}
      {placeNow && edging && edge && <EdgeBands place={placeNow} toScreen={(pt) => toScreen(photoToOutput({ x: pt[0], y: pt[1] }, placeNow, state))}
        bands={[...edge.bands, ...(liveBand.length ? [{ points: liveBand, width: edge.width }] : [])]} sent={edge.sent} scale={(Math.max(placeNow.width, placeNow.height) / out.width) * rect.width / 1600} area={area} />}
      <canvas ref={marksCanvas} aria-hidden hidden={marks.length === 0} className="absolute max-w-none pointer-events-none" style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }} />
      {straightEnds && (() => {
        const [a, b] = straightEnds;
        const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const far = (area.width + area.height) / d;
        // The boundary goes on past the ends, faintly: strokes stop all along it
        const ext = { x1: a.x - (b.x - a.x) * far, y1: a.y - (b.y - a.y) * far, x2: b.x + (b.x - a.x) * far, y2: b.y + (b.y - a.y) * far };
        return (
          <svg aria-hidden className="absolute inset-0 size-full pointer-events-none overflow-visible">
            <line {...ext} className="stroke-white/50" strokeWidth={1} strokeDasharray="4 6" />
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="stroke-print" strokeWidth={4} strokeLinecap="round" />
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="stroke-accent" strokeWidth={2} strokeLinecap="round" />
          </svg>
        );
      })()}
      {straightEnds?.map((s, i) => (
        // 44 px to touch, 32 px to see
        <button key={i} type="button" data-straight-end={i} aria-label={i === 0 ? "Straight edge, first end" : "Straight edge, second end"}
          className="absolute z-10 size-11 -translate-1/2 grid place-items-center touch-none cursor-grab active:cursor-grabbing outline-none focus-visible:*:ring-4 *:ring-accent"
          style={{ left: s.x, top: s.y }}
          onPointerDown={(e) => { e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); dragging.current = i; }}
          onPointerMove={(e) => { if (dragging.current === i) { e.stopPropagation(); moveEnd(i, e); } }}
          onPointerUp={(e) => { e.stopPropagation(); dragging.current = undefined; }}
          onPointerCancel={() => { dragging.current = undefined; }}>
          <span className="size-8 rounded-full border-[3px] border-white bg-accent shadow-float" />
        </button>
      ))}
      {placeNow && waiting.map(([x, y], i) => {
        const s = toScreen(photoToOutput({ x, y }, placeNow, state));
        return <span key={i} aria-hidden className="absolute size-11 -translate-1/2 rounded-full border-4 border-white/70 border-t-accent animate-spin motion-reduce:animate-none pointer-events-none shadow" style={{ left: s.x, top: s.y }} />;
      })}
      {placeNow && rings.map((ring, i) => {
        const b = boxOnScreen(ring.box);
        return (
          <div key={i} aria-hidden className="absolute pointer-events-none" style={{ left: b.left - 6, top: b.top - 6, width: b.width + 12, height: b.height + 12 }}>
            <div className="size-full rounded-xl border-2 border-white outline-2 outline-print" />
            <span className={`absolute left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-toast text-ink text-[13px] font-semibold px-2.5 py-0.5 ${b.top > 40 ? "-top-8" : "-bottom-8"}`}>{ring.label}</span>
          </div>
        );
      })}
      {calloutAt && (
        <>
          <div aria-hidden className="absolute rounded-full border-2 border-dashed border-print outline-2 outline-white pointer-events-none" style={{ left: calloutAt.ring.left - 8, top: calloutAt.ring.top - 8, width: calloutAt.ring.width + 16, height: calloutAt.ring.height + 16 }} />
          {callout.content && <div ref={(el) => {
            if (el) calloutSize.current.height = el.offsetHeight;
          }} className="absolute z-10" style={{ left: calloutAt.x, top: calloutAt.top, width: Math.min(256, area.width * 0.8) }} onPointerDown={(e) => e.stopPropagation()}>{callout.content}</div>}
        </>
      )}
      {sweeping && !cropping && (
        <div className="absolute overflow-hidden pointer-events-none motion-reduce:hidden" style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}>
          <div className="size-full animate-sweep bg-linear-to-r from-transparent via-white/40 to-transparent" />
        </div>
      )}
      {guides.x && <div className="absolute w-px bg-accent ring-1 ring-print pointer-events-none" style={{ left: rect.x + rect.width / 2, top: rect.y, height: rect.height }} />}
      {guides.y && <div className="absolute h-px bg-accent ring-1 ring-print pointer-events-none" style={{ top: rect.y + rect.height / 2, left: rect.x, width: rect.width }} />}
      {props.ruleMarker && !cropping && !painting && fontsReady && state.texts.filter((t) => t.text.trim()).map((t) => {
        const b = textBounds(t, out);
        const at = place({ x: b.x, y: b.y, width: b.width, height: b.height }, out);
        return (
          <button key={`rule-${t.id}`} type="button" data-rule-marker aria-label="eBay: no added text. Show the note"
            className="absolute -translate-y-full flex items-center gap-1 rounded-full bg-toast text-warn text-[11px] font-semibold px-1.5 py-0.5 shadow-float outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ring-accent ring-offset-paper after:absolute after:-inset-3 after:content-['']"
            style={{ left: Math.max(4, at.left), top: Math.max(18, at.top - 2) }} onClick={props.ruleMarker}>
            <span aria-hidden className="size-1.5 rounded-full bg-warn" />eBay
          </button>
        );
      })}
      {outline && (
        <div className="absolute grid place-items-center overflow-hidden border-2 border-dashed border-accent ring-1 ring-print inset-ring-1 inset-ring-print rounded pointer-events-none" style={place({ x: outline.x - outline.height * 0.05, y: outline.y, width: outline.width + outline.height * 0.1, height: outline.height }, out)}>
          {/* Only on screen: nothing is drawn into the photo until something is typed */}
          {!selected.text.trim() && <span className="px-1.5 rounded bg-toast text-ink text-sm whitespace-nowrap">{TEXT_PLACEHOLDER}</span>}
        </div>
      )}
      {cropping && (
        <div className="absolute border-2 border-white pointer-events-none" style={{ ...place(state.crop, { width: 1, height: 1 }), boxShadow: "0 0 0 9999px rgb(0 0 0 / 0.55)" }}>
          {HANDLES.filter((h) => !cropRatio || (h.x && h.y)).map((h) => (
            <span key={`${h.x}${h.y}`} className="absolute size-5 -translate-1/2 rounded-full bg-white border-2 border-accent ring-1 ring-print" style={{ left: `${(h.x + 1) * 50}%`, top: `${(h.y + 1) * 50}%` }} />
          ))}
        </div>
      )}
      <div ref={ring} hidden className="absolute left-0 top-0 rounded-full border-2 border-white outline outline-black pointer-events-none" style={{ width: brush.size, height: brush.size }} />
      <canvas ref={loupe} hidden width={LOUPE * 2} height={LOUPE * 2} className="absolute top-2 rounded-full border-2 border-white shadow-lg pointer-events-none" style={{ width: LOUPE, height: LOUPE }} />
      {children}
    </div>
  );
}

/** Edge's bands: a light lime fill with a dashed lime line along it; bands being refined shimmer (UX edge brush §5, §6). */
function EdgeBands({ bands, sent, toScreen, scale, area }: {
  bands: { points: TapPoint[]; width: number }[]; sent: { points: TapPoint[]; width: number }[];
  toScreen: (p: TapPoint) => Point; scale: number; place: Rect; area: { width: number; height: number };
}) {
  const path = (points: TapPoint[]) => points.map((p, i) => {
    const s = toScreen(p);
    return `${i ? "L" : "M"}${s.x.toFixed(1)} ${s.y.toFixed(1)}`;
  }).join(" ") + (points.length === 1 ? " l0.01 0" : "");
  const draw = (band: { points: TapPoint[]; width: number }, i: number, shimmer: boolean) => {
    const w = Math.max(4, band.width * scale);
    const d = path(band.points);
    return (
      <g key={`${shimmer ? "s" : "b"}${i}`} className={shimmer ? "animate-pulse motion-reduce:animate-none" : ""}>
        <path d={d} fill="none" stroke="currentColor" strokeOpacity={0.3} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" />
        <path d={d} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" strokeDasharray="6 5" />
      </g>
    );
  };
  return (
    <svg aria-hidden data-edge-bands className="absolute inset-0 text-band pointer-events-none" width={area.width} height={area.height}>
      {sent.map((b, i) => draw(b, i, true))}
      {bands.map((b, i) => draw(b, i, false))}
    </svg>
  );
}

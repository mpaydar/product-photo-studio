import { readEdge, type Edge } from "./straightEdge";
import type { History } from "../lib/history";
/**
 * Everything done to one photo, as plain JSON. The photo itself is never changed: the browser and the
 * server both draw the result from this, so any change here needs the same change on the server.
 *
 * Positions and lengths are fractions, so one state fits every output size.
 */
export interface EditState {
  /**
   * 2 when it has covers, or had them; 3 when one is a mosaic, or was. Older apps and servers then refuse it
   * rather than lose them.
   */
  version: 1 | 2 | 3 | 4;
  /** Which version of the photo's pixels to use. Erase and Repair create new revisions on the server. */
  source: {
    /** False shows the original photo. The cutout is kept, so switching back loses nothing. */
    removeBackground: boolean;
    /** Server revision of the photo with its background. null means the untouched upload. */
    originalRevision: number | null;
    /** Server revision of the cutout. null until the background has been removed. */
    cutoutRevision: number | null;
  };
  /** Turned clockwise first, then mirrored left to right. Happens before the crop. */
  orient: { rotate: 0 | 90 | 180 | 270; flip: boolean };
  /** Kept part of the turned photo, as fractions of its width and height. */
  crop: Rect;
  /** Brush strokes on the cutout, in the order they were painted. Ignored while the original is shown. */
  brush: Stroke[];
  /** What goes behind the cutout. */
  background: Background;
  subject: Placement;
  /** From -1 to 1. 0 leaves the photo as it is. Affects the subject only. */
  /** richerDarks: the item only (with a cutout), before brightness and contrast. Written only when on. */
  adjust: { brightness: number; contrast: number; richerDarks?: true };
  /** Lengths are fractions of the output's shorter side. null means no shadow. Ignored while the original is shown. */
  shadow: Shadow | null;
  /** Drawn in order, the last one on top. */
  texts: TextLayer[];
  /** Pixels. null means the size of the cropped photo, scaled down if a side is over MAX_OUTPUT_SIDE. */
  output: { width: number; height: number } | null;
  /** Solid boxes over private details. Only in version 2. */
  covers?: Cover[];
}

/** Fractions of the photo before turning, like brush strokes. Drawn opaque, whatever is shown. */
export interface Cover extends Rect {
  color: (typeof COVER_INKS)[number];
  /**
   * Version 3. A mosaic blurs text so it can't be read back while the screen stays visibly lit (UX Items §4).
   * Solid when absent.
   */
  style?: "solid" | "mosaic";
  /** Mosaic: the hidden text's height, a fraction of the photo's height. Blocks are at least that tall. */
  line?: number;
}

export const COVER_INKS = ["#14161a", "#ffffff"] as const;
export const MAX_COVERS = 20;

export interface Stroke {
  /** Erase makes the cutout transparent. Restore brings back the photo with its background. */
  mode: "erase" | "restore";
  /** Brush width as a fraction of the photo's shorter side. Ends and corners are round. */
  size: number;
  /** x, y, x, y… as fractions of the photo before turning, so turning and cropping don't move them. */
  points: number[];
  /**
   * Version 4. The Straight edge it was painted with: x1, y1, x2, y2 in the same fractions. The stroke paints only
   * on the side of that line where its first point is (straightEdge.ts; the server draws the same).
   */
  edge?: Edge;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type Placement =
  /** Center as fractions of the output. At scale 1 the cropped photo just fits inside the output. */
  | { mode: "manual"; x: number; y: number; scale: number }
  /**
   * Centers the visible product inside the padding, whatever its size in the photo, so it can be copied
   * to other photos. Padding is a fraction of the output's shorter side.
   */
  | { mode: "fit"; padding: number };

/** Colors are "#rrggbb" in lower case. */
export type Background =
  | { kind: "transparent" }
  | { kind: "color"; color: string }
  /** 0 degrees runs from bottom to top and 90 from left to right, as in CSS. */
  | { kind: "gradient"; from: string; to: string; angle: number }
  /** An uploaded image that covers the output, cut off evenly where it doesn't fit. */
  | { kind: "image"; imageId: string };

export interface Shadow {
  opacity: number;
  blur: number;
  offsetX: number;
  offsetY: number;
}

export interface TextLayer {
  id: string;
  /** As typed. */
  text: string;
  /** The text as drawn. The browser decides where lines break, and the server never wraps. */
  lines: string[];
  /** Center of the block as fractions of the output. */
  x: number;
  y: number;
  /** Font size and widest line, as fractions of the output's height and width. */
  size: number;
  maxWidth: number;
  color: string;
  align: "left" | "center" | "right";
  bold: boolean;
}

export const MAX_OUTPUT_SIDE = 5000;
export const MAX_STROKES = 500;
export const MAX_STROKE_POINTS = 2000;
/** For all strokes together. Keeps a saved state under about 300 KB. */
export const MAX_BRUSH_POINTS = 20_000;
export const MAX_TEXTS = 20;
export const MAX_TEXT_LENGTH = 500;
const MIN_CROP = 0.01;

export const DEFAULT_SHADOW: Shadow = { opacity: 0.3, blur: 0.04, offsetX: 0, offsetY: 0.02 };

export const newEditState = (cutoutRevision: number | null = null): EditState => ({
  version: 1,
  source: { removeBackground: cutoutRevision !== null, originalRevision: null, cutoutRevision },
  orient: { rotate: 0, flip: false },
  crop: { x: 0, y: 0, width: 1, height: 1 },
  brush: [],
  background: { kind: "transparent" },
  subject: { mode: "manual", x: 0.5, y: 0.5, scale: 1 },
  adjust: { brightness: 0, contrast: 0 },
  shadow: null,
  texts: [],
  output: null,
});

export const newText = (text: string): TextLayer => ({
  id: `text-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
  text,
  lines: text.split("\n"),
  x: 0.5,
  y: 0.12,
  size: 0.08,
  maxWidth: 0.9,
  color: "#111111",
  align: "center",
  bold: true,
});

/**
 * Applies a change and keeps every value in range. Returns the same object when nothing changed,
 * so history doesn't record an empty step.
 */
export function edit(state: EditState, changes: Partial<Omit<EditState, "version">>): EditState {
  // Strokes can be long, so they are only checked when they change. A slider may call this 60 times a second.
  if (changes.brush && changes.brush !== state.brush) {
    const next = readEditState({ ...state, ...changes });
    return JSON.stringify(next) === JSON.stringify(state) ? state : next;
  }
  const next = readEditState({ ...state, ...changes, brush: [] });
  return JSON.stringify(next) === JSON.stringify({ ...state, brush: [] }) ? state : { ...next, brush: state.brush };
}

export function editText(state: EditState, id: string, changes: Partial<Omit<TextLayer, "id">>): EditState {
  return edit(state, { texts: state.texts.map((t) => (t.id === id ? { ...t, ...changes } : t)) });
}

/**
 * Takes away a text left empty, leaving no trace: when adding it was the last step, that step goes; else
 * it leaves the current state only. Typing is what makes a text an undo step.
 */
export function dropEmptyText(h: History<EditState>, id: string): History<EditState> {
  const text = h.present.texts.find((t) => t.id === id);
  if (!text || text.text.trim()) return h;
  const before = h.past.at(-1);
  if (before && !before.texts.some((t) => t.id === id)) return { past: h.past.slice(0, -1), present: before, future: [], group: undefined };
  return { ...h, present: edit(h.present, { texts: h.present.texts.filter((t) => t.id !== id) }), group: undefined };
}

/** Uses the result of removing the background, erasing or repairing. */
/**
 * Uses a finished cutout. A photo with a set size whose position was never touched is then centred with
 * a little space, as the size's own look would have it.
 */
export function withCutout(state: EditState, cutoutRevision: number): EditState {
  const { subject, output } = state;
  const untouched = subject.mode === "manual" && subject.x === 0.5 && subject.y === 0.5 && subject.scale === 1;
  return edit(state, {
    source: { ...state.source, removeBackground: true, cutoutRevision },
    ...(untouched && output !== null && { subject: { mode: "fit" as const, padding: 0.05 } }),
  });
}

/** Copies the look of one photo to another. The other photo keeps its own pixels, turning and crop. */
export function copyLook(from: EditState, to: EditState, withTexts = false): EditState {
  const { background, adjust, shadow, output } = from;
  return edit(to, {
    background,
    adjust,
    shadow,
    output,
    // A manual position only makes sense for the photo it was made on
    ...(from.subject.mode === "fit" && { subject: from.subject }),
    ...(withTexts && { texts: from.texts }),
  });
}

/**
 * Reads a saved state. Missing or unusable values become defaults and numbers are kept in range,
 * so a damaged state can't break the editor. Throws only for a version this app doesn't know.
 */
export function readEditState(value: unknown): EditState {
  const v = asObject(value);
  if (v.version !== undefined && v.version !== 1 && v.version !== 2 && v.version !== 3 && v.version !== 4) throw new Error("This photo was edited in a newer version of the app.");
  const covers = Array.isArray(v.covers) ? v.covers.flatMap(readCover).slice(0, MAX_COVERS) : [];
  // Once it had covers it stays version 2 (3 with mosaics), so the server can refuse a save that would lose them
  const brush = Array.isArray(v.brush) ? withinLimit(v.brush.flatMap(readStroke)) : [];
  // Strokes with a Straight edge make it version 4, and it stays so: an older app can't open it and lose the edges
  const edged = v.version === 4 || brush.some((s) => s.edge);
  const styled = edged || v.version === 3 || covers.some((c) => c.style !== undefined || c.line !== undefined);
  const withCovers = styled || v.version === 2 || covers.length > 0;
  const source = asObject(v.source);
  const orient = asObject(v.orient);
  const adjust = asObject(v.adjust);
  const cutoutRevision = revision(source.cutoutRevision);
  return {
    version: edged ? 4 : styled ? 3 : withCovers ? 2 : 1,
    source: {
      removeBackground: cutoutRevision !== null && source.removeBackground !== false,
      originalRevision: revision(source.originalRevision),
      cutoutRevision,
    },
    orient: {
      rotate: orient.rotate === 90 || orient.rotate === 180 || orient.rotate === 270 ? orient.rotate : 0,
      flip: orient.flip === true,
    },
    crop: readCrop(v.crop),
    brush,
    background: readBackground(v.background),
    subject: readPlacement(v.subject),
    adjust: {
      brightness: number(adjust.brightness, 0, -1, 1),
      contrast: number(adjust.contrast, 0, -1, 1),
      ...(adjust.richerDarks === true && { richerDarks: true as const }),
    },
    shadow: readShadow(v.shadow),
    texts: Array.isArray(v.texts) ? v.texts.flatMap(readText).slice(0, MAX_TEXTS) : [],
    output: readOutput(v.output),
    ...(withCovers && { covers }),
  };
}

function readCover(value: unknown): Cover[] {
  const c = asObject(value);
  const x = number(c.x, 0, 0, 1);
  const y = number(c.y, 0, 0, 1);
  // Cut at the photo's edge, and dropped when nothing is left
  const width = number(Math.min(Number(c.width), 1 - x), 0, 0, 1);
  const height = number(Math.min(Number(c.height), 1 - y), 0, 0, 1);
  if (width <= 0 || height <= 0) return [];
  const color = COVER_INKS.find((ink) => ink === c.color) ?? COVER_INKS[0];
  if (c.style !== "mosaic" && c.style !== "solid") return [{ x, y, width, height, color }];
  const line = typeof c.line === "number" && c.line >= 0.0001 ? Math.min(1, c.line) : undefined;
  return [{ x, y, width, height, color, style: c.style, ...(c.style === "mosaic" && line !== undefined && { line }) }];
}

type Json = Record<string, unknown>;

export const asObject = (value: unknown): Json =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};

export function number(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  // Rounded, so the browser and the server read exactly the same number
  return Math.round(Math.max(min, Math.min(max, value)) * 1e6) / 1e6;
}

const color = (value: unknown, fallback: string): string =>
  typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : fallback;

const revision = (value: unknown): number | null =>
  Number.isInteger(value) && (value as number) >= 0 ? (value as number) : null;

function readPlacement(value: unknown): Placement {
  const v = asObject(value);
  if (v.mode === "fit") return { mode: "fit", padding: number(v.padding, 0.1, 0, 0.45) };
  return {
    mode: "manual",
    x: number(v.x, 0.5, -1, 2),
    y: number(v.y, 0.5, -1, 2),
    scale: number(v.scale, 1, 0.05, 10),
  };
}

function readCrop(value: unknown): Rect {
  const v = asObject(value);
  const width = number(v.width, 1, MIN_CROP, 1);
  const height = number(v.height, 1, MIN_CROP, 1);
  return { x: number(v.x, 0, 0, 1 - width), y: number(v.y, 0, 0, 1 - height), width, height };
}

function readStroke(value: unknown): Stroke[] {
  const v = asObject(value);
  if ((v.mode !== "erase" && v.mode !== "restore") || !Array.isArray(v.points)) return [];
  const points = v.points.slice(0, MAX_STROKE_POINTS * 2);
  if (points.length < 2 || points.length % 2 !== 0 || !points.every((n) => Number.isFinite(n))) return [];
  // Four decimals are finer than a pixel of a phone photo and keep saved states small
  const point = (n: number) => Math.round(number(n, 0, -1, 2) * 1e4) / 1e4;
  const edge = readEdge(v.edge);
  return [{ mode: v.mode, size: number(v.size, 0.05, 0.001, 1), points: points.map(point), ...(edge && { edge }) }];
}

export const brushPoints = (brush: Stroke[]) => brush.reduce((sum, stroke) => sum + stroke.points.length / 2, 0);

/** The editor stops painting then and says so, so nobody loses strokes without knowing. */
export const isBrushFull = (brush: Stroke[]) => brush.length >= MAX_STROKES || brushPoints(brush) >= MAX_BRUSH_POINTS;

function withinLimit(brush: Stroke[]): Stroke[] {
  let points = 0;
  return brush.slice(0, MAX_STROKES).filter((stroke) => (points += stroke.points.length / 2) <= MAX_BRUSH_POINTS);
}

export function readBackground(value: unknown): Background {
  const v = asObject(value);
  switch (v.kind) {
    case "color":
      return { kind: "color", color: color(v.color, "#ffffff") };
    case "gradient": {
      const angle = number(v.angle, 0, -360_000, 360_000);
      return {
        kind: "gradient",
        from: color(v.from, "#ffffff"),
        to: color(v.to, "#dddddd"),
        angle: ((angle % 360) + 360) % 360,
      };
    }
    case "image":
      return typeof v.imageId === "string" && v.imageId ? { kind: "image", imageId: v.imageId } : { kind: "transparent" };
    default:
      return { kind: "transparent" };
  }
}

export function readShadow(value: unknown): Shadow | null {
  if (value === null || typeof value !== "object") return null;
  const v = asObject(value);
  return {
    opacity: number(v.opacity, DEFAULT_SHADOW.opacity, 0, 1),
    blur: number(v.blur, DEFAULT_SHADOW.blur, 0, 0.5),
    offsetX: number(v.offsetX, DEFAULT_SHADOW.offsetX, -0.5, 0.5),
    offsetY: number(v.offsetY, DEFAULT_SHADOW.offsetY, -0.5, 0.5),
  };
}

const sameWords = (a: string, b: string) => a.replace(/\s+/g, "") === b.replace(/\s+/g, "");

export function readText(value: unknown): TextLayer[] {
  const v = asObject(value);
  if (typeof v.id !== "string" || typeof v.text !== "string") return [];
  const base = newText("");
  const text = v.text.slice(0, MAX_TEXT_LENGTH);
  const lines = Array.isArray(v.lines) ? v.lines.filter((line) => typeof line === "string") : [];
  return [
    {
      id: v.id,
      text,
      // Lines must hold the same words as the text, or the picture would show something else
      lines: sameWords(lines.join(" "), text) ? lines : text.split("\n"),
      x: number(v.x, base.x, -1, 2),
      y: number(v.y, base.y, -1, 2),
      size: number(v.size, base.size, 0.005, 1),
      maxWidth: number(v.maxWidth, base.maxWidth, 0.05, 1),
      color: color(v.color, base.color),
      align: v.align === "left" || v.align === "right" ? v.align : "center",
      bold: typeof v.bold === "boolean" ? v.bold : base.bold,
    },
  ];
}

function readOutput(value: unknown): EditState["output"] {
  const v = asObject(value);
  if (typeof v.width !== "number" || typeof v.height !== "number") return null;
  const side = (n: number) => Math.round(number(n, 1, 1, MAX_OUTPUT_SIDE));
  return { width: side(v.width), height: side(v.height) };
}

/**
 * A retaken photo's edit, as the server makes it (`_keep_look`): the look stays; what fitted the old pixels
 * (turns, crop, brush strokes, covers, its revisions and a dragged position) goes. Also returns how many covers
 * went, which the seller is told about, as they may have hidden private details.
 */
export function keepLook(state: EditState): { state: EditState; coversDropped: number } {
  const coversDropped = state.covers?.length ?? 0;
  const kept = readEditState({
    ...state,
    orient: undefined,
    crop: undefined,
    brush: [],
    ...(state.covers !== undefined && { covers: [] }),
    source: { removeBackground: state.source.removeBackground, originalRevision: null, cutoutRevision: null },
    subject: state.subject.mode === "manual" ? { mode: "fit" } : state.subject,
  });
  return { state: kept, coversDropped };
}

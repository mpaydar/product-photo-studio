/**
 * Everything done to one photo, as plain JSON. The photo itself is never changed: the browser and the
 * server both draw the result from this, so any change here needs the same change on the server.
 *
 * Positions and lengths are fractions, so one state fits every output size.
 */
export interface EditState {
  version: 1;
  /** Which version of the photo's pixels to use. Erase and Repair create new cutout revisions on the server. */
  source: {
    /** False shows the original photo. The cutout is kept, so switching back loses nothing. */
    removeBackground: boolean;
    /** Server revision of the cutout. null until the background has been removed. */
    cutoutRevision: number | null;
  };
  /** Kept part of the photo, as fractions of its width and height. */
  crop: Rect;
  /** What goes behind the cutout. */
  background: Background;
  /** Center as fractions of the output. At scale 1 the cropped photo just fits inside the output. */
  subject: { x: number; y: number; scale: number };
  /** From -1 to 1. 0 leaves the photo as it is. */
  adjust: { brightness: number; contrast: number };
  /** Lengths are fractions of the output's shorter side. null means no shadow. */
  shadow: Shadow | null;
  /** Drawn in order, the last one on top. */
  texts: TextLayer[];
  /** Pixels. null means the size of the cropped photo. */
  output: { width: number; height: number } | null;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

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
  text: string;
  /** Center as fractions of the output. */
  x: number;
  y: number;
  /** Text height and widest line, as fractions of the output's height and width. */
  size: number;
  maxWidth: number;
  color: string;
  align: "left" | "center" | "right";
  bold: boolean;
}

export const MAX_OUTPUT_SIDE = 5000;
const MIN_CROP = 0.01;

export const DEFAULT_SHADOW: Shadow = { opacity: 0.3, blur: 0.04, offsetX: 0, offsetY: 0.02 };

export const newEditState = (cutoutRevision: number | null = null): EditState => ({
  version: 1,
  source: { removeBackground: cutoutRevision !== null, cutoutRevision },
  crop: { x: 0, y: 0, width: 1, height: 1 },
  background: { kind: "transparent" },
  subject: { x: 0.5, y: 0.5, scale: 1 },
  adjust: { brightness: 0, contrast: 0 },
  shadow: null,
  texts: [],
  output: null,
});

export const newText = (text: string): TextLayer => ({
  id: `text-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
  text,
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
  const next = readEditState({ ...state, ...changes });
  return JSON.stringify(next) === JSON.stringify(state) ? state : next;
}

export function editText(state: EditState, id: string, changes: Partial<Omit<TextLayer, "id">>): EditState {
  return edit(state, { texts: state.texts.map((t) => (t.id === id ? { ...t, ...changes } : t)) });
}

/** Uses the result of removing the background, erasing or repairing. */
export const withCutout = (state: EditState, cutoutRevision: number): EditState =>
  edit(state, { source: { removeBackground: true, cutoutRevision } });

/**
 * Reads a saved state. Missing or unusable values become defaults and numbers are kept in range,
 * so a damaged state can't break the editor. Throws only for a version this app doesn't know.
 */
export function readEditState(value: unknown): EditState {
  const v = asObject(value);
  if (v.version !== undefined && v.version !== 1) throw new Error("This photo was edited in a newer version of the app.");
  const base = newEditState();
  const source = asObject(v.source);
  const subject = asObject(v.subject);
  const adjust = asObject(v.adjust);
  const cutoutRevision = Number.isInteger(source.cutoutRevision) ? (source.cutoutRevision as number) : null;
  return {
    version: 1,
    source: {
      removeBackground: cutoutRevision !== null && source.removeBackground !== false,
      cutoutRevision,
    },
    crop: readCrop(v.crop),
    background: readBackground(v.background),
    subject: {
      x: number(subject.x, base.subject.x, -1, 2),
      y: number(subject.y, base.subject.y, -1, 2),
      scale: number(subject.scale, base.subject.scale, 0.05, 10),
    },
    adjust: {
      brightness: number(adjust.brightness, 0, -1, 1),
      contrast: number(adjust.contrast, 0, -1, 1),
    },
    shadow: readShadow(v.shadow),
    texts: Array.isArray(v.texts) ? v.texts.flatMap(readText) : [],
    output: readOutput(v.output),
  };
}

type Json = Record<string, unknown>;

const asObject = (value: unknown): Json =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};

function number(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  // Rounded, so the browser and the server read exactly the same number
  return Math.round(Math.max(min, Math.min(max, value)) * 1e6) / 1e6;
}

const color = (value: unknown, fallback: string): string =>
  typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : fallback;

function readCrop(value: unknown): Rect {
  const v = asObject(value);
  const width = number(v.width, 1, MIN_CROP, 1);
  const height = number(v.height, 1, MIN_CROP, 1);
  return { x: number(v.x, 0, 0, 1 - width), y: number(v.y, 0, 0, 1 - height), width, height };
}

function readBackground(value: unknown): Background {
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

function readShadow(value: unknown): Shadow | null {
  if (value === null || typeof value !== "object") return null;
  const v = asObject(value);
  return {
    opacity: number(v.opacity, DEFAULT_SHADOW.opacity, 0, 1),
    blur: number(v.blur, DEFAULT_SHADOW.blur, 0, 0.5),
    offsetX: number(v.offsetX, DEFAULT_SHADOW.offsetX, -0.5, 0.5),
    offsetY: number(v.offsetY, DEFAULT_SHADOW.offsetY, -0.5, 0.5),
  };
}

function readText(value: unknown): TextLayer[] {
  const v = asObject(value);
  if (typeof v.id !== "string" || typeof v.text !== "string") return [];
  const base = newText("");
  return [
    {
      id: v.id,
      text: v.text,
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

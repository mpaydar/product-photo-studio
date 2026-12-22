/**
 * A collage: several photos in one picture, as plain JSON. The browser and the server both draw it, with the
 * rules in multi-photo-technical-2026-12-21.md ("Frozen format"). Any change here needs the same change on
 * the server and in pictureCases.json.
 */
import {
  asObject, MAX_OUTPUT_SIDE, number, readBackground, readEditState, readShadow, readText,
  type Background, type EditState, type Rect, type Shadow, type TextLayer,
} from "../editor/editState";

export interface PictureState {
  version: 1;
  /** The app's choice of screen, not used for drawing. */
  kind: "layout" | "group";
  output: { width: number; height: number };
  background: Background;
  /** One light for every cutout on a transparent layer background. Lengths are fractions of the collage's shorter side. */
  shadow: Shadow | null;
  /** One style for all labels. */
  labels: { style: LabelStyle };
  /** Drawn in order, the last on top. */
  layers: Layer[];
  texts: TextLayer[];
  /** Whatever the app wants back, such as the chosen template. Never drawn. */
  design: unknown;
}

export type LabelStyle = "plain" | "highlight";
export type LayerKind = "photo" | "screenshot";
export type LabelCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right" | "below" | "free";

export interface Layer {
  id: string;
  photo: { imageId: string; batchId: string | null };
  kind: LayerKind;
  /** Fractions of the output. */
  frame: Rect;
  /** False lets the photo and its shadow leave the frame. */
  clip: boolean;
  /** Drawn with the frame's size as its output. Its output is null and it has no texts. */
  edit: EditState;
  /** The photo's edit revision when it was added, to offer its newer version later. */
  copiedFrom: number;
  label: Label | null;
  /** Degrees clockwise around the frame's centre, -180 < r <= 180; frame stays the unturned box. Group only. */
  rotate?: number;
}

/** A turn as the format stores it: -180 < r <= 180, and 0 when missing or not a number. */
export function normalRotate(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  const r = ((value % 360) + 360) % 360;
  return r > 180 ? r - 360 : r;
}

export interface Label {
  text: string;
  /** Exactly what is drawn. */
  lines: string[];
  /** Kept for the app; only the box is drawn. */
  corner: LabelCorner;
  /** Fractions of the output, completely inside it. */
  box: Rect;
  /** Letter size as a fraction of the output's height. */
  size: number;
}

export const MAX_LAYERS = 20;
/** What the first version offers. The format allows more. */
export const OFFERED_PHOTOS = 4;
export const MAX_LABEL_LENGTH = 80;
export const OFFERED_COVERS = 10;
export const LABEL_STYLES: Record<LabelStyle, { fill: string; ink: string; radius: number }> = {
  plain: { fill: "#ffffff", ink: "#14161a", radius: 0.25 },
  highlight: { fill: "#c62828", ink: "#ffffff", radius: 0.5 },
};

/** Rounds as the server does. Math.round would also do, but this states the rule: halves go up. */
export const toPixel = (value: number) => Math.floor(value + 0.5);

/** A frame in whole pixels. Each edge is rounded on its own, so neighbouring frames never leave a gap. */
export function framePixels(frame: Rect, out: { width: number; height: number }): Rect {
  const left = toPixel(frame.x * out.width);
  const top = toPixel(frame.y * out.height);
  const right = toPixel((frame.x + frame.width) * out.width);
  const bottom = toPixel((frame.y + frame.height) * out.height);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Reads a saved collage. Missing or unusable values become defaults, so a damaged one can't break the app. */
export function readPictureState(value: unknown): PictureState {
  const v = asObject(value);
  if (v.version !== undefined && v.version !== 1) throw new Error("This collage was made in a newer version of the app.");
  const output = asObject(v.output);
  const pictureKind = v.kind === "group" ? "group" : "layout";
  const seen = new Set<string>();
  const layers = (Array.isArray(v.layers) ? v.layers : []).flatMap((raw): Layer[] => {
    const l = asObject(raw);
    const photo = asObject(l.photo);
    const id = typeof l.id === "string" && l.id && l.id.length <= 64 ? l.id : `layer-${seen.size + 1}`;
    if (typeof photo.imageId !== "string" || seen.has(id)) return [];
    seen.add(id);
    const kind: LayerKind = l.kind === "screenshot" ? "screenshot" : "photo";
    let edit = readEditState(l.edit);
    edit = { ...edit, texts: [], output: null };
    // A screenshot is shown exactly as it is
    if (kind === "screenshot") edit = { ...edit, source: { ...edit.source, removeBackground: false }, brush: [], adjust: { brightness: 0, contrast: 0 }, shadow: null };
    return [{
      id,
      photo: { imageId: photo.imageId, batchId: typeof photo.batchId === "string" ? photo.batchId : null },
      kind,
      frame: pictureKind === "group" ? readGroupFrame(l.frame) : readFrame(l.frame),
      clip: l.clip !== false,
      edit,
      copiedFrom: Math.round(number(l.copiedFrom, 0, 0, Number.MAX_SAFE_INTEGER)),
      label: readLabel(l.label),
    }];
  }).slice(0, MAX_LAYERS);
  // Only a Group turns its items; the field is left out when 0, as Backend writes it
  for (const l of layers) {
    const raw = asObject((Array.isArray(v.layers) ? v.layers : []).find((x) => asObject(x).id === l.id)).rotate;
    const turn = pictureKind === "group" ? normalRotate(raw) : 0;
    if (turn !== 0) l.rotate = turn;
  }
  return {
    version: 1,
    kind: pictureKind,
    output: { width: Math.round(number(output.width, 1200, 16, MAX_OUTPUT_SIDE)), height: Math.round(number(output.height, 1200, 16, MAX_OUTPUT_SIDE)) },
    background: readBackground(v.background),
    shadow: readShadow(v.shadow),
    labels: { style: asObject(v.labels).style === "highlight" ? "highlight" : "plain" },
    layers,
    texts: Array.isArray(v.texts) ? v.texts.flatMap(readText) : [],
    design: v.design ?? null,
  };
}

/**
 * A Group item may hang off the edges (rule v1.1): never moved or squashed when read.
 * Width and height up to 4 times the collage; at least a sliver inside. Too large keeps its shape and centre.
 */
function readGroupFrame(value: unknown): Rect {
  const f = asObject(value);
  let width = number(f.width, 1, 0.001, Number.MAX_VALUE);
  let height = number(f.height, 1, 0.001, Number.MAX_VALUE);
  const cx = number(f.x, 0, -Number.MAX_VALUE, Number.MAX_VALUE) + width / 2;
  const cy = number(f.y, 0, -Number.MAX_VALUE, Number.MAX_VALUE) + height / 2;
  const k = Math.min(1, 4 / width, 4 / height);
  width = Math.max(0.001, width * k);
  height = Math.max(0.001, height * k);
  const x = Math.min(Math.max(cx - width / 2, -width), 1);
  const y = Math.min(Math.max(cy - height / 2, -height), 1);
  return { x, y, width, height };
}

/** Inside the output, and never empty. Layout frames. */
function readFrame(value: unknown): Rect {
  const f = asObject(value);
  const x = number(f.x, 0, 0, 0.999);
  const y = number(f.y, 0, 0, 0.999);
  return { x, y, width: number(f.width, 1, 0.001, 1 - x), height: number(f.height, 1, 0.001, 1 - y) };
}

const CORNERS: LabelCorner[] = ["top-left", "top-right", "bottom-left", "bottom-right", "below", "free"];

function readLabel(value: unknown): Label | null {
  const l = asObject(value);
  if (typeof l.text !== "string" || !l.text.trim()) return null;
  const text = l.text.replace(/\s+/g, " ").trim().slice(0, MAX_LABEL_LENGTH);
  return {
    text,
    lines: [text],
    corner: CORNERS.find((c) => c === l.corner) ?? "free",
    box: readFrame(l.box),
    size: number(l.size, 0.034, 0.01, 0.2),
  };
}

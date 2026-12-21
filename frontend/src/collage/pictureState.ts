/**
 * A collage: several photos in one picture, as plain JSON. The browser and the server both draw it, with the
 * rules in multi-photo-technical-2026-12-21.md ("Frozen format"). Any change here needs the same change on
 * the server and in pictureCases.json.
 */
import type { Background, EditState, Rect, Shadow, TextLayer } from "../editor/editState";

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
export const MAX_COVERS = 20;
export const OFFERED_COVERS = 10;
export const COVER_COLORS = ["#14161a", "#ffffff"] as const;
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

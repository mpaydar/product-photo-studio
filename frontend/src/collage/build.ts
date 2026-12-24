/** Making a collage from photos, and laying it out again when its kind, shape or template changes. */
import { footprint } from "./handles";
import { edit, newEditState, type EditState } from "../editor/editState";
import { arrangeGroup, bestShape, framesFor, GAP, SHAPES, suggest, TEMPLATES, type Shape } from "./arrange";
import type { Layer, PictureState } from "./pictureState";
import type { AsLeft } from "./asLeft";
import { erasedOn } from "./erased";
import type { SerialCheck } from "./serials";

/** What the collage needs to know about a photo, with how the seller left it in the editor (asLeft). */
export interface CollagePhoto extends Partial<AsLeft> {
  key: string;
  imageId: string;
  width: number;
  height: number;
  cutoutRevision: number | null;
  editRevision: number;
  /** A PNG without camera details or transparency: probably a screenshot. */
  screenshot?: boolean;
  covers: AsLeft["covers"];
}

/** What the app keeps about the choice, inside the collage's design. */
export interface Design {
  shape: Shape;
  template: string | null;
  /** The photo in the app's list for each layer. */
  photoKeys: Record<string, string>;
  /** Layers whose label the seller moved by hand in a Group. It keeps its place beside the item. */
  placed: string[];
  /** Layers whose serial number check isn't done, or couldn't be. */
  serials?: Record<string, SerialCheck>;
}

export const designOf = (picture: PictureState): Design => {
  const d = (picture.design ?? {}) as Partial<Design>;
  return { shape: d.shape ?? "square", template: d.template ?? null, photoKeys: d.photoKeys ?? {}, placed: d.placed ?? [], ...(d.serials && { serials: d.serials }) };
};

const shapeOf = (layer: Layer, photo: { width: number; height: number }) => {
  const turned = layer.edit.orient.rotate % 180 ? photo.height / photo.width : photo.width / photo.height;
  return (turned * layer.edit.crop.width) / layer.edit.crop.height;
};

/** A new collage: Layout with whole photos, in the best shape and the best suggested template. */
export function newCollage(photos: CollagePhoto[], kind: PictureState["kind"] = "layout"): PictureState {
  // Group starts with cutouts; so does Layout when every photo has one (otherwise whole photos). Never screenshots
  const allCut = photos.every((p) => p.screenshot === true || p.cutoutRevision !== null);
  const layers: Layer[] = photos.map((p, i) => {
    const { crop, orient, brush = [], covers, cutoutRevision } = p;
    // Shown whole, something erased would show again
    const erased = erasedOn({ brush, source: { cutoutRevision } });
    const screenshot = p.screenshot === true && erased !== "yes";
    const cut = (kind === "group" || allCut || !!erased) && !screenshot && cutoutRevision !== null;
    const state: EditState = edit(newEditState(p.cutoutRevision), { source: { removeBackground: cut, originalRevision: null, cutoutRevision: p.cutoutRevision }, ...(crop && { crop }), ...(orient && { orient }), brush, ...(covers.length > 0 && { covers }) });
    return {
      id: `layer-${i + 1}`, photo: { imageId: p.imageId, batchId: null }, kind: screenshot ? "screenshot" : "photo",
      frame: { x: 0, y: 0, width: 1, height: 1 }, clip: kind === "layout", edit: state, copiedFrom: p.editRevision, label: null,
    };
  });
  const sizes = Object.fromEntries(photos.map((p, i) => [layers[i].id, p]));
  const picture: PictureState = {
    version: 1, kind, output: SHAPES.square, background: { kind: "color", color: "#ffffff" }, shadow: null,
    labels: { style: "plain" }, layers, texts: [],
    design: { shape: "square", template: null, photoKeys: Object.fromEntries(photos.map((p, i) => [layers[i].id, p.key])), placed: [],
      serials: Object.fromEntries(layers.map((l) => [l.id, "wait" as const])) } satisfies Design,
  };
  const shape = bestShape(layers.map((l) => shapeOf(l, sizes[l.id])));
  return arrange(picture, sizes, { shape });
}

/**
 * Lays the collage out again. Labels and covers stay with their photos; a Layout keeps a photo's zoom only
 * when the photo is still whole in its new frame.
 */
export function arrange(
  picture: PictureState, sizes: Record<string, { width: number; height: number }>,
  changes: { kind?: PictureState["kind"]; shape?: Shape; template?: string | null } = {},
): PictureState {
  const design = designOf(picture);
  const kind = changes.kind ?? picture.kind;
  const shape = changes.shape ?? design.shape;
  const out = SHAPES[shape];
  const shapes = picture.layers.map((l) => shapeOf(l, sizes[l.id] ?? { width: 1, height: 1 }));
  let template: string | null = null;
  let frames;
  if (kind === "layout") {
    const offered = suggest(shapes, shape, { inset: true });
    const chosen = TEMPLATES.find((t) => t.id === (changes.template ?? (changes.shape || changes.kind ? null : design.template)) && t.f.length === shapes.length)
      ?? offered[0]?.template;
    template = chosen?.id ?? null;
    frames = chosen ? framesFor(chosen, out, GAP) : arrangeGroup(shapes, shape);
  } else {
    frames = arrangeGroup(shapes, shape);
  }
  const layers = picture.layers.map((layer, i): Layer => {
    const frame = frames[i];
    const cutout = layer.edit.source.removeBackground;
    const frameShape = (frame.width * out.width) / (frame.height * out.height);
    const subject: EditState["subject"] = cutout
      ? { mode: "fit", padding: kind === "group" ? 0 : 0.06 }
      : { mode: "manual", x: 0.5, y: 0.5, scale: kind === "group" || layer.kind === "screenshot" ? 1 : cover(shapes[i], frameShape) };
    return { ...layer, frame, clip: kind === "layout", edit: edit(layer.edit, { subject }) };
  });
  // A new arrangement places every label anew
  const next: PictureState = { ...picture, kind, output: out, layers, design: { ...design, shape, template, placed: [] } satisfies Design };
  return placeLabels(next);
}

/** Where a label goes, as UX's spec says. Needs the text's width, measured by the screen. */
export type MeasureText = (text: string, size: number) => number;
let measureText: MeasureText = (text, size) => text.length * size * 0.6;
export const setTextMeasure = (measure: MeasureText) => {
  measureText = measure;
};

/** Each layer's photo shape (width / height as shown), so labels can sit on the photo rather than an empty part of its frame. */
let photoShapes: Record<string, number> = {};
export const setPhotoShapes = (shapes: Record<string, number>) => {
  photoShapes = shapes;
};

/** Where a whole photo shows inside its frame in a Layout, in collage fractions. */
function shownPart(layer: Layer, out: { width: number; height: number }) {
  const f = layer.frame;
  const shape = photoShapes[layer.id];
  const subject = layer.edit.subject;
  if (!shape || layer.edit.source.removeBackground || subject.mode !== "manual" || subject.scale > 1) return f;
  const frameShape = (f.width * out.width) / (f.height * out.height);
  const fill = Math.min(1, subject.scale);
  const w = shape > frameShape ? f.width * fill : f.width * (shape / frameShape) * fill;
  const h = shape > frameShape ? f.height * (frameShape / shape) * fill : f.height * fill;
  return { x: f.x + (f.width - w) / 2, y: f.y + (f.height - h) / 2, width: w, height: h };
}

export const LABEL_SIZE = 0.034;
const MARGIN = 0.02;

/** Places every label: a corner of its frame in a Layout, next to its item in a Group, always inside the collage. */
export function placeLabels(picture: PictureState): PictureState {
  const { width: W, height: H } = picture.output;
  const taken: { x: number; y: number; width: number; height: number }[] =
    picture.kind === "group" ? picture.layers.map((l) => footprint(l.frame, l.rotate, W / H)) : [];
  const placed = new Set(designOf(picture).placed);
  const layers = picture.layers.map((layer) => {
    const { label } = layer;
    if (!label) return layer;
    const size = label.size || LABEL_SIZE;
    const height = (size * 1.7 * H) / H;
    const width = Math.min(0.9, (measureText(label.text, size * H) + size * H * 1.2) / W);
    // A turned item's label goes beside what is drawn, and stays upright
    const f = picture.kind === "group" ? footprint(layer.frame, layer.rotate, W / H) : layer.frame;
    const inset = 0.015;
    const inside = (b: { x: number; y: number; width: number; height: number }) =>
      b.x >= MARGIN && b.y >= MARGIN && b.x + b.width <= 1 - MARGIN && b.y + b.height <= 1 - MARGIN;
    const free = (b: { x: number; y: number; width: number; height: number }) =>
      taken.every((t) => b.x + b.width <= t.x || t.x + t.width <= b.x || b.y + b.height <= t.y || t.y + t.height <= b.y);
    const clamp = (b: { x: number; y: number; width: number; height: number }) => ({
      ...b,
      x: Math.min(Math.max(b.x, MARGIN), 1 - MARGIN - b.width),
      y: Math.min(Math.max(b.y, MARGIN), 1 - MARGIN - b.height),
    });
    let box;
    if (picture.kind === "layout") {
      const corner = label.corner === "free" || label.corner === "below" ? "bottom-left" : label.corner;
      const part = shownPart(layer, picture.output);
      const x = corner.endsWith("left") ? part.x + inset : part.x + part.width - inset - width;
      const y = corner.startsWith("top") ? part.y + inset * (W / H) : part.y + part.height - inset * (W / H) - height;
      box = clamp({ x, y, width, height });
    } else if (placed.has(layer.id)) {
      box = clamp({ ...label.box, width, height });
    } else {
      const gap = 0.01;
      const options = [
        { x: f.x + (f.width - width) / 2, y: f.y - gap - height },
        { x: f.x + f.width + gap, y: f.y + (f.height - height) / 2 },
        { x: f.x - gap - width, y: f.y + (f.height - height) / 2 },
        { x: f.x + (f.width - width) / 2, y: f.y + f.height + gap },
      ].map((p) => ({ ...p, width, height }));
      // With no free place beside it, the place that covers least of its own item
      const covers = (b: { x: number; y: number; width: number; height: number }) =>
        Math.max(0, Math.min(b.x + b.width, f.x + f.width) - Math.max(b.x, f.x)) * Math.max(0, Math.min(b.y + b.height, f.y + f.height) - Math.max(b.y, f.y));
      box = options.find((b) => inside(b) && free(b))
        ?? options.map(clamp).sort((a, b) => covers(a) - covers(b))[0];
    }
    taken.push(box);
    const corner = picture.kind === "group" ? (placed.has(layer.id) ? "free" : label.corner) : label.corner;
    return { ...layer, label: { ...label, size, box, corner } };
  });
  return { ...picture, layers };
}

/** A photo with its background fills its frame, centred; pinching out shows it whole. Screenshots always stay whole. */
const cover = (photoShape: number, frameShape: number) => Math.max(photoShape / frameShape, frameShape / photoShape);

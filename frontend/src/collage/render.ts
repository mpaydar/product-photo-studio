import { NOT_HIDDEN, notShown } from "./fileJob";
import { FONT_ASCENT, FONT_DESCENT } from "../editor/geometry";
import {
  drawBackground, drawText, FONT_FAMILY, loadFonts, MAX_CANVAS_PIXELS, pixelShadow, Renderer, type FileFormat, type Picture,
  type Pictures, type PixelShadow,
} from "../editor/render";
import { framePixels, LABEL_STYLES, type Label, type LabelStyle, type Layer, type PictureState } from "./pictureState";
import type { Rect } from "../editor/editState";

/** The pictures each layer needs, by layer id, and the collage's own background picture. */
export interface CollagePictures {
  layers: Record<string, Pictures | undefined>;
  background?: Picture;
}

/**
 * Draws collages with the rules of the frozen format. The preview and the file use the same code, so they
 * match. Keep one per collage on screen: each layer's slow steps are remembered between frames.
 */
export class CollageRenderer {
  private renderers = new Map<string, Renderer>();

  render(target: HTMLCanvasElement, picture: PictureState, pictures: CollagePictures, { maxSide = Infinity } = {}): void {
    const full = picture.output;
    const scale = Math.min(1, maxSide / Math.max(full.width, full.height));
    const out = { width: Math.max(1, Math.round(full.width * scale)), height: Math.max(1, Math.round(full.height * scale)) };
    target.width = out.width;
    target.height = out.height;
    const ctx = target.getContext("2d");
    if (!ctx) throw new Error("This picture is too large for this device.");
    ctx.imageSmoothingQuality = "high";
    drawBackground(ctx, picture, out, pictures.background);
    const light = picture.shadow ? pixelShadow(picture.shadow, Math.min(out.width, out.height)) : null;
    for (const layer of picture.layers) {
      const layerPictures = pictures.layers[layer.id];
      if (!layerPictures) continue; // Still loading
      const area = framePixels(layer.frame, out);
      const shadow = shadowFor(layer, picture, light);
      if (!layer.rotate) {
        this.renderer(layer.id).drawInto(ctx, layer.edit, layerPictures, area, { clip: layer.clip, shadow });
        continue;
      }
      // Turned: drawn unturned on its own canvas, then placed turned around the frame's centre. The shadow is cast
      // afterwards, so the one light still falls straight down; the frame's own background casts none, as unturned.
      // Only the part of the item that the turn can bring into view is drawn: an item may hang far off the edges
      const seen = visiblePart(area, layer.rotate, out);
      if (!seen) continue;
      const turn = (part: "background" | "subject", cast: PixelShadow | null | undefined) => {
        const flat = this.scratch(seen.width, seen.height);
        const fctx = flat.getContext("2d")!;
        fctx.setTransform(1, 0, 0, 1, 0, 0);
        fctx.clearRect(0, 0, flat.width, flat.height);
        fctx.setTransform(1, 0, 0, 1, -seen.x, -seen.y);
        this.renderer(layer.id).drawInto(fctx, layer.edit, layerPictures, area, { clip: layer.clip, shadow: null, part });
        fctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.save();
        if (cast) {
          ctx.shadowColor = cast.color;
          ctx.shadowBlur = cast.blur;
          ctx.shadowOffsetX = cast.x;
          ctx.shadowOffsetY = cast.y;
        }
        const cx = area.x + area.width / 2;
        const cy = area.y + area.height / 2;
        ctx.translate(cx, cy);
        ctx.rotate((layer.rotate! * Math.PI) / 180);
        ctx.translate(-cx, -cy);
        ctx.drawImage(flat, seen.x, seen.y);
        ctx.restore();
      };
      turn("background", null);
      // undefined means the edit's own shadow, as drawInto would use
      const own = layer.edit.source.removeBackground && layer.edit.shadow ? pixelShadow(layer.edit.shadow, Math.min(area.width, area.height)) : null;
      turn("subject", shadow === undefined ? own : shadow);
    }
    for (const layer of picture.layers) if (layer.label) drawLabel(ctx, layer.label, picture.labels.style, out);
    for (const text of picture.texts) drawText(ctx, text, out);
    // Layers that were removed don't need their renderer any more
    for (const id of this.renderers.keys()) if (!picture.layers.some((l) => l.id === id)) this.renderers.delete(id);
  }

  /** Where a layer's cropped photo sits, in pixels of an output of this size. */
  placeOf(layer: Layer, pictures: Pictures, out: { width: number; height: number }) {
    const frame = framePixels(layer.frame, out);
    const place = this.renderer(layer.id).place(layer.edit, pictures, { width: frame.width, height: frame.height });
    return { frame, place: { ...place, x: place.x + frame.x, y: place.y + frame.y } };
  }

  private flat?: HTMLCanvasElement;
  /** One spare canvas, for drawing turned layers. Resized only when it changes. */
  private scratch(width: number, height: number): HTMLCanvasElement {
    this.flat ??= document.createElement("canvas");
    if (this.flat.width !== width || this.flat.height !== height) {
      this.flat.width = width;
      this.flat.height = height;
    }
    return this.flat;
  }

  private renderer(id: string): Renderer {
    let renderer = this.renderers.get(id);
    if (!renderer) this.renderers.set(id, (renderer = new Renderer()));
    return renderer;
  }
}

/** The collage's light replaces a cutout's own shadow. Screenshots and photos with their background get none from it. */
function shadowFor(layer: Layer, picture: PictureState, light: PixelShadow | null): PixelShadow | null | undefined {
  if (layer.kind === "screenshot") return null;
  if (!picture.shadow) return undefined;
  const cutout = layer.edit.source.removeBackground && layer.edit.background.kind === "transparent";
  return cutout ? light : undefined;
}

export function drawLabel(ctx: CanvasRenderingContext2D, label: Label, style: LabelStyle, out: { width: number; height: number }) {
  const look = LABEL_STYLES[style];
  const x = label.box.x * out.width;
  const y = label.box.y * out.height;
  const width = label.box.width * out.width;
  const height = label.box.height * out.height;
  ctx.save();
  ctx.fillStyle = look.fill;
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, Math.min(height * look.radius, width / 2));
  ctx.fill();
  const size = label.size * out.height;
  ctx.font = `700 ${size}px "${FONT_FAMILY}"`;
  ctx.fillStyle = look.ink;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(label.lines[0] ?? label.text, x + width / 2, y + height / 2 + (size * (FONT_ASCENT - FONT_DESCENT)) / 2);
  ctx.restore();
}

/** The longest side a collage file made on this device can have. */
export function collageSideLimit(picture: PictureState): number {
  const { width, height } = picture.output;
  const pixels = width * height;
  return pixels <= MAX_CANVAS_PIXELS ? Infinity : Math.floor(Math.max(width, height) * Math.sqrt(MAX_CANVAS_PIXELS / pixels));
}

const MIME = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };

/** The finished file, drawn from the collage, never from the photos' own files: covers are always in it. */
export async function exportCollage(picture: PictureState, pictures: CollagePictures, format: FileFormat, quality = 0.92): Promise<Blob> {
  await loadFonts();
  if (notShown(picture, pictures)) throw new Error(NOT_HIDDEN);
  const canvas = document.createElement("canvas");
  new CollageRenderer().render(canvas, picture, pictures, { maxSide: collageSideLimit(picture) });
  if (format === "jpg") {
    const ctx = canvas.getContext("2d")!;
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, MIME[format], quality));
  if (!blob || blob.type !== MIME[format]) throw new Error(`This browser can't save ${format.toUpperCase()} files.`);
  return blob;
}

/**
 * The part of an unturned frame that shows once it is turned around its centre: the output's corners turned
 * back, boxed, and cut to the frame. In whole pixels; null when none of it shows.
 */
export function visiblePart(area: Rect, rotate: number, out: { width: number; height: number }): Rect | null {
  const cx = area.x + area.width / 2;
  const cy = area.y + area.height / 2;
  const a = (-rotate * Math.PI) / 180;
  const corners = [[0, 0], [out.width, 0], [0, out.height], [out.width, out.height]].map(([x, y]) => [
    cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a),
    cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a),
  ]);
  const left = Math.max(area.x, Math.floor(Math.min(...corners.map((c) => c[0]))));
  const top = Math.max(area.y, Math.floor(Math.min(...corners.map((c) => c[1]))));
  const right = Math.min(area.x + area.width, Math.ceil(Math.max(...corners.map((c) => c[0]))));
  const bottom = Math.min(area.y + area.height, Math.ceil(Math.max(...corners.map((c) => c[1]))));
  return right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : null;
}

// The server's own TTF files, compressed for the way here (a third of the size, every glyph and metric the same).
// Made with fontTools: f = TTFont("Inter-Bold.ttf"); f.flavor = "woff2"; f.save("Inter-Bold.woff2")
import interBold from "./fonts/Inter-Bold.woff2?url";
import { applyRicherDarks } from "./richerDarks";
import { clipPolygon } from "./straightEdge";
import interRegular from "./fonts/Inter-Regular.woff2?url";
import { edit, type Cover, type EditState, type Rect, type Shadow, type Stroke, type TextLayer } from "./editState";
import {
  adjustTable, coverRect, croppedSize, FONT_ASCENT, FONT_DESCENT, gradientLine, LINE_HEIGHT, outputSize, placeSubject,
  textRect, turnedSize, visibleBox, coreBox, wrapText, type Size,
} from "./geometry";

export interface Picture extends Size {
  image: CanvasImageSource;
}

export interface Pictures {
  /** The revision chosen by state.source: the cutout, or the photo with its background. */
  photo: Picture;
  /** The photo with its background, used by restore strokes. */
  original?: Picture;
  /** Needed when the background is an image. */
  background?: Picture;
}

/** Older iPhones can't draw a larger canvas, so the server renders bigger files. */
export const MAX_CANVAS_PIXELS = 16_777_216;
/** Finding the product's box doesn't need every pixel. */
const BOX_SCAN_SIDE = 1024;

const FONT = "Studio Inter";
let fonts: Promise<unknown> | undefined;

/** Text must not be drawn or measured before this is done, or another font would be used. */
export function loadFonts(): Promise<unknown> {
  fonts ??= Promise.all(
    [
      new FontFace(FONT, `url(${interRegular})`, { weight: "400" }),
      new FontFace(FONT, `url(${interBold})`, { weight: "700" }),
    ].map(async (face) => document.fonts.add(await face.load())),
  ).catch((err) => {
    fonts = undefined;
    throw err;
  });
  return fonts;
}

function newCanvas({ width, height }: Size) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This picture is too large for this device.");
  ctx.imageSmoothingQuality = "high";
  return { canvas, ctx };
}

/** Lets later drawing use the photo's own pixels, with 0, 0 at its center. */
function enterPhotoSpace(ctx: CanvasRenderingContext2D, { crop, orient }: EditState, photo: Size) {
  const turned = turnedSize(photo, orient);
  // Read from the last step to the first: turn around the center, mirror, then crop and scale
  ctx.scale(ctx.canvas.width / (turned.width * crop.width), ctx.canvas.height / (turned.height * crop.height));
  ctx.translate(-turned.width * crop.x, -turned.height * crop.y);
  ctx.translate(turned.width / 2, turned.height / 2);
  if (orient.flip) ctx.scale(-1, 1);
  ctx.rotate((orient.rotate * Math.PI) / 180);
}

const drawPhoto = (ctx: CanvasRenderingContext2D, image: CanvasImageSource, { width, height }: Size) =>
  ctx.drawImage(image, -width / 2, -height / 2, width, height);

function paintStroke(ctx: CanvasRenderingContext2D, stroke: Stroke, size: Size) {
  // Painted with the Straight edge: only on the side of its line where the stroke started
  const clip = clipPolygon(stroke.edge, [stroke.points[0], stroke.points[1]], size);
  if (!clip) return paintPath(ctx, stroke, size);
  ctx.save();
  ctx.beginPath();
  clip.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.clip();
  paintPath(ctx, stroke, size);
  ctx.restore();
}

function paintPath(ctx: CanvasRenderingContext2D, stroke: Stroke, { width, height }: Size) {
  const { points } = stroke;
  ctx.lineWidth = stroke.size * Math.min(width, height);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  if (points.length === 2) {
    // A single tap is a dot. Browsers drop a line of no length before drawing it, so it's a filled circle
    ctx.arc((points[0] - 0.5) * width, (points[1] - 0.5) * height, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.moveTo((points[0] - 0.5) * width, (points[1] - 0.5) * height);
  for (let i = 2; i < points.length; i += 2) ctx.lineTo((points[i] - 0.5) * width, (points[i + 1] - 0.5) * height);
  ctx.stroke();
}

/** The photo turned, cropped and brushed, drawn at the given size. */
function drawCropped(state: EditState, { photo, original }: Pictures, size: Size) {
  const { canvas, ctx } = newCanvas(size);
  enterPhotoSpace(ctx, state, photo);
  drawPhoto(ctx, photo.image, photo);
  const strokes = state.source.removeBackground ? state.brush : [];
  for (let i = 0; i < strokes.length; ) {
    const { mode } = strokes[i];
    let end = i;
    while (end < strokes.length && strokes[end].mode === mode) end++;
    const run = strokes.slice(i, end);
    i = end;
    if (mode === "erase") {
      ctx.globalCompositeOperation = "destination-out";
      for (const stroke of run) paintStroke(ctx, stroke, photo);
    } else if (original) {
      const patch = newCanvas(canvas);
      enterPhotoSpace(patch.ctx, state, photo);
      for (const stroke of run) paintStroke(patch.ctx, stroke, photo);
      patch.ctx.globalCompositeOperation = "source-in";
      drawPhoto(patch.ctx, original.image, photo);
      ctx.save();
      ctx.resetTransform();
      ctx.globalCompositeOperation = "source-over";
      ctx.drawImage(patch.canvas, 0, 0);
      ctx.restore();
    }
  }
  ctx.globalCompositeOperation = "source-over";
  ctx.resetTransform();
  return { canvas, ctx };
}

/** A box widened to whole pixels so that no part of what it hides shows at its edges: solid, or a mosaic. */
function paintCover(ctx: CanvasRenderingContext2D, cover: Cover, { width, height }: Size) {
  const m = ctx.getTransform();
  // Quarter turns and mirroring keep the box straight, so its corners give its place on the canvas
  const corners = [
    [cover.x, cover.y],
    [cover.x + cover.width, cover.y + cover.height],
  ].map(([fx, fy]) => m.transformPoint(new DOMPoint((fx - 0.5) * width, (fy - 0.5) * height)));
  const left = Math.floor(Math.min(corners[0].x, corners[1].x));
  const top = Math.floor(Math.min(corners[0].y, corners[1].y));
  const right = Math.ceil(Math.max(corners[0].x, corners[1].x));
  const bottom = Math.ceil(Math.max(corners[0].y, corners[1].y));
  ctx.save();
  ctx.resetTransform();
  if (cover.style === "mosaic") {
    // The text's height on this canvas: the photo's height (before turning) at the canvas's scale
    const scale = Math.hypot(m.a, m.b);
    paintMosaic(ctx, left, top, right, bottom, Math.max(MOSAIC_MIN_BLOCK, Math.round((cover.line ?? MOSAIC_DEFAULT_LINE) * height * scale)));
  } else {
    ctx.fillStyle = cover.color;
    ctx.fillRect(left, top, right - left, bottom - top);
  }
  ctx.restore();
}

/** As the server draws it (render.py _mosaic), so the editor shows what every saved file has. */
const MOSAIC_MIN_BLOCK = 8;
const MOSAIC_DEFAULT_LINE = 0.02;

/**
 * Averages square blocks at least a text line tall, which mixes whole letters (many-to-one: nothing to undo), then
 * blurs by half a block to hide the block edges. Opaque, on white where the photo is see-through.
 */
function paintMosaic(ctx: CanvasRenderingContext2D, left: number, top: number, right: number, bottom: number, block: number) {
  const x = Math.max(0, left);
  const y = Math.max(0, top);
  const w = Math.min(ctx.canvas.width, right) - x;
  const h = Math.min(ctx.canvas.height, bottom) - y;
  if (w <= 0 || h <= 0) return;
  const region = new OffscreenCanvas(w, h);
  const r = region.getContext("2d")!;
  r.fillStyle = "#ffffff";
  r.fillRect(0, 0, w, h);
  r.drawImage(ctx.canvas, x, y, w, h, 0, 0, w, h);
  // Averaging: each block's mean colour, read off the region's pixels (drawImage's own downscale isn't a true mean)
  const cols = Math.max(1, Math.round(w / block));
  const rows = Math.max(1, Math.round(h / block));
  const data = r.getImageData(0, 0, w, h).data;
  const small = new OffscreenCanvas(cols, rows);
  const s = small.getContext("2d")!;
  const means = s.createImageData(cols, rows);
  for (let by = 0; by < rows; by++) {
    for (let bx = 0; bx < cols; bx++) {
      const x0 = Math.floor((bx * w) / cols), x1 = Math.max(x0 + 1, Math.floor(((bx + 1) * w) / cols));
      const y0 = Math.floor((by * h) / rows), y1 = Math.max(y0 + 1, Math.floor(((by + 1) * h) / rows));
      let red = 0, green = 0, blue = 0;
      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          const i = (py * w + px) * 4;
          red += data[i];
          green += data[i + 1];
          blue += data[i + 2];
        }
      }
      const n = (x1 - x0) * (y1 - y0);
      const o = (by * cols + bx) * 4;
      means.data[o] = red / n;
      means.data[o + 1] = green / n;
      means.data[o + 2] = blue / n;
      means.data[o + 3] = 255;
    }
  }
  s.putImageData(means, 0, 0);
  r.imageSmoothingEnabled = false;
  r.drawImage(small, 0, 0, w, h);
  // Blurred onto the canvas, clipped to the box; the blur's edge reads the blocks themselves, not what's around
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.drawImage(region, x, y);
  ctx.filter = `blur(${block / 2}px)`;
  ctx.drawImage(region, x, y);
  ctx.restore();
}

/** What a cached picture was made from. */
type Inputs = readonly unknown[];
const sameInputs = (a: Inputs | undefined, b: Inputs) => a !== undefined && a.every((v, i) => v === b[i]);

/** A shadow in pixels of the canvas it is drawn on. */
export interface PixelShadow {
  color: string;
  blur: number;
  x: number;
  y: number;
}

/** A shadow whose lengths are fractions of `side`, in pixels. */
export const pixelShadow = (shadow: Shadow, side: number): PixelShadow => ({
  color: `rgba(0, 0, 0, ${shadow.opacity})`,
  blur: shadow.blur * side * 2, // Canvas blurs with a sigma of half this value
  x: shadow.offsetX * side,
  y: shadow.offsetY * side,
});

export interface RenderOptions {
  /** Longest side in pixels, for a preview smaller than the output. */
  maxSide?: number;
  /** Shows the photo with its background faintly, to see what a restore stroke would bring back. */
  /** The original drawn faintly behind the cutout, at this opacity (true: 0.35, for Bring back). */
  ghost?: boolean | number;
}

/**
 * Draws edit states. The preview and the exported file use the same code at different sizes, so they
 * match. Keep one renderer per photo on screen: it remembers slow steps between frames.
 */
export class Renderer {
  private box?: { inputs: Inputs; value: Rect | undefined; core: Rect | undefined };
  private subject?: { inputs: Inputs; canvas: HTMLCanvasElement };

  /** Where the cropped photo is on an output of this size. */
  place(state: EditState, pictures: Pictures, out: Size): Rect {
    return placeSubject(state, croppedSize(state, pictures.photo), out, this.productBox(state, pictures));
  }

  /** Draws at the output's own size unless `maxSide` is smaller. */
  render(target: HTMLCanvasElement, state: EditState, pictures: Pictures, options: RenderOptions = {}): void {
    const { maxSide = Infinity, ghost = false } = options;
    const full = outputSize(state, pictures.photo);
    const scale = Math.min(1, maxSide / Math.max(full.width, full.height));
    const out = {
      width: Math.max(1, Math.round(full.width * scale)),
      height: Math.max(1, Math.round(full.height * scale)),
    };
    target.width = out.width;
    target.height = out.height;
    const ctx = target.getContext("2d");
    if (!ctx) throw new Error("This picture is too large for this device.");
    ctx.imageSmoothingQuality = "high";
    drawBackground(ctx, state, out, pictures.background);
    this.drawSubject(ctx, state, out, pictures, ghost);
    for (const text of state.texts) drawText(ctx, text, out);
  }

  /**
   * Draws the edit as an output of the area's size, at the area's place on a larger canvas, as a collage does.
   * `shadow` replaces the edit's own: null for none, undefined to use the edit's, measured from the area.
   */
  drawInto(
    ctx: CanvasRenderingContext2D, state: EditState, pictures: Pictures, area: Rect,
    { clip = true, shadow, part = "both" }: { clip?: boolean; shadow?: PixelShadow | null; part?: "both" | "background" | "subject" } = {},
  ): void {
    const out = { width: area.width, height: area.height };
    ctx.save();
    ctx.beginPath();
    ctx.rect(area.x, area.y, area.width, area.height);
    // The layer's own background always stays in its frame; the photo only when clipped
    if (part !== "subject") {
      ctx.save();
      ctx.clip();
      ctx.translate(area.x, area.y);
      drawBackground(ctx, state, out, pictures.background);
      ctx.restore();
    }
    if (part !== "background") {
      if (clip) ctx.clip();
      ctx.translate(area.x, area.y);
      this.drawSubject(ctx, state, out, pictures, false, shadow);
    }
    ctx.restore();
  }

  private drawSubject(
    ctx: CanvasRenderingContext2D, state: EditState, out: Size, pictures: Pictures, ghost: boolean | number, shadowOverride?: PixelShadow | null,
  ) {
    const place = this.place(state, pictures, out);
    if (ghost && pictures.original) {
      const original = { ...state, brush: [] };
      const faint = drawCropped(original, { photo: { ...pictures.photo, image: pictures.original.image } }, place);
      ctx.save();
      ctx.globalAlpha = ghost === true ? 0.35 : ghost;
      ctx.drawImage(faint.canvas, place.x, place.y, place.width, place.height);
      ctx.restore();
    }
    const canvas = this.preparedSubject(state, pictures, place);
    const own = state.source.removeBackground && state.shadow ? pixelShadow(state.shadow, Math.min(out.width, out.height)) : null;
    const shadow = shadowOverride === undefined ? own : shadowOverride;
    ctx.save();
    if (shadow) {
      ctx.shadowColor = shadow.color;
      ctx.shadowBlur = shadow.blur;
      ctx.shadowOffsetX = shadow.x;
      ctx.shadowOffsetY = shadow.y;
    }
    ctx.drawImage(canvas, place.x, place.y, place.width, place.height);
    ctx.restore();
  }

  /** Where the item itself is drawn, in output pixels: the cutout's visible box, or the whole photo without a cutout. */
  itemRect(state: EditState, pictures: Pictures, out: Size): Rect {
    const place = this.place(state, pictures, out);
    const box = state.source.removeBackground ? this.visibleOf(state, pictures) : undefined;
    if (!box) return place;
    return { x: place.x + box.x * place.width, y: place.y + box.y * place.height, width: box.width * place.width, height: box.height * place.height };
  }

  private productBox(state: EditState, pictures: Pictures): Rect | undefined {
    if (state.subject.mode !== "fit" || !state.source.removeBackground) return undefined;
    return this.visibleOf(state, pictures);
  }

  private visibleOf(state: EditState, pictures: Pictures): Rect | undefined {
    const inputs = [JSON.stringify([state.crop, state.orient]), state.brush, pictures.photo.image, pictures.original?.image];
    if (!this.box || !sameInputs(this.box.inputs, inputs)) {
      const size = croppedSize(state, pictures.photo);
      const scale = Math.min(1, BOX_SCAN_SIDE / Math.max(size.width, size.height));
      const { canvas, ctx } = drawCropped(state, pictures, { width: size.width * scale, height: size.height * scale });
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      this.box = { inputs, value: visibleBox(data, canvas), core: coreBox(data, canvas) };
    }
    return this.box.value;
  }

  /** Where most of the item is drawn, in output pixels, leaving out thin parts such as a cable. */
  itemCore(state: EditState, pictures: Pictures, out: Size): Rect {
    const place = this.place(state, pictures, out);
    if (!state.source.removeBackground || !this.visibleOf(state, pictures)) return place;
    const box = this.box!.core!;
    return { x: place.x + box.x * place.width, y: place.y + box.y * place.height, width: box.width * place.width, height: box.height * place.height };
  }

  /** The turned, cropped and adjusted photo, no larger than it will be shown. */
  private preparedSubject(state: EditState, pictures: Pictures, place: Rect): HTMLCanvasElement {
    const cropped = croppedSize(state, pictures.photo);
    const scale = Math.min(
      1,
      place.width / cropped.width,
      Math.sqrt(MAX_CANVAS_PIXELS / (cropped.width * cropped.height)),
    );
    const size = { width: Math.round(cropped.width * scale), height: Math.round(cropped.height * scale) };
    const { crop, orient, adjust, source, covers } = state;
    const inputs = [
      JSON.stringify([crop, orient, adjust, size, source.removeBackground, covers]), state.brush, pictures.photo.image,
      pictures.original?.image,
    ];
    if (!this.subject || !sameInputs(this.subject.inputs, inputs)) {
      const { canvas, ctx } = drawCropped(state, pictures, size);
      const richer = state.adjust.richerDarks === true && state.source.removeBackground;
      if (richer || state.adjust.brightness !== 0 || state.adjust.contrast !== 0) {
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const { data } = pixels;
        // Richer darks first, on the item only, then the sliders fine-tune; the server does the same
        if (richer) applyRicherDarks(data, canvas.width, canvas.height);
        if (state.adjust.brightness !== 0 || state.adjust.contrast !== 0) {
          const table = adjustTable(state.adjust);
          for (let i = 0; i < data.length; i += 4) {
            data[i] = table[data[i]];
            data[i + 1] = table[data[i + 1]];
            data[i + 2] = table[data[i + 2]];
          }
        }
        ctx.putImageData(pixels, 0, 0);
      }
      // After light, so the ink stays solid. They don't count for the product's box
      if (covers?.length) {
        enterPhotoSpace(ctx, state, pictures.photo);
        for (const cover of covers) paintCover(ctx, cover, pictures.photo);
        ctx.resetTransform();
      }
      this.subject = { inputs, canvas };
    }
    return this.subject.canvas;
  }
}

export function drawBackground(ctx: CanvasRenderingContext2D, state: Pick<EditState, "background">, out: Size, image?: Picture) {
  const { background } = state;
  switch (background.kind) {
    case "transparent":
      return;
    case "color":
      ctx.fillStyle = background.color;
      break;
    case "gradient": {
      const { x0, y0, x1, y1 } = gradientLine(background.angle, out);
      const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
      gradient.addColorStop(0, background.from);
      gradient.addColorStop(1, background.to);
      ctx.fillStyle = gradient;
      break;
    }
    case "image": {
      if (!image) throw new Error("The background picture isn't loaded yet.");
      const place = coverRect(image, out);
      ctx.drawImage(image.image, place.x, place.y, place.width, place.height);
      return;
    }
  }
  ctx.fillRect(0, 0, out.width, out.height);
}

export const FONT_FAMILY = FONT;
const fontFor = (text: Pick<TextLayer, "bold">, size: number) => `${text.bold ? 700 : 400} ${size}px "${FONT}"`;

export function drawText(ctx: CanvasRenderingContext2D, text: TextLayer, out: Size) {
  const size = text.size * out.height;
  const width = text.maxWidth * out.width;
  const lineHeight = size * LINE_HEIGHT;
  const top = text.y * out.height - (lineHeight * text.lines.length) / 2;
  const left = text.x * out.width - width / 2;
  const x = { left, center: left + width / 2, right: left + width }[text.align];
  // Same space above and below the letters inside each line
  const baseline = (lineHeight - size * (FONT_ASCENT + FONT_DESCENT)) / 2 + size * FONT_ASCENT;
  ctx.font = fontFor(text, size);
  ctx.fillStyle = text.color;
  ctx.textAlign = text.align;
  ctx.textBaseline = "alphabetic";
  text.lines.forEach((line, i) => ctx.fillText(line, x, top + i * lineHeight + baseline));
}

let measuring: CanvasRenderingContext2D | undefined;
/** Measures at a fixed size, so the preview and the full-size file break in the same places. */
function measurer(text: TextLayer) {
  measuring ??= newCanvas({ width: 1, height: 1 }).ctx;
  const ctx = measuring;
  ctx.font = fontFor(text, 100);
  return (line: string) => ctx.measureText(line).width / 100;
}

/** Chooses the line breaks for a text. */
export function breakLines(text: TextLayer, out: Size): string[] {
  return wrapText(text.text, (text.maxWidth * out.width) / (text.size * out.height), measurer(text));
}

/** Breaks all lines again. Needed after any change to a text or to the output's shape, once fonts are loaded. */
export function layOutTexts(state: EditState, photo: Size): EditState {
  if (state.texts.length === 0) return state;
  const out = outputSize(state, photo);
  return edit(state, { texts: state.texts.map((text) => ({ ...text, lines: breakLines(text, out) })) });
}

/** What an empty text box asks for, in the text field and on the stage. */
export const TEXT_PLACEHOLDER = "Type your text";

/** The space a text takes up, for touching and dragging it. */
export function textBounds(text: TextLayer, out: Size): Rect {
  const measure = measurer(text);
  // A new text is empty until typed: its box is one line, as wide as the words asking for it
  if (!text.lines.some((line) => line.trim())) return textRect({ ...text, lines: [""] }, measure(TEXT_PLACEHOLDER) * text.size * out.height, out);
  return textRect(text, Math.max(...text.lines.map(measure)) * text.size * out.height, out);
}

export type FileFormat = "png" | "jpg" | "webp";
const MIME = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };

/** The largest side a file made on this device can have. Infinity unless the output is too big for its canvas. */
export function exportSideLimit(state: EditState, photo: Size): number {
  const { width, height } = outputSize(state, photo);
  const pixels = width * height;
  return pixels <= MAX_CANVAS_PIXELS ? Infinity : Math.floor(Math.max(width, height) * Math.sqrt(MAX_CANVAS_PIXELS / pixels));
}

/** The finished file, at full size unless this device can't make one that large. JPG has no transparency, so it gets a white background. */
export async function exportFile(state: EditState, pictures: Pictures, format: FileFormat, quality = 0.92): Promise<Blob> {
  if (state.texts.length > 0) await loadFonts();
  const canvas = document.createElement("canvas");
  new Renderer().render(canvas, state, pictures, { maxSide: exportSideLimit(state, pictures.photo) });
  if (format === "jpg") {
    const ctx = canvas.getContext("2d")!;
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, MIME[format], quality));
  // Browsers that can't write WebP hand back a PNG instead
  if (!blob || blob.type !== MIME[format]) throw new Error(`This browser can't save ${format.toUpperCase()} files.`);
  return blob;
}

import interBold from "./fonts/Inter-Bold.ttf?url";
import interRegular from "./fonts/Inter-Regular.ttf?url";
import type { EditState, Rect, TextLayer } from "./editState";
import {
  adjustTable, coverRect, croppedSize, FONT_ASCENT, FONT_DESCENT, gradientLine, LINE_HEIGHT, outputSize, placeSubject,
  turnedSize, visibleBox, wrapText, type Size,
} from "./geometry";

export interface Picture extends Size {
  image: CanvasImageSource;
}

export interface Pictures {
  /** The revision chosen by state.source: the cutout, or the photo with its background. */
  photo: Picture;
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

/** The photo turned and cropped, drawn at the given size. */
function drawCropped(state: EditState, photo: Picture, size: Size) {
  const { canvas, ctx } = newCanvas(size);
  const { crop, orient } = state;
  const turned = turnedSize(photo, orient);
  // Read from the last step to the first: turn around the center, mirror, then crop and scale
  ctx.scale(canvas.width / (turned.width * crop.width), canvas.height / (turned.height * crop.height));
  ctx.translate(-turned.width * crop.x, -turned.height * crop.y);
  ctx.translate(turned.width / 2, turned.height / 2);
  if (orient.flip) ctx.scale(-1, 1);
  ctx.rotate((orient.rotate * Math.PI) / 180);
  ctx.drawImage(photo.image, -photo.width / 2, -photo.height / 2, photo.width, photo.height);
  ctx.resetTransform();
  return { canvas, ctx };
}

/**
 * Draws edit states. The preview and the exported file use the same code at different sizes, so they
 * match. Keep one renderer per photo on screen: it remembers slow steps between frames.
 */
export class Renderer {
  private box?: { key: string; photo: CanvasImageSource; value: Rect | undefined };
  private subject?: { key: string; photo: CanvasImageSource; canvas: HTMLCanvasElement };

  /** Draws at the output's own size, or smaller when `maxSide` is given for a preview. */
  render(target: HTMLCanvasElement, state: EditState, pictures: Pictures, maxSide = Infinity): void {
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
    this.drawSubject(ctx, state, out, pictures.photo);
    for (const text of state.texts) drawText(ctx, text, out);
  }

  private drawSubject(ctx: CanvasRenderingContext2D, state: EditState, out: Size, photo: Picture) {
    const cropped = croppedSize(state, photo);
    const place = placeSubject(state, cropped, out, this.productBox(state, photo));
    const canvas = this.preparedSubject(state, photo, cropped, place);
    const { shadow } = state;
    ctx.save();
    if (shadow) {
      const side = Math.min(out.width, out.height);
      ctx.shadowColor = `rgba(0, 0, 0, ${shadow.opacity})`;
      ctx.shadowBlur = shadow.blur * side * 2; // Canvas blurs with a sigma of half this value
      ctx.shadowOffsetX = shadow.offsetX * side;
      ctx.shadowOffsetY = shadow.offsetY * side;
    }
    ctx.drawImage(canvas, place.x, place.y, place.width, place.height);
    ctx.restore();
  }

  private productBox(state: EditState, photo: Picture): Rect | undefined {
    if (state.subject.mode !== "fit" || !state.source.removeBackground) return undefined;
    const key = JSON.stringify([state.crop, state.orient]);
    if (this.box?.key !== key || this.box.photo !== photo.image) {
      const size = croppedSize(state, photo);
      const scale = Math.min(1, BOX_SCAN_SIDE / Math.max(size.width, size.height));
      const { canvas, ctx } = drawCropped(state, photo, { width: size.width * scale, height: size.height * scale });
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      this.box = { key, photo: photo.image, value: visibleBox(data, canvas) };
    }
    return this.box.value;
  }

  /** The turned, cropped and adjusted photo, no larger than it will be shown. */
  private preparedSubject(state: EditState, photo: Picture, cropped: Size, place: Rect): HTMLCanvasElement {
    const scale = Math.min(
      1,
      place.width / cropped.width,
      Math.sqrt(MAX_CANVAS_PIXELS / (cropped.width * cropped.height)),
    );
    const size = { width: Math.round(cropped.width * scale), height: Math.round(cropped.height * scale) };
    const key = JSON.stringify([state.crop, state.orient, state.adjust, size]);
    if (this.subject?.key !== key || this.subject.photo !== photo.image) {
      const { canvas, ctx } = drawCropped(state, photo, size);
      if (state.adjust.brightness !== 0 || state.adjust.contrast !== 0) {
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const table = adjustTable(state.adjust);
        const { data } = pixels;
        for (let i = 0; i < data.length; i += 4) {
          data[i] = table[data[i]];
          data[i + 1] = table[data[i + 1]];
          data[i + 2] = table[data[i + 2]];
        }
        ctx.putImageData(pixels, 0, 0);
      }
      this.subject = { key, photo: photo.image, canvas };
    }
    return this.subject.canvas;
  }
}

function drawBackground(ctx: CanvasRenderingContext2D, state: EditState, out: Size, image?: Picture) {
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

const fontFor = (text: TextLayer, size: number) => `${text.bold ? 700 : 400} ${size}px "${FONT}"`;

function drawText(ctx: CanvasRenderingContext2D, text: TextLayer, out: Size) {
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

/** Chooses the line breaks for a text. Call it whenever the words, size, width or output change. */
export function breakLines(text: TextLayer, out: Size): string[] {
  const { ctx } = newCanvas({ width: 1, height: 1 });
  // Measured at a fixed size, so the preview and the full-size file break in the same places
  const size = 100;
  ctx.font = fontFor(text, size);
  const maxWidth = (text.maxWidth * out.width * size) / (text.size * out.height);
  return wrapText(text.text, maxWidth, (line) => ctx.measureText(line).width);
}

export type FileFormat = "png" | "jpg" | "webp";
const MIME = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };

/** False when the server has to make the file. */
export function canExportHere(state: EditState, photo: Size): boolean {
  const { width, height } = outputSize(state, photo);
  return width * height <= MAX_CANVAS_PIXELS;
}

/** The finished file at full size. JPG has no transparency, so it gets a white background. */
export async function exportFile(state: EditState, pictures: Pictures, format: FileFormat, quality = 0.92): Promise<Blob> {
  if (state.texts.length > 0) await loadFonts();
  const canvas = document.createElement("canvas");
  new Renderer().render(canvas, state, pictures);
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

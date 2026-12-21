/** The numbers behind drawing an edit state. The server follows the same rules. */
import { MAX_OUTPUT_SIDE, type EditState, type Rect } from "./editState";

export interface Size {
  width: number;
  height: number;
}

/** Pixels this transparent or more don't count as part of the product when fitting it. */
export const VISIBLE_ALPHA = 20;

export const LINE_HEIGHT = 1.2;
/** From the bundled Inter font: distance above and below the baseline, as fractions of the font size. */
export const FONT_ASCENT = 1984 / 2048;
export const FONT_DESCENT = 494 / 2048;

const wholeSize = (width: number, height: number): Size => ({
  width: Math.max(1, Math.round(width)),
  height: Math.max(1, Math.round(height)),
});

export const turnedSize = (photo: Size, { rotate }: EditState["orient"]): Size =>
  rotate % 180 === 0 ? { width: photo.width, height: photo.height } : { width: photo.height, height: photo.width };

/** Size of the cropped photo in its own pixels. */
export function croppedSize(state: EditState, photo: Size): Size {
  const turned = turnedSize(photo, state.orient);
  return wholeSize(turned.width * state.crop.width, turned.height * state.crop.height);
}

export function outputSize(state: EditState, photo: Size): Size {
  if (state.output) return state.output;
  const { width, height } = croppedSize(state, photo);
  const scale = Math.min(1, MAX_OUTPUT_SIDE / Math.max(width, height));
  return wholeSize(width * scale, height * scale);
}

/**
 * Where the cropped photo goes, in output pixels. `visible` is the product's box as fractions of the
 * cropped photo, used only to fit it. Without a cutout it is the whole crop.
 */
export function placeSubject(state: EditState, cropped: Size, out: Size, visible?: Rect): Rect {
  const { subject } = state;
  if (subject.mode === "manual") {
    const scale = Math.min(out.width / cropped.width, out.height / cropped.height) * subject.scale;
    const width = cropped.width * scale;
    const height = cropped.height * scale;
    return { x: out.width * subject.x - width / 2, y: out.height * subject.y - height / 2, width, height };
  }
  const box = visible ?? { x: 0, y: 0, width: 1, height: 1 };
  const padding = subject.padding * Math.min(out.width, out.height);
  const scale = Math.min(
    (out.width - 2 * padding) / (box.width * cropped.width),
    (out.height - 2 * padding) / (box.height * cropped.height),
  );
  const width = cropped.width * scale;
  const height = cropped.height * scale;
  return {
    x: out.width / 2 - (box.x + box.width / 2) * width,
    y: out.height / 2 - (box.y + box.height / 2) * height,
    width,
    height,
  };
}

/** Box around everything visible, as fractions. undefined when nothing is. */
export function visibleBox(rgba: Uint8ClampedArray, { width, height }: Size): Rect | undefined {
  let left = width;
  let right = -1;
  let top = height;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] <= VISIBLE_ALPHA) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < 0) return undefined;
  return {
    x: left / width,
    y: top / height,
    width: (right - left + 1) / width,
    height: (bottom - top + 1) / height,
  };
}

/** Start and end of a CSS gradient line: the corners get exactly the first and last color. */
export function gradientLine(angle: number, { width, height }: Size) {
  const a = (angle * Math.PI) / 180;
  const length = Math.abs(width * Math.sin(a)) + Math.abs(height * Math.cos(a));
  const dx = (Math.sin(a) * length) / 2;
  const dy = (-Math.cos(a) * length) / 2;
  return { x0: width / 2 - dx, y0: height / 2 - dy, x1: width / 2 + dx, y1: height / 2 + dy };
}

/** Covers the output, cut off evenly on the sides that don't fit. */
export function coverRect(image: Size, out: Size): Rect {
  const scale = Math.max(out.width / image.width, out.height / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  return { x: (out.width - width) / 2, y: (out.height - height) / 2, width, height };
}

/**
 * New value for each value of a color channel, on plain sRGB without premultiplied alpha:
 *   v = value / 255
 *   v = v ^ (2 ^ -brightness)              black stays black and white stays white
 *   v = (v - 0.5) * 2 ^ contrast + 0.5     then limited to 0..1
 *   result = floor(v * 255 + 0.5)
 */
export function adjustTable({ brightness, contrast }: EditState["adjust"]): Uint8Array {
  const gamma = 2 ** -brightness;
  const slope = 2 ** contrast;
  return Uint8Array.from({ length: 256 }, (_, value) => {
    const v = ((value / 255) ** gamma - 0.5) * slope + 0.5;
    return Math.floor(Math.max(0, Math.min(1, v)) * 255 + 0.5);
  });
}

/** Breaks typed text into lines no wider than allowed. A single longer word keeps its own line. */
export function wrapText(text: string, maxWidth: number, measure: (line: string) => number): string[] {
  return text.split("\n").flatMap((paragraph) => {
    const lines: string[] = [];
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const longer = line ? `${line} ${word}` : word;
      if (line && measure(longer) > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = longer;
      }
    }
    return [...lines, line];
  });
}

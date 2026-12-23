/** The numbers behind drawing an edit state. The server follows the same rules. */
import { edit, MAX_OUTPUT_SIDE, type EditState, type Rect, type TextLayer } from "./editState";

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

/**
 * Where most of what is visible is, as fractions: the box after leaving out the faintest `cut` of the visible
 * weight on each side, so a thin cable or a stray speck doesn't count as the item. undefined when nothing is.
 */
export function coreBox(rgba: Uint8ClampedArray, { width, height }: Size, cut = 0.1): Rect | undefined {
  const columns = new Float64Array(width);
  const rows = new Float64Array(height);
  let total = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = rgba[(y * width + x) * 4 + 3];
      if (a <= VISIBLE_ALPHA) continue;
      columns[x] += a;
      rows[y] += a;
      total += a;
    }
  }
  if (total === 0) return undefined;
  const span = (sums: Float64Array) => {
    let from = 0;
    for (let seen = 0; from < sums.length - 1 && seen + sums[from] <= cut * total; from++) seen += sums[from];
    let to = sums.length - 1;
    for (let seen = 0; to > from && seen + sums[to] <= cut * total; to--) seen += sums[to];
    return [from, to + 1];
  };
  const [left, right] = span(columns);
  const [top, bottom] = span(rows);
  return { x: left / width, y: top / height, width: (right - left) / width, height: (bottom - top) / height };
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

export interface Point {
  x: number;
  y: number;
}

/** The same place written as a manual position, so that dragging can start from a fitted product. */
export function asManual(place: Rect, cropped: Size, out: Size): EditState["subject"] {
  const fitted = Math.min(out.width / cropped.width, out.height / cropped.height);
  return {
    mode: "manual",
    x: (place.x + place.width / 2) / out.width,
    y: (place.y + place.height / 2) / out.height,
    scale: place.width / cropped.width / fitted,
  };
}

/** From a point on the output to a point on the photo before turning, as fractions of the photo. */
export function outputToPhoto(point: Point, place: Rect, { crop, orient }: Pick<EditState, "crop" | "orient">): Point {
  let x = crop.x + ((point.x - place.x) / place.width) * crop.width;
  const y = crop.y + ((point.y - place.y) / place.height) * crop.height;
  if (orient.flip) x = 1 - x;
  switch (orient.rotate) {
    case 0:
      return { x, y };
    case 90:
      return { x: y, y: 1 - x };
    case 180:
      return { x: 1 - x, y: 1 - y };
    case 270:
      return { x: 1 - y, y: x };
  }
}

/**
 * Where the item goes once the photo turns or mirrors: placed afresh. A position kept by hand (or by a brush
 * stroke, which holds the item still) is for the photo's old shape: the item sits off-centre in its photo,
 * so turned it would land elsewhere, even outside the picture.
 */
const refit = (state: EditState): Pick<EditState, "subject"> => ({
  subject: state.subject.mode === "fit" ? state.subject
    : state.source.removeBackground && state.output ? { mode: "fit", padding: 0.05 } : { mode: "manual", x: 0.5, y: 0.5, scale: 1 },
});

/** Turns the photo as seen on screen a quarter clockwise, and its crop with it. */
export function turnRight(state: EditState): EditState {
  const { orient, crop } = state;
  // Mirroring comes after turning, so a mirrored photo has to turn the other way underneath
  const rotate = ((orient.rotate + (orient.flip ? 270 : 90)) % 360) as EditState["orient"]["rotate"];
  return edit(state, {
    orient: { ...orient, rotate },
    crop: { x: 1 - crop.y - crop.height, y: crop.x, width: crop.height, height: crop.width },
    ...refit(state),
  });
}

/** Mirrors the photo as seen on screen, and its crop with it. */
export function mirror(state: EditState): EditState {
  const { orient, crop } = state;
  return edit(state, { orient: { ...orient, flip: !orient.flip }, crop: { ...crop, x: 1 - crop.x - crop.width }, ...refit(state) });
}

/** Which sides of the crop a handle moves: -1 left or top, 1 right or bottom, 0 neither. */
export interface Handle {
  x: -1 | 0 | 1;
  y: -1 | 0 | 1;
}
const MIN_CROP_SIDE = 0.05;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/**
 * Drags a crop handle by dx, dy; the opposite side stays put. `ratio` is width divided by height in
 * fractions of the photo, and works for corner handles.
 */
export function resizeCrop(crop: Rect, handle: Handle, dx: number, dy: number, ratio?: number): Rect {
  const roomX = handle.x < 0 ? crop.x + crop.width : 1 - crop.x;
  const roomY = handle.y < 0 ? crop.y + crop.height : 1 - crop.y;
  let width = handle.x === 0 ? crop.width : clamp(crop.width + dx * handle.x, MIN_CROP_SIDE, roomX);
  let height = handle.y === 0 ? crop.height : clamp(crop.height + dy * handle.y, MIN_CROP_SIDE, roomY);
  if (ratio && handle.x !== 0 && handle.y !== 0) {
    width = Math.min(Math.max(width, height * ratio), roomX, roomY * ratio);
    height = width / ratio;
  }
  return {
    x: handle.x < 0 ? crop.x + crop.width - width : crop.x,
    y: handle.y < 0 ? crop.y + crop.height - height : crop.y,
    width,
    height,
  };
}

export const moveCrop = (crop: Rect, dx: number, dy: number): Rect => ({
  ...crop,
  x: clamp(crop.x + dx, 0, 1 - crop.width),
  y: clamp(crop.y + dy, 0, 1 - crop.height),
});

/** The largest crop with this shape around the same center. `ratio` is as in resizeCrop. */
export function cropToRatio(crop: Rect, ratio: number): Rect {
  const width = Math.min(1, ratio);
  const height = width / ratio;
  return {
    x: clamp(crop.x + crop.width / 2 - width / 2, 0, 1 - width),
    y: clamp(crop.y + crop.height / 2 - height / 2, 0, 1 - height),
    width,
    height,
  };
}

/** Pulls a value to the middle when it is close, so centering by finger is easy. */
export const snapToMiddle = (value: number, reach = 0.015) => (Math.abs(value - 0.5) < reach ? 0.5 : value);

/** Space a text takes up, in output pixels. `widest` is the width of its longest line. */
export function textRect(text: TextLayer, widest: number, out: Size): Rect {
  const height = text.size * out.height * LINE_HEIGHT * text.lines.length;
  const block = text.maxWidth * out.width;
  const left = text.x * out.width - block / 2;
  const x = { left, center: left + (block - widest) / 2, right: left + block - widest }[text.align];
  return { x, y: text.y * out.height - height / 2, width: widest, height };
}

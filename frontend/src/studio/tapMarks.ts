import type { EditState, Rect } from "../editor/editState";
import { photoToOutput } from "./tap";
import type { Mark } from "./useTaps";

/** Removing: red stripes. Bringing back: solid blue. The message says it in words too. */
const REMOVE = "#c62828";
const KEEP = "rgba(31, 79, 224, 0.5)";
/** For the legend under a question: the same colours as on the photo. */
export const MARK_COLOURS = { keep: KEEP, remove: REMOVE } as const;

const tinted = new Map<string, HTMLCanvasElement>();
const loading = new Map<string, Promise<void>>();

/** The server's masks are black and white: white becomes the colour, black stays clear. */
function tint(image: HTMLImageElement, style: Mark["style"]): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const { data } = pixels;
  for (let i = 0; i < data.length; i += 4) data[i + 3] = data[i];
  ctx.putImageData(pixels, 0, 0);
  ctx.globalCompositeOperation = "source-in";
  if (style === "keep") {
    ctx.fillStyle = KEEP;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  } else {
    // Diagonal stripes, about 1% of the mask's side apart
    const step = Math.max(6, Math.round(Math.max(canvas.width, canvas.height) / 90));
    const stripe = document.createElement("canvas");
    stripe.width = stripe.height = step * 2;
    const s = stripe.getContext("2d")!;
    s.fillStyle = "rgba(198, 40, 40, 0.35)";
    s.fillRect(0, 0, step * 2, step * 2);
    s.strokeStyle = REMOVE;
    s.lineWidth = step * 0.7;
    s.beginPath();
    for (const o of [-step * 2, 0, step * 2]) {
      s.moveTo(o, step * 2);
      s.lineTo(o + step * 2, 0);
    }
    s.stroke();
    ctx.fillStyle = ctx.createPattern(stripe, "repeat")!;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  return canvas;
}

const keyOf = (mark: Mark) => `${mark.style}:${mark.mask}`;

function load(mark: Mark): Promise<void> {
  const key = keyOf(mark);
  let pending = loading.get(key);
  if (!pending) {
    const image = new Image();
    image.src = mark.mask;
    pending = image.decode().then(() => {
      if (tinted.size > 12) tinted.delete(tinted.keys().next().value!);
      tinted.set(key, tint(image, mark.style));
    }, () => {}).finally(() => loading.delete(key));
    loading.set(key, pending);
  }
  return pending;
}

/**
 * Draws the masks where the photo is shown: turned, mirrored, cropped and placed like the photo.
 * `place` is the cropped photo's place in output pixels and `scale` turns output pixels into the
 * canvas's. Returns true when drawn, or a promise when masks are still loading.
 */
export function drawMarks(target: HTMLCanvasElement, marks: Mark[], place: Rect, state: Pick<EditState, "crop" | "orient">, scale: number): true | Promise<unknown> {
  const ctx = target.getContext("2d")!;
  ctx.resetTransform();
  ctx.clearRect(0, 0, target.width, target.height);
  const missing = marks.filter((m) => !tinted.has(keyOf(m)));
  if (missing.length) return Promise.all(missing.map(load));
  const at = (x: number, y: number) => {
    const p = photoToOutput({ x, y }, place, state);
    return { x: p.x * scale, y: p.y * scale };
  };
  const o = at(0, 0);
  const ex = at(1, 0);
  const ey = at(0, 1);
  for (const mark of marks) {
    const canvas = tinted.get(keyOf(mark))!;
    ctx.save();
    ctx.beginPath();
    ctx.rect(place.x * scale, place.y * scale, place.width * scale, place.height * scale);
    ctx.clip();
    ctx.setTransform(ex.x - o.x, ex.y - o.y, ey.x - o.x, ey.y - o.y, o.x, o.y);
    ctx.drawImage(canvas, 0, 0, 1, 1);
    ctx.restore();
  }
  return true;
}

import type { Frame } from "../checks";

/** Where the preview's picture is in the saved photo: shares of the photo's width and height, and how much larger it shows there. */
export interface FrameFit {
  /** The preview's middle, right and down of the photo's. 0.01 is 1% of that side. */
  dx: number;
  dy: number;
  /** 1: the same. Over 1: the photo shows less than the preview did, so things are larger in it. */
  scale: number;
  /** How well they agree there, up to 1: a low one says nothing. */
  match: number;
}

const COARSE = 80;

/** Grey, `w` by `h`, each pixel the mean of what it covers: blind to small noise. */
function grey(f: Frame, w: number, h: number): Float32Array {
  const sum = new Float32Array(w * h), n = new Float32Array(w * h);
  for (let r = 0; r < f.height; r++) {
    const row = Math.floor((r * h) / f.height) * w;
    for (let c = 0; c < f.width; c++) {
      const i = (r * f.width + c) * 4, p = row + Math.floor((c * w) / f.width);
      sum[p] += 0.299 * f.data[i] + 0.587 * f.data[i + 1] + 0.114 * f.data[i + 2];
      n[p]++;
    }
  }
  return sum.map((v, p) => (n[p] ? v / n[p] : 0));
}

/** How well the preview, scaled and moved by x and y pixels, agrees with the photo: blind to a different exposure. */
function agree(a: Float32Array, b: Float32Array, w: number, h: number, x: number, y: number, scale: number, step: number): number {
  let n = 0, sa = 0, sb = 0, aa = 0, bb = 0, ab = 0;
  const mx = (w - 1) / 2, my = (h - 1) / 2, edge = 0.1;
  for (let r = Math.ceil(h * edge); r < h * (1 - edge); r += step) {
    const v = (r - my - y) / scale + my, v0 = Math.floor(v), fv = v - v0;
    if (v0 < 0 || v0 + 1 >= h) continue;
    for (let c = Math.ceil(w * edge); c < w * (1 - edge); c += step) {
      const u = (c - mx - x) / scale + mx, u0 = Math.floor(u), fu = u - u0;
      if (u0 < 0 || u0 + 1 >= w) continue;
      const p = v0 * w + u0;
      const p0 = (a[p] * (1 - fu) + a[p + 1] * fu) * (1 - fv) + (a[p + w] * (1 - fu) + a[p + w + 1] * fu) * fv, q = b[r * w + c];
      n++; sa += p0; sb += q; aa += p0 * p0; bb += q * q; ab += p0 * q;
    }
  }
  if (!n) return -1;
  const va = aa / n - (sa / n) ** 2, vb = bb / n - (sb / n) ** 2;
  return va > 1 && vb > 1 ? (ab / n - (sa / n) * (sb / n)) / Math.sqrt(va * vb) : -1;
}

/**
 * Finds the preview (a moment before the shutter) in the saved photo, both at the checks' size: how exactly the box on
 * the screen is the box in the photo. For the trial's record; a hand that moved in between shows here too, so it takes a
 * few photos to tell. Undefined for a different shape (the phone was turning) or a picture with nothing to compare.
 */
export function frameFit(preview: Frame, photo: Frame): FrameFit | undefined {
  const { width: w, height: h } = photo;
  if (Math.abs(preview.width / preview.height - w / h) > 0.02) return undefined;
  const k = COARSE / Math.max(w, h), cw = Math.round(w * k), ch = Math.round(h * k);
  const a = grey(preview, cw, ch), b = grey(photo, cw, ch);
  let best = { x: 0, y: 0, scale: 1, match: -1 };
  for (let scale = 0.9; scale < 1.101; scale += 0.02) for (let y = -6; y <= 6; y++) for (let x = -6; x <= 6; x++) {
    const match = agree(a, b, cw, ch, x, y, scale, 1);
    if (match > best.match) best = { x, y, scale, match };
  }
  if (best.match < 0) return undefined;
  // Closer and closer around it, at the full check size: down to a quarter pixel (0.1% of the long side)
  const fa = grey(preview, w, h), fb = grey(photo, w, h);
  best = { x: best.x / k, y: best.y / k, scale: best.scale, match: -1 };
  for (const [d, ds] of [[2, 0.01], [1, 0.005], [0.5, 0.0025], [0.25, 0.00125]]) {
    const { x: x0, y: y0, scale: s0 } = best;
    for (let i = -2; i <= 2; i++) for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) {
      const at = { x: x0 + x * d, y: y0 + y * d, scale: s0 + i * ds }, match = agree(fa, fb, w, h, at.x, at.y, at.scale, 2);
      if (match > best.match) best = { ...at, match };
    }
  }
  return { dx: best.x / w, dy: best.y / h, scale: best.scale, match: best.match };
}
